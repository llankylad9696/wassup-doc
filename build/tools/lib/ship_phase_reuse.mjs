import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {computeEngineTreeHash} from "./engine_tree.mjs";
import {testInputDigest} from "./canonical_test_cache_inputs.mjs";
import {readQualificationPredecessor, resolveQualificationTarget, currentProviderCredentialFingerprints, VALIDATE_ONCE_CEILING_MS} from "./provider_qualification_release.mjs";

const digest = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const exact = value => /^[a-f0-9]{64}$/.test(String(value || ""));
const receiptName = (slug, episode) => {
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || !/^EP\d{3}$/.test(episode)) throw new Error("ship snapshot target is invalid");
  return `snapshot-${slug}-${episode}.json`;
};
export const SHIP_SNAPSHOT_INPUTS = Object.freeze([
  "engine-tree", "qualification-policy", "provider-registry", "provider-contracts", "provider-docs-audit",
  "W287-receipts", "channel-project", "channel-lineage", "credential-fingerprints",
  "ship-script", "ship-phase-helper",
]);
export const SHIP_BOOTSTRAP_INPUTS = Object.freeze([
  "build-tools-tree", "engine-tree-sources", "package", "lockfile", "installed-dependencies", "install-receipt",
  "hyperframes-manifest", "preship-script", "install-helper", "phase-helper", "base-commit", "head-commit", "npm-version", "node-version",
]);
function assertClosedInputs(names, inputs, phase) {
  const expected = [...names].sort();
  if (Object.keys(inputs).sort().join("\0") !== expected.join("\0") || expected.some(key => !exact(inputs[key])))
    throw new Error(`SHIP_UNDECLARED_INPUT: ${phase} input table is incomplete or widened`);
  return inputs;
}
export function assertShipSnapshotInputs(inputs) {
  return assertClosedInputs(SHIP_SNAPSHOT_INPUTS, inputs, "qualification snapshot");
}
export function assertShipBootstrapInputs(inputs) { return assertClosedInputs(SHIP_BOOTSTRAP_INPUTS, inputs, "bootstrap"); }
const gitCommit = (root, ref) => String(execFileSync("git", ["-C", root, "rev-parse", "--verify", `${ref}^{commit}`], {encoding: "utf8", shell: false, windowsHide: true})).trim();
function bootstrapIdentities({engineRoot, releaseRoot, base, npmVersion}) {
  if (!base || !npmVersion) throw new Error("bootstrap comparison base and npm version are required");
  const engine = path.resolve(engineRoot), release = path.resolve(releaseRoot);
  const inputs = assertShipBootstrapInputs({
    "build-tools-tree": testInputDigest(release, "@tree/build/tools"),
    "engine-tree-sources": testInputDigest(release, "@tree/engine"),
    "package": testInputDigest(release, "package.json"),
    "lockfile": testInputDigest(release, "package-lock.json"),
    "installed-dependencies": testInputDigest(release, "node_modules/.package-lock.json"),
    "install-receipt": testInputDigest(release, "node_modules/.tqp_install_identity.json"),
    "hyperframes-manifest": testInputDigest(release, "node_modules/hyperframes/package.json"),
    "preship-script": fileDigest(engine, "plan/tools/preship_check.sh"),
    "install-helper": fileDigest(engine, "plan/tools/preship_install_identity.mjs"),
    "phase-helper": fileDigest(engine, "build/tools/lib/ship_phase_reuse.mjs"),
    "base-commit": digest(gitCommit(release, base)),
    "head-commit": digest(gitCommit(release, "HEAD")),
    "npm-version": digest(npmVersion),
    "node-version": digest(process.version),
  });
  const sourceInputs = Object.fromEntries(Object.entries(inputs).filter(([key]) => !["installed-dependencies", "install-receipt", "hyperframes-manifest"].includes(key)));
  return {identity: digest(JSON.stringify({schemaVersion: 1, phase: "bootstrap", inputs})), sourceIdentity: digest(JSON.stringify({schemaVersion: 1, phase: "bootstrap-source", inputs: sourceInputs}))};
}
export function bootstrapIdentity(args) { return bootstrapIdentities(args).identity; }
function bootstrapReceiptFile(releaseRoot) { return path.join(path.resolve(releaseRoot), "build/runtime/ship/bootstrap_pass.json"); }
export function checkBootstrap(args) {
  const {identity, sourceIdentity} = bootstrapIdentities(args);
  let receipt;
  try { receipt = JSON.parse(fs.readFileSync(bootstrapReceiptFile(args.releaseRoot), "utf8")); } catch { return {reused: false, identity, sourceIdentity}; }
  return {reused: receipt.schemaVersion === 1 && receipt.phase === "bootstrap" && receipt.result === "passed" && receipt.identity === identity, identity, sourceIdentity};
}
export function recordBootstrap(args, expectedSourceIdentity = null) {
  const {identity, sourceIdentity} = bootstrapIdentities(args), file = bootstrapReceiptFile(args.releaseRoot), temp = `${file}.${process.pid}.tmp`;
  if (expectedSourceIdentity !== sourceIdentity) throw new Error("ship bootstrap source inputs changed during validation");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(temp, `${JSON.stringify({schemaVersion: 1, phase: "bootstrap", result: "passed", identity, recordedAt: new Date().toISOString()})}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
  return identity;
}
function treeDigest(directory) {
  const rows = [];
  const visit = (current, relative = "") => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) throw new Error(`SHIP_UNDECLARED_INPUT: symlink in ${directory}`);
      const name = path.posix.join(relative, entry.name), file = path.join(current, entry.name);
      if (entry.isDirectory()) visit(file, name);
      else if (entry.isFile()) rows.push([name, digest(fs.readFileSync(file))]);
      else throw new Error(`SHIP_UNDECLARED_INPUT: unsupported receipt input ${name}`);
    }
  };
  visit(directory);
  return digest(JSON.stringify(rows));
}
function fileDigest(root, relative) { return digest(fs.readFileSync(path.join(root, relative))); }
export function snapshotIdentity({engineRoot, releaseRoot, channelRoot, slug, episode, genesis = false}) {
  const engine = path.resolve(engineRoot), release = path.resolve(releaseRoot), channel = path.resolve(channelRoot);
  receiptName(slug, episode);
  const resolved = resolveQualificationTarget({engineRoot: engine, targetRoot: channel, targetSlug: slug, targetEpisode: episode});
  const prior = genesis ? null : readQualificationPredecessor({root: channel, target: resolved.target});
  const registry = JSON.parse(fs.readFileSync(path.join(engine, "build/config/provider_registry.json"), "utf8"));
  const fingerprints = [...currentProviderCredentialFingerprints({root: engine, registry}).entries()].sort();
  const values = assertShipSnapshotInputs({
    "engine-tree": computeEngineTreeHash(release).hash,
    "qualification-policy": fileDigest(engine, "build/config/provider_qualification_policy.json"),
    "provider-registry": fileDigest(engine, "build/config/provider_registry.json"),
    "provider-contracts": fileDigest(engine, "build/config/provider_contracts.json"),
    "provider-docs-audit": fileDigest(engine, "build/config/provider_docs_audit.json"),
    "W287-receipts": genesis ? digest("genesis") : treeDigest(path.join(engine, "plan/orders/W287/receipts")),
    "channel-project": fileDigest(channel, "build/channel_project.json"),
    "channel-lineage": digest(JSON.stringify(prior ? {anchorOid: prior.anchorOid, digest: prior.digest, generation: prior.generation, adoptionDigest: prior.adoptionDigest, registryIdentityDigest: prior.registryIdentityDigest} : {genesis: true})),
    "credential-fingerprints": digest(JSON.stringify(fingerprints)),
    "ship-script": fileDigest(engine, "plan/tools/ship_release.sh"),
    "ship-phase-helper": fileDigest(engine, "build/tools/lib/ship_phase_reuse.mjs"),
  });
  return digest(JSON.stringify({schemaVersion: 1, slug, episode, genesis, inputs: values}));
}
function receiptFile(engineRoot, slug, episode) { return path.join(path.resolve(engineRoot), ".tmp", "ship_phase", receiptName(slug, episode)); }
function readableReceipt(file) {
  try {
    const receipt = JSON.parse(fs.readFileSync(file, "utf8"));
    if (receipt.schemaVersion !== 1 || receipt.phase !== "snapshot" || !exact(receipt.identity) || !exact(receipt.outputSha256) || typeof receipt.outputBase64 !== "string" || digest(Buffer.from(receipt.outputBase64, "base64")) !== receipt.outputSha256) return null;
    return receipt;
  } catch { return null; }
}
export function snapshotReceiptState(receipt, {identity, slug, episode, now = Date.now()} = {}) {
  if (!receipt || receipt.identity !== identity || !Number.isFinite(Date.parse(receipt.recordedAt)) ||
      now < Date.parse(receipt.recordedAt) || now - Date.parse(receipt.recordedAt) >= VALIDATE_ONCE_CEILING_MS) return {reused: false, reason: "identity-or-age"};
  let snapshot;
  try { snapshot = JSON.parse(Buffer.from(receipt.outputBase64, "base64").toString("utf8")); }
  catch { return {reused: false, reason: "output-unreadable"}; }
  if (digest(Buffer.from(receipt.outputBase64, "base64")) !== receipt.outputSha256 || snapshot.target?.slug !== slug || snapshot.target?.episodeId !== episode || !Array.isArray(snapshot.rows) ||
      snapshot.rows.some(row => row.status === "qualified" && (!Number.isFinite(Date.parse(row.expiresAt)) || Date.parse(row.expiresAt) <= now)))
    return {reused: false, reason: "output-stale"};
  return {reused: true, bytes: Buffer.from(receipt.outputBase64, "base64")};
}
export function restoreSnapshot({engineRoot, releaseRoot, channelRoot, slug, episode, genesis = false, now = Date.now()}) {
  const identity = snapshotIdentity({engineRoot, releaseRoot, channelRoot, slug, episode, genesis});
  const receipt = readableReceipt(receiptFile(engineRoot, slug, episode));
  const state = snapshotReceiptState(receipt, {identity, slug, episode, now});
  if (!state.reused) return {reused: false, identity};
  const bytes = state.bytes;
  const output = path.join(path.resolve(releaseRoot), "build/audit/provider_qualification_release.json");
  if (!fs.existsSync(output) || digest(fs.readFileSync(output)) !== receipt.outputSha256) {
    fs.mkdirSync(path.dirname(output), {recursive: true});
    const temporary = `${output}.${process.pid}.tmp`;
    fs.writeFileSync(temporary, bytes, {flag: "wx"}); fs.renameSync(temporary, output);
  }
  return {reused: true, identity};
}
export function recordSnapshot({engineRoot, releaseRoot, channelRoot, slug, episode, genesis = false, identity}) {
  const current = snapshotIdentity({engineRoot, releaseRoot, channelRoot, slug, episode, genesis});
  if (identity !== current) throw new Error("ship snapshot inputs changed during export");
  const output = path.join(path.resolve(releaseRoot), "build/audit/provider_qualification_release.json"), bytes = fs.readFileSync(output);
  const snapshot = JSON.parse(bytes.toString("utf8"));
  if (snapshot.target?.slug !== slug || snapshot.target?.episodeId !== episode || !Array.isArray(snapshot.rows)) throw new Error("ship snapshot output target is invalid");
  const receipt = {schemaVersion: 1, phase: "snapshot", identity, outputSha256: digest(bytes), outputBase64: bytes.toString("base64"), recordedAt: new Date().toISOString()};
  const file = receiptFile(engineRoot, slug, episode), temporary = `${file}.${process.pid}.tmp`;
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(temporary, `${JSON.stringify(receipt)}\n`, {flag: "wx"}); fs.renameSync(temporary, file);
  return receipt;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const action = process.argv[2];
  try {
    const [, engineRoot, releaseRoot, channelRoot, slug, episode, genesisArg, expectedIdentity] = process.argv.slice(2);
    if (["bootstrap-check", "bootstrap-record"].includes(action)) {
      const args = {engineRoot, releaseRoot, base: channelRoot, npmVersion: slug};
      if (action === "bootstrap-check") {
        const result = checkBootstrap(args);
        console.log(`${result.reused ? "SHIP_PHASE_REUSED" : "SHIP_PHASE_REQUIRED"} bootstrap ${result.identity} source=${result.sourceIdentity}`);
        if (!result.reused) process.exitCode = 3;
      } else console.log(`SHIP_PHASE_RECORDED bootstrap ${recordBootstrap(args, episode)}`);
    } else {
      if (!["check", "record"].includes(action) || !engineRoot || !releaseRoot || !channelRoot || !slug || !episode || !["0", "1"].includes(genesisArg)) throw new Error("ship phase arguments are malformed");
      const args = {engineRoot, releaseRoot, channelRoot, slug, episode, genesis: genesisArg === "1"};
      if (action === "check") {
        const result = restoreSnapshot(args);
        console.log(`${result.reused ? "SHIP_PHASE_REUSED" : "SHIP_PHASE_REQUIRED"} snapshot ${result.identity}`);
      } else {
        recordSnapshot({...args, identity: expectedIdentity});
        console.log(`SHIP_PHASE_RECORDED snapshot ${expectedIdentity}`);
      }
    }
  } catch (error) { console.error(`SHIP_PHASE_FAILED ${action?.startsWith("bootstrap-") ? "bootstrap" : "snapshot"} ${error.message}`); process.exitCode = 1; }
}
