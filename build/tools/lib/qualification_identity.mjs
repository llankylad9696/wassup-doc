import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {computeRegistryHash, validateTreatmentQualification} from "./capability_registry.mjs";

export const QUALIFICATION_INPUT_PATHS = Object.freeze([
  "build/treatments/**",
  "build/tools/render_treatment_fixture.mjs",
  "build/tools/render_catalog_adopted_fixture.mjs",
  "build/tools/lib/treatment_qa_review.mjs",
  "build/tools/lib/treatment_registry.mjs",
  "build/tools/lib/capability_registry.mjs",
  "build/config/treatment_qa_profiles.json",
  "hyperframes.lock.json",
  "package-lock.json",
]);

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = value => Array.isArray(value) ? `[${value.map(canonical).join(",")}]` :
  value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}` : JSON.stringify(value);
const canonicalHash = value => sha256(Buffer.from(canonical(value), "utf8"));
const safeId = value => typeof value === "string" && /^[a-z0-9-]+$/u.test(value);

function git(root, args, options = {}) {
  return execFileSync("git", args, {cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "ignore"], ...options});
}

function workingTreePaths(root) {
  const base = path.join(root, "build/treatments");
  const paths = [];
  if (fs.existsSync(base)) {
    const walk = (directory, relative) => {
      for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
        const childRel = `${relative}/${entry.name}`;
        if (entry.isSymbolicLink()) throw new Error(`qualification input may not be a symlink: ${childRel}`);
        if (entry.isDirectory()) walk(path.join(directory, entry.name), childRel);
        else if (entry.isFile()) paths.push(childRel);
      }
    };
    walk(base, "build/treatments");
  }
  paths.push(...QUALIFICATION_INPUT_PATHS.filter(relative => relative !== "build/treatments/**"));
  return [...new Set(paths)].sort();
}

function commitPaths(root, revision) {
  const listed = git(root, ["ls-tree", "-r", "-z", "--name-only", revision, "--", "build/treatments"]).toString("utf8")
    .split("\0").filter(Boolean);
  return [...new Set([...listed, ...QUALIFICATION_INPUT_PATHS.filter(relative => relative !== "build/treatments/**")])].sort();
}

function readInput(root, relative, commit) {
  if (commit) return git(root, ["show", `${commit}:${relative}`]);
  const file = path.resolve(root, ...relative.split("/"));
  const stat = fs.existsSync(file) ? fs.lstatSync(file) : null;
  if (!file.startsWith(`${path.resolve(root)}${path.sep}`) || !stat?.isFile() || stat.isSymbolicLink()) {
    throw new Error(`required qualification input is missing: ${relative}`);
  }
  return fs.readFileSync(file);
}

export function qualificationInputsHash(root, {commit} = {}) {
  const repo = path.resolve(root);
  const registry = JSON.parse(readInput(repo, "build/config/treatment_registry.json", null).toString("utf8"));
  const registryHash = computeRegistryHash(registry);
  const rows = (commit ? commitPaths(repo, commit) : workingTreePaths(repo)).map(relative => ({path: relative, sha256: sha256(readInput(repo, relative, commit))}));
  return sha256(Buffer.from(canonical({registryHash, inputs: rows}), "utf8"));
}

export function loadTreatmentQualifications({root, registry}) {
  const indexPath = path.join(root, "build/qualification/treatments/index.json");
  if (!fs.existsSync(indexPath)) return [];
  try {
    if (!fs.lstatSync(indexPath).isFile() || fs.lstatSync(indexPath).isSymbolicLink() ||
        !fs.realpathSync(indexPath).startsWith(`${fs.realpathSync(root)}${path.sep}`)) return [];
    const index = JSON.parse(fs.readFileSync(indexPath, "utf8"));
    const registryHash = computeRegistryHash(registry);
    const currentInputsHash = qualificationInputsHash(root);
    if (index.schemaVersion !== "TreatmentQualificationIndexV1" || index.registryHash !== registryHash ||
        index.qualificationInputsHash !== currentInputsHash || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(index.engineCommit || "") ||
        !Array.isArray(index.treatments) || index.treatmentCount !== index.treatments.length) return [];
    const refs = new Set(registry.treatments.flatMap(row => row.qualificationRefs || []));
    const expectedIds = new Set(registry.treatments.map(row => row.id));
    const seen = new Set();
    const receipts = [];
    for (const row of index.treatments) {
      if (!row || !safeId(row.treatmentId) || !expectedIds.has(row.treatmentId) || seen.has(row.treatmentId) ||
          typeof row.family !== "string" || !row.family.trim() || !["PASS", "FAIL", "BLOCKED", "DEPRECATED"].includes(row.verdict) ||
          typeof row.receiptHash !== "string" || !/^[0-9a-f]{64}$/u.test(row.receiptHash) ||
          row.receiptPath !== `build/qualification/treatments/receipts/${row.treatmentId}.json`) return [];
      seen.add(row.treatmentId);
    }
    if (seen.size !== expectedIds.size) return [];
    for (const row of index.treatments) {
      if (row.verdict !== "PASS" || !refs.has(row.receiptHash)) continue;
      const receiptPath = path.join(root, ...row.receiptPath.split("/"));
      if (!fs.existsSync(receiptPath) || !fs.lstatSync(receiptPath).isFile() || fs.lstatSync(receiptPath).isSymbolicLink() ||
          !fs.realpathSync(receiptPath).startsWith(`${fs.realpathSync(root)}${path.sep}`)) continue;
      const bytes = fs.readFileSync(receiptPath);
      const receipt = JSON.parse(bytes.toString("utf8"));
      if (canonicalHash(receipt) !== row.receiptHash) continue;
      if (receipt.engineCommit !== index.engineCommit || receipt.qualificationInputsHash !== currentInputsHash) continue;
      try {
        validateTreatmentQualification(receipt, {treatmentId: row.treatmentId, registryHash, qualificationInputsHash: currentInputsHash});
        receipts.push(receipt);
      } catch {}
    }
    return receipts;
  } catch {
    return [];
  }
}
