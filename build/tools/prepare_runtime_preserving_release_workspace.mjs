#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const SHA40 = /^[a-f0-9]{40}$/i;
const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = value => `${JSON.stringify(value, null, 2)}\n`;

function runGit(cwd, args, {allowFailure = false} = {}) {
  const result = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
  if (!allowFailure && result.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(result.stderr || result.stdout || "").trim()}`);
  return result;
}

function normalize(relative) { return String(relative || "").replaceAll("\\", "/").replace(/^\.\//, ""); }
function inside(root, candidate) {
  const rel = path.relative(path.resolve(root), path.resolve(candidate));
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

export function preservedRoots(episode, {copyEnv = false} = {}) {
  const ep = String(episode || "").trim().toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new Error("--episode must match EP###");
  return [
    ...(copyEnv ? [".env"] : []),
    "production/CHANNEL_PROFILE.md",
    "build/intelligence/channel_profile.json",
    "build/intelligence/profile_pack_receipt.json",
    "build/episode_cursor.json",
    "build/stage_journal.json",
    "build/STAGE_STATUS.md",
    "build/production_mode.json",
    "build/media_plan.json",
    "build/preflight_result.json",
    "build/preflight_media_sources.json",
    "build/media_preflight_result.json",
    "build/project_close.json",
    "build/delivery_complete.json",
    "build/RUN_SUMMARY.json",
    "build/briefing_ack.json",
    "build/tool_invocation_log.json",
    "build/analytics",
    "build/intake",
    "build/recovery_failures",
    "build/repair_briefs",
    "build/runtime",
    "production/inbox",
    "production/jobs",
    "production/completed",
    "production/reservations",
    "assets/history",
    `scripts/${ep}`,
    `research/${ep}`,
    `videos/${ep}`,
  ];
}

function walkFiles(root, relative, rows) {
  const absolute = path.join(root, ...normalize(relative).split("/"));
  if (!fs.existsSync(absolute)) return;
  const lst = fs.lstatSync(absolute);
  if (lst.isSymbolicLink()) throw new Error(`preserved state contains a symbolic link and cannot be migrated automatically: ${normalize(relative)}`);
  const real = fs.realpathSync.native(absolute);
  if (!inside(root, real)) throw new Error(`preserved state escapes source root: ${normalize(relative)}`);
  if (lst.isFile()) {
    const bytes = fs.readFileSync(absolute);
    rows.push({path: normalize(relative), bytes: bytes.length, sha256: sha256(bytes)});
    return;
  }
  if (!lst.isDirectory()) throw new Error(`unsupported preserved state entry: ${normalize(relative)}`);
  for (const entry of fs.readdirSync(absolute, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
    walkFiles(root, `${normalize(relative)}/${entry.name}`, rows);
  }
}

export function snapshotPreserved(root, episode, options = {}) {
  const rows = [];
  for (const relative of preservedRoots(episode, options)) walkFiles(root, relative, rows);
  rows.sort((a, b) => a.path.localeCompare(b.path));
  return rows;
}

function isPreserved(relative, roots) {
  const p = normalize(relative);
  return roots.some(root => p === root || p.startsWith(`${root}/`));
}

function gitStatusRows(root) {
  const result = runGit(root, ["status", "--porcelain=v1", "--untracked-files=all"], {allowFailure: true});
  if (result.status !== 0) return [];
  return result.stdout.split(/\r?\n/).filter(Boolean).map(line => ({status: line.slice(0, 2), path: normalize(line.slice(3))})).filter(row => row.path);
}

function copyPreserved(sourceRoot, destinationRoot, roots, rows) {
  for (const root of roots) {
    const source = path.join(sourceRoot, ...root.split("/"));
    if (!fs.existsSync(source)) continue;
    const target = path.join(destinationRoot, ...root.split("/"));
    if (!inside(destinationRoot, target)) throw new Error(`destination preserve path escaped workspace: ${root}`);
    fs.rmSync(target, {recursive: true, force: true});
    const st = fs.statSync(source);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    if (st.isDirectory()) fs.cpSync(source, target, {recursive: true, dereference: false, errorOnExist: false, force: true});
    else fs.copyFileSync(source, target);
  }
  for (const row of rows) {
    const target = path.join(destinationRoot, ...row.path.split("/"));
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) throw new Error(`preserved file missing after copy: ${row.path}`);
    const bytes = fs.readFileSync(target);
    if (bytes.length !== row.bytes || sha256(bytes) !== row.sha256) throw new Error(`preserved file changed during copy: ${row.path}`);
  }
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

export function finalEngineAuthority(engineRoot, releaseSha) {
  const gateFile = path.join(engineRoot, "build", "gate_manifest.json");
  const validationFile = path.join(engineRoot, "build", "runtime", "protected_validation_evidence.json");
  const failures = [];
  let gate = null, validation = null;
  if (!fs.existsSync(gateFile)) failures.push("final engine gate manifest is missing");
  else {
    try { gate = readJson(gateFile); } catch { failures.push("final engine gate manifest is malformed"); }
    if (gate && String(gate.commit || "").toLowerCase() !== releaseSha) failures.push("final engine gate manifest is not pinned to release SHA");
  }
  if (!fs.existsSync(validationFile)) failures.push("final protected validation evidence is missing");
  else {
    try { validation = readJson(validationFile); } catch { failures.push("final protected validation evidence is malformed"); }
    if (validation) {
      if (validation.status !== "passed") failures.push("final protected validation evidence is not passed");
      if (String(validation.commit || "").toLowerCase() !== releaseSha) failures.push("final protected validation evidence is not bound to release SHA");
      const suites = Array.isArray(validation.suites) ? validation.suites : [];
      for (const mode of ["critical", "all", "stress"]) {
        const row = suites.find(item => item?.mode === mode);
        if (!row || row.status !== "passed" || Number(row.failed || 0) !== 0) failures.push(`final protected ${mode} validation is not passed`);
      }
    }
  }
  return {
    ready: failures.length === 0,
    failures,
    files: [
      fs.existsSync(gateFile) ? {path: "build/gate_manifest.json", sha256: sha256(fs.readFileSync(gateFile))} : null,
      fs.existsSync(validationFile) ? {path: "build/runtime/protected_validation_evidence.json", sha256: sha256(fs.readFileSync(validationFile))} : null,
    ].filter(Boolean),
  };
}

function overlayFinalEngineAuthority(engineRoot, destinationRoot, authority) {
  for (const row of authority.files) {
    const source = path.join(engineRoot, ...row.path.split("/"));
    const target = path.join(destinationRoot, ...row.path.split("/"));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target);
    if (sha256(fs.readFileSync(target)) !== row.sha256) throw new Error(`final engine authority file changed during copy: ${row.path}`);
  }
}

export function prepareRuntimePreservingReleaseWorkspace({
  engineRoot = process.cwd(), sourceRoot, destinationRoot, releaseSha, episode,
  apply = false, copyEnv = false, now = () => new Date().toISOString(),
} = {}) {
  engineRoot = path.resolve(engineRoot || process.cwd());
  sourceRoot = path.resolve(String(sourceRoot || ""));
  destinationRoot = path.resolve(String(destinationRoot || ""));
  releaseSha = String(releaseSha || "").trim().toLowerCase();
  episode = String(episode || "").trim().toUpperCase();
  if (!sourceRoot || !destinationRoot) throw new Error("--source-root and --destination-root are required");
  if (!SHA40.test(releaseSha)) throw new Error("--release-sha must be a full 40-hex commit");
  if (!/^EP\d{3}$/.test(episode)) throw new Error("--episode must match EP###");
  if (!fs.existsSync(sourceRoot) || !fs.statSync(sourceRoot).isDirectory()) throw new Error("source runtime workspace does not exist");
  if (inside(sourceRoot, destinationRoot) || inside(destinationRoot, sourceRoot)) throw new Error("source and destination workspaces must be disjoint");
  if (fs.existsSync(destinationRoot)) throw new Error("destination workspace must not already exist");

  const engineHead = runGit(engineRoot, ["rev-parse", "HEAD"]).stdout.trim().toLowerCase();
  if (engineHead !== releaseSha) throw new Error(`engine workspace HEAD ${engineHead} does not equal requested release ${releaseSha}`);
  if (runGit(engineRoot, ["cat-file", "-e", `${releaseSha}^{commit}`], {allowFailure: true}).status !== 0) throw new Error("release commit is unavailable in engine repository");

  const roots = preservedRoots(episode, {copyEnv});
  const authority = finalEngineAuthority(engineRoot, releaseSha);
  const sourceBefore = snapshotPreserved(sourceRoot, episode, {copyEnv});
  const sourceDigest = sha256(Buffer.from(canonical(sourceBefore)));
  const sourceStatus = gitStatusRows(sourceRoot);
  const nonPreserved = sourceStatus.filter(row => !isPreserved(row.path, roots));
  const dirtyEnginePaths = nonPreserved.filter(row => row.status !== "??").map(row => row.path).sort();
  const untrackedNonPreserved = nonPreserved.filter(row => row.status === "??").map(row => row.path).sort();
  const plan = {
    schemaVersion: 1,
    kind: "runtime-preserving-release-workspace-plan",
    mode: apply ? "apply" : "plan-only",
    engineRoot,
    sourceRoot,
    destinationRoot,
    episode,
    releaseSha,
    preserveRoots: roots,
    preservedFileCount: sourceBefore.length,
    preservedStateDigest: sourceDigest,
    dirtyLegacyEnginePaths: dirtyEnginePaths,
    untrackedLegacyNonPreservedCount: untrackedNonPreserved.length,
    untrackedLegacyNonPreservedSample: untrackedNonPreserved.slice(0, 20),
    finalEngineAuthority: authority,
    copyEnv,
    truthBoundary: "Creates a side-by-side exact-release engine workspace and overlays only enumerated channel/runtime/episode state. It never upgrades the legacy workspace in place and is not production proof or transmission authorization.",
  };
  if (!apply) return plan;
  if (!authority.ready) throw new Error(`final engine authority is not ready: ${authority.failures.join("; ")}`);

  const add = runGit(engineRoot, ["worktree", "add", "--detach", destinationRoot, releaseSha]);
  if (add.status !== 0) throw new Error("failed to create detached release worktree");
  const destHead = runGit(destinationRoot, ["rev-parse", "HEAD"]).stdout.trim().toLowerCase();
  if (destHead !== releaseSha) throw new Error("destination worktree is not at exact release SHA");

  copyPreserved(sourceRoot, destinationRoot, roots, sourceBefore);
  const sourceAfter = snapshotPreserved(sourceRoot, episode, {copyEnv});
  if (sha256(Buffer.from(canonical(sourceAfter))) !== sourceDigest) throw new Error("legacy source state changed during migration");
  const destinationRows = snapshotPreserved(destinationRoot, episode, {copyEnv});
  if (sha256(Buffer.from(canonical(destinationRows))) !== sourceDigest) throw new Error("destination preserved-state digest does not equal source");
  // The final protected gate belongs to the final engine, not the legacy runtime. Restore it only
  // after proving the copied legacy state itself is byte-exact.
  overlayFinalEngineAuthority(engineRoot, destinationRoot, authority);

  const destinationDirty = gitStatusRows(destinationRoot).map(row => row.path);
  const authorityPaths = new Set(authority.files.map(row => row.path));
  const escapedDirty = destinationDirty.filter(relative => !isPreserved(relative, roots) && !authorityPaths.has(relative));
  if (escapedDirty.length) throw new Error(`release engine changed outside preserved state: ${escapedDirty.join(", ")}`);

  const receipt = {
    ...plan,
    mode: "applied",
    createdAt: now(),
    destinationHead: destHead,
    destinationPreservedStateDigest: sourceDigest,
    migrationReceiptExcludedFromCopiedStateDigest: true,
    finalEngineAuthorityOverrides: authority.files,
    sourceUnchanged: true,
    destinationDirtyPaths: destinationDirty.sort(),
    copiedFiles: sourceBefore.map(row => row.path === ".env" ? {...row, secret: true} : row),
  };
  const receiptFile = path.join(destinationRoot, "build", "runtime", "release_workspace_migration.json");
  fs.mkdirSync(path.dirname(receiptFile), {recursive: true});
  fs.writeFileSync(receiptFile, canonical(receipt));
  return {...receipt, receiptPath: normalize(path.relative(destinationRoot, receiptFile)), receiptSha256: sha256(fs.readFileSync(receiptFile))};
}

function argValue(argv, flag, fallback = "") {
  const i = argv.indexOf(flag);
  return i >= 0 ? String(argv[i + 1] || fallback) : fallback;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const argv = process.argv.slice(2);
    const result = prepareRuntimePreservingReleaseWorkspace({
      engineRoot: argValue(argv, "--engine-root", process.cwd()),
      sourceRoot: argValue(argv, "--source-root"),
      destinationRoot: argValue(argv, "--destination-root"),
      releaseSha: argValue(argv, "--release-sha"),
      episode: argValue(argv, "--episode"),
      apply: argv.includes("--apply"),
      copyEnv: argv.includes("--copy-env"),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`RELEASE WORKSPACE PREPARATION REFUSED: ${error.message}`);
    process.exit(1);
  }
}
