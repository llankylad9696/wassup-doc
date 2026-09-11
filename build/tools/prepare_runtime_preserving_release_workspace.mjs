#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";

const SHA40 = /^[a-f0-9]{40}$/i;
const LEGACY_SNAPSHOT_ROOT = "build/release_preserved_legacy_state";
const HISTORY_METADATA_EXTENSIONS = new Set([".json", ".jsonl", ".md", ".txt", ".csv", ".sqlite", ".sqlite3"]);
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

export function freshProductionLiveRoots({copyEnv = false} = {}) {
  return copyEnv ? [".env"] : [];
}

export function freshProductionResetRoots(episode) {
  const ep = String(episode || "").trim().toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new Error("--episode must match EP###");
  return [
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
  return snapshotRoots(root, preservedRoots(episode, options));
}

function snapshotRoots(root, roots) {
  const rows = [];
  for (const relative of roots) walkFiles(root, relative, rows);
  rows.sort((a, b) => a.path.localeCompare(b.path));
  return rows;
}

function snapshotExplicitPreservedInputs(root, preserveInputs = []) {
  const normalized = [...new Set((preserveInputs || []).map(value => normalize(value)))].sort();
  const rows = [];
  for (const relative of normalized) {
    if (!relative || relative === "." || path.isAbsolute(relative) || /^[A-Za-z]:\//.test(relative)
      || relative.split("/").some(part => !part || part === "." || part === "..")) {
      throw new Error(`--preserve-input must be a source-relative file path: ${relative || "<empty>"}`);
    }
    const absolute = path.join(root, ...relative.split("/"));
    if (!inside(root, absolute) || !fs.existsSync(absolute)) throw new Error(`--preserve-input does not exist inside source workspace: ${relative}`);
    const lst = fs.lstatSync(absolute);
    if (lst.isSymbolicLink()) throw new Error(`--preserve-input must not be a symbolic link: ${relative}`);
    if (!lst.isFile()) throw new Error(`--preserve-input must be a regular file: ${relative}`);
    const real = fs.realpathSync.native(absolute);
    if (!inside(root, real)) throw new Error(`--preserve-input resolves outside source workspace: ${relative}`);
    const bytes = fs.readFileSync(absolute);
    rows.push({path: relative, bytes: bytes.length, sha256: sha256(bytes)});
  }
  return {paths: normalized, rows};
}

function snapshotReleasePreservedState(root, episode, {copyEnv = false, preserveInputs = [], freshProduction = false} = {}) {
  const roots = preservedRoots(episode, {copyEnv});
  const standard = freshProduction
    ? snapshotRoots(root, roots.filter(relative => relative !== "assets/history"))
    : snapshotRoots(root, roots);
  const explicit = snapshotExplicitPreservedInputs(root, preserveInputs);
  const byPath = new Map(standard.map(row => [row.path, row]));
  let assetBlobReferences = [];
  if (freshProduction) {
    const history = [];
    walkFiles(root, "assets/history", history);
    const selected = new Set(explicit.paths);
    for (const row of history) {
      if (HISTORY_METADATA_EXTENSIONS.has(path.extname(row.path).toLowerCase())) byPath.set(row.path, row);
      else if (!selected.has(row.path)) assetBlobReferences.push(row);
    }
    assetBlobReferences.sort((a, b) => a.path.localeCompare(b.path));
  }
  for (const row of explicit.rows) byPath.set(row.path, row);
  return {
    paths: explicit.paths,
    rows: [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path)),
    assetBlobReferences,
  };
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

function copyLegacySnapshot(sourceRoot, destinationRoot, rows, archiveRelative = LEGACY_SNAPSHOT_ROOT) {
  const archiveRoot = path.join(destinationRoot, ...archiveRelative.split("/"));
  if (fs.existsSync(archiveRoot)) throw new Error(`legacy snapshot target already exists in release workspace: ${archiveRelative}`);
  for (const row of rows) {
    const source = path.join(sourceRoot, ...row.path.split("/"));
    const target = path.join(archiveRoot, ...row.path.split("/"));
    if (!inside(destinationRoot, target)) throw new Error(`legacy snapshot path escaped release workspace: ${row.path}`);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target, fs.constants.COPYFILE_EXCL);
    const bytes = fs.readFileSync(target);
    if (bytes.length !== row.bytes || sha256(bytes) !== row.sha256) throw new Error(`legacy snapshot file changed during copy: ${row.path}`);
  }
  const archived = [];
  walkFiles(destinationRoot, archiveRelative, archived);
  const prefix = `${normalize(archiveRelative)}/`;
  const normalized = archived.map(row => ({...row, path: row.path.startsWith(prefix) ? row.path.slice(prefix.length) : row.path})).sort((a, b) => a.path.localeCompare(b.path));
  if (canonical(normalized) !== canonical(rows)) throw new Error("legacy snapshot does not exactly reproduce preserved source state");
  return {root: normalize(archiveRelative), fileCount: normalized.length, stateDigest: sha256(Buffer.from(canonical(normalized)))};
}

function writeLegacyAssetBlobReferences(sourceRoot, destinationRoot, references, archiveRelative = LEGACY_SNAPSHOT_ROOT) {
  if (!references.length) return null;
  const doc = {
    schemaVersion: 1,
    kind: "legacy-asset-blob-reference-index",
    sourceRoot,
    sourceUnchangedRequired: true,
    fileCount: references.length,
    totalBytes: references.reduce((sum, row) => sum + Number(row.bytes || 0), 0),
    entries: references,
    truthBoundary: "These legacy asset blobs remain only in the unchanged source workspace and were not copied into the fresh release. Each entry binds the source-relative path, byte length, and SHA-256 so later audit can verify the referenced bytes without making them active release assets.",
  };
  const relative = `${normalize(archiveRelative)}/_asset_blob_references.json`;
  const file = path.join(destinationRoot, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, canonical(doc), {flag: "wx"});
  return {
    path: relative,
    fileCount: doc.fileCount,
    totalBytes: doc.totalBytes,
    sha256: sha256(fs.readFileSync(file)),
  };
}

function clearFreshProductionLiveState(destinationRoot, episode) {
  const cleared = [];
  for (const relative of freshProductionResetRoots(episode)) {
    const target = path.join(destinationRoot, ...relative.split("/"));
    if (!inside(destinationRoot, target)) throw new Error(`fresh-production reset path escaped release workspace: ${relative}`);
    if (!fs.existsSync(target)) continue;
    fs.rmSync(target, {recursive: true, force: true});
    if (fs.existsSync(target)) throw new Error(`fresh-production reset failed to clear live state: ${relative}`);
    cleared.push(relative);
  }
  return cleared;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
}

function protectedFilesMatchHeadContent(root, rows) {
  const paths = (rows || []).map(row => row.path);
  for (let offset = 0; offset < paths.length; offset += 32) {
    const result = runGit(root, ["diff", "--quiet", "HEAD", "--", ...paths.slice(offset, offset + 32)], {allowFailure: true});
    if (result.status !== 0) return false;
  }
  return true;
}

export function finalEngineAuthority(engineRoot, releaseSha) {
  const gateFile = path.join(engineRoot, "build", "gate_manifest.json");
  const validationFile = path.join(engineRoot, "build", "runtime", "protected_validation_evidence.json");
  const failures = [];
  let gate = null, validation = null;
  const protectedFiles = [];
  if (!fs.existsSync(gateFile)) failures.push("final engine gate manifest is missing");
  else {
    try { gate = readJson(gateFile); } catch { failures.push("final engine gate manifest is malformed"); }
    if (gate && String(gate.commit || "").toLowerCase() !== releaseSha) failures.push("final engine gate manifest is not pinned to release SHA");
    if (gate && (!gate.files || typeof gate.files !== "object" || Array.isArray(gate.files))) failures.push("final engine gate manifest protected files are malformed");
    else if (gate?.files) {
      for (const [rawRelative, expectedRaw] of Object.entries(gate.files).sort(([a], [b]) => a.localeCompare(b))) {
        const relative = normalize(rawRelative), expected = String(expectedRaw || "").toLowerCase();
        if (!relative || path.isAbsolute(relative) || /^[A-Za-z]:\//.test(relative) || relative.split("/").some(part => !part || part === "." || part === "..") || !/^[a-f0-9]{64}$/i.test(expected)) {
          failures.push(`final engine gate manifest contains malformed protected binding: ${rawRelative || "<empty>"}`);
          continue;
        }
        const source = path.join(engineRoot, ...relative.split("/"));
        if (!inside(engineRoot, source) || !fs.existsSync(source) || !fs.lstatSync(source).isFile()) {
          failures.push(`final engine protected file is missing or unsupported: ${relative}`);
          continue;
        }
        const actual = sha256(fs.readFileSync(source));
        if (actual !== expected) {
          failures.push(`final engine protected file does not match gate manifest: ${relative}`);
          continue;
        }
        protectedFiles.push({path: relative, sha256: expected});
      }
    }
    if (protectedFiles.length && !protectedFilesMatchHeadContent(engineRoot, protectedFiles)) failures.push("final engine gate-bound protected bytes are not content-equivalent to release HEAD");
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
    protectedFiles,
  };
}

function overlayFinalEngineAuthority(engineRoot, destinationRoot, authority, {livePreserveRoots = []} = {}) {
  // A detached checkout can be Git-clean while its physical bytes differ from the protected gate
  // authority (for example after EOL normalization). Production proof compares live byte hashes,
  // so restore gate-bound protected files from the already-validated engine workspace before
  // publishing the release. In a non-fresh migration, however, explicitly live-preserved runtime or
  // channel paths still belong to the legacy overlay and must not be replaced by the engine copy.
  // Fresh-production has no such live overlay (except an explicitly opted-in .env), so its protected
  // engine baseline is restored completely. This never widens authority: every source hash is checked.
  const protectedFiles = (authority.protectedFiles || []).filter(row => !isPreserved(row.path, livePreserveRoots));
  for (const row of protectedFiles) {
    const source = path.join(engineRoot, ...row.path.split("/"));
    const target = path.join(destinationRoot, ...row.path.split("/"));
    if (!inside(destinationRoot, target)) throw new Error(`final engine authority path escaped release workspace: ${row.path}`);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target);
    if (sha256(fs.readFileSync(target)) !== row.sha256) throw new Error(`final engine authority file changed during copy: ${row.path}`);
  }
  // Exact release identity still means HEAD-equivalent content. The raw-byte overlay may differ only
  // by Git-normalized representation (the case that caused the production-proof mismatch). Running
  // this comparison also refreshes Git's stat cache so normalization-only overlays do not look dirty.
  if (protectedFiles.length && !protectedFilesMatchHeadContent(destinationRoot, protectedFiles)) throw new Error("final gate-bound protected bytes are not content-equivalent to release HEAD after copy");
  const overlaid = [...protectedFiles];
  for (const row of authority.files) {
    const source = path.join(engineRoot, ...row.path.split("/"));
    const target = path.join(destinationRoot, ...row.path.split("/"));
    if (!inside(destinationRoot, target)) throw new Error(`final engine authority path escaped release workspace: ${row.path}`);
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.copyFileSync(source, target);
    if (sha256(fs.readFileSync(target)) !== row.sha256) throw new Error(`final engine authority file changed during copy: ${row.path}`);
    overlaid.push(row);
  }
  return overlaid;
}

export function prepareRuntimePreservingReleaseWorkspace({
  engineRoot = process.cwd(), sourceRoot, destinationRoot, releaseSha, episode,
  apply = false, copyEnv = false, freshProduction = false, preserveInputs = [], now = () => new Date().toISOString(),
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
  if (!freshProduction && (preserveInputs || []).length) throw new Error("--preserve-input requires --fresh-production so additional inputs remain non-active historical state");

  const engineHead = runGit(engineRoot, ["rev-parse", "HEAD"]).stdout.trim().toLowerCase();
  if (engineHead !== releaseSha) throw new Error(`engine workspace HEAD ${engineHead} does not equal requested release ${releaseSha}`);
  if (runGit(engineRoot, ["cat-file", "-e", `${releaseSha}^{commit}`], {allowFailure: true}).status !== 0) throw new Error("release commit is unavailable in engine repository");

  const roots = preservedRoots(episode, {copyEnv});
  const liveRoots = freshProduction ? freshProductionLiveRoots({copyEnv}) : roots;
  const resetRoots = freshProduction ? freshProductionResetRoots(episode) : [];
  const authority = finalEngineAuthority(engineRoot, releaseSha);
  const releaseState = snapshotReleasePreservedState(sourceRoot, episode, {copyEnv, preserveInputs, freshProduction});
  preserveInputs = releaseState.paths;
  const sourceBefore = releaseState.rows;
  const assetBlobReferences = releaseState.assetBlobReferences;
  const sourceDigest = sha256(Buffer.from(canonical(sourceBefore)));
  const sourceStatus = gitStatusRows(sourceRoot);
  const statusPreserveRoots = [...roots, ...preserveInputs];
  const nonPreserved = sourceStatus.filter(row => !isPreserved(row.path, statusPreserveRoots));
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
    preserveRoots: freshProduction ? roots.filter(relative => relative !== "assets/history") : roots,
    freshProduction,
    livePreserveRoots: liveRoots,
    freshProductionResetRoots: resetRoots,
    legacySnapshotRoot: freshProduction ? LEGACY_SNAPSHOT_ROOT : null,
    preserveInputs,
    ...(freshProduction ? {
      historyMetadataExtensions: [...HISTORY_METADATA_EXTENSIONS].sort(),
      referencedAssetBlobCount: assetBlobReferences.length,
      referencedAssetBlobBytes: assetBlobReferences.reduce((sum, row) => sum + Number(row.bytes || 0), 0),
      referencedAssetBlobDigest: sha256(Buffer.from(canonical(assetBlobReferences))),
    } : {}),
    preservedFileCount: sourceBefore.length,
    preservedStateDigest: sourceDigest,
    dirtyLegacyEnginePaths: dirtyEnginePaths,
    untrackedLegacyNonPreservedCount: untrackedNonPreserved.length,
    untrackedLegacyNonPreservedSample: untrackedNonPreserved.slice(0, 20),
    finalEngineAuthority: authority,
    copyEnv,
    truthBoundary: freshProduction
      ? "Creates a side-by-side exact-release engine workspace and preserves required legacy runtime/evidence state plus explicitly named source-contained input files byte-for-byte in a non-active historical snapshot. Bulk assets/history media blobs are not duplicated by default: audit metadata is copied, while omitted blobs are cryptographically indexed back to the unchanged source workspace. It clears release-checkout lifecycle paths that could look like active prior work, overlays no legacy channel/production/episode state into those live namespaces, and leaves the pristine exact-release channel profile/intelligence in place so fresh ProfilePack initialization can author live channel provenance through its normal tracked-baseline contract. Explicit preserved inputs remain non-active; only an explicitly requested environment file may also be copied live. It never upgrades the legacy workspace in place and is not production proof or transmission authorization."
      : "Creates a side-by-side exact-release engine workspace and overlays only enumerated channel/runtime/episode state. It never upgrades the legacy workspace in place and is not production proof or transmission authorization.",
  };
  if (!apply) return plan;
  if (!authority.ready) throw new Error(`final engine authority is not ready: ${authority.failures.join("; ")}`);

  const add = runGit(engineRoot, ["worktree", "add", "--detach", destinationRoot, releaseSha]);
  if (add.status !== 0) throw new Error("failed to create detached release worktree");
  const destHead = runGit(destinationRoot, ["rev-parse", "HEAD"]).stdout.trim().toLowerCase();
  if (destHead !== releaseSha) throw new Error("destination worktree is not at exact release SHA");

  let legacySnapshot = null;
  if (freshProduction) legacySnapshot = copyLegacySnapshot(sourceRoot, destinationRoot, sourceBefore);
  const assetBlobReferenceIndex = freshProduction
    ? writeLegacyAssetBlobReferences(sourceRoot, destinationRoot, assetBlobReferences)
    : null;
  const clearedLiveState = freshProduction ? clearFreshProductionLiveState(destinationRoot, episode) : [];
  const liveRows = sourceBefore.filter(row => isPreserved(row.path, liveRoots));
  copyPreserved(sourceRoot, destinationRoot, liveRoots, liveRows);
  const sourceAfterState = snapshotReleasePreservedState(sourceRoot, episode, {copyEnv, preserveInputs, freshProduction});
  const sourceAfter = sourceAfterState.rows;
  if (sha256(Buffer.from(canonical(sourceAfter))) !== sourceDigest) throw new Error("legacy source state changed during migration");
  if (freshProduction && canonical(sourceAfterState.assetBlobReferences) !== canonical(assetBlobReferences)) throw new Error("legacy referenced asset blobs changed during migration");
  const destinationRows = snapshotPreserved(destinationRoot, episode, {copyEnv});
  if (!freshProduction && sha256(Buffer.from(canonical(destinationRows))) !== sourceDigest) throw new Error("destination preserved-state digest does not equal source");
  if (freshProduction && legacySnapshot?.stateDigest !== sourceDigest) throw new Error("destination legacy snapshot digest does not equal source");
  // The final protected gate belongs to the final engine, not the legacy runtime. Restore it only
  // after proving the copied legacy state itself is byte-exact.
  const authorityOverrides = overlayFinalEngineAuthority(engineRoot, destinationRoot, authority, {livePreserveRoots: liveRoots});

  const destinationDirty = gitStatusRows(destinationRoot).map(row => row.path);
  const authorityPaths = new Set(authorityOverrides.map(row => row.path));
  const escapedDirty = destinationDirty.filter(relative => !isPreserved(relative, roots) && !authorityPaths.has(relative)
    && !(freshProduction && (relative === LEGACY_SNAPSHOT_ROOT || relative.startsWith(`${LEGACY_SNAPSHOT_ROOT}/`))));
  if (escapedDirty.length) throw new Error(`release engine changed outside preserved state: ${escapedDirty.join(", ")}`);

  const receipt = {
    ...plan,
    mode: "applied",
    createdAt: now(),
    destinationHead: destHead,
    destinationPreservedStateDigest: sourceDigest,
    ...(freshProduction ? {legacySnapshot} : {}),
    ...(freshProduction && assetBlobReferenceIndex ? {assetBlobReferenceIndex} : {}),
    ...(freshProduction ? {clearedLiveState} : {}),
    migrationReceiptExcludedFromCopiedStateDigest: true,
    finalEngineAuthorityOverrides: authorityOverrides,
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

function argValues(argv, flag) {
  const values = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === flag) values.push(String(argv[i + 1] || ""));
  return values;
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
      freshProduction: argv.includes("--fresh-production"),
      preserveInputs: argValues(argv, "--preserve-input"),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(`RELEASE WORKSPACE PREPARATION REFUSED: ${error.message}`);
    process.exit(1);
  }
}
