#!/usr/bin/env node
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { channelBySlug, git, gitBranch, gitHead, readRegistry, resolveBranch, writeRegistry } from "./lib/channel_projects.mjs";
import {computeEngineTreeHash, engineTreeEntries, globPathMatches, loadEngineTreePolicy} from "./lib/engine_tree.mjs";
import {quiesceRuntimeState, statusEntries, untrackRuntimeState} from "./lib/channel_runtime_state.mjs";
import {validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence} from "./protected_validation_evidence.mjs";
import {runStaleStateSweep} from "./lib/stale_state.mjs";

const args = process.argv.slice(2);
const value = flag => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : null; };
const moduleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const engineRoot = path.resolve(value("--engine-root") || moduleRoot);
const asJson = args.includes("--json");
const releaseValue = value("--release");
const allowUnreleased = args.includes("--unreleased");


// Engine-owned files are OVERLAID from the release, never merged. A merge decides contents from history, so
// every time a path moved between runtime state and engine-owned left stale state behind: channel-side deletes
// that never healed, modify/delete conflicts, a channel engine tree that no longer matched its release
// (provider_specs, media_library, 2026-09-26). Git ancestry is still recorded (merge -s ours), but contents
// come only from here: every engine-owned path of the release is checked out exactly, and every path the
// release classifies as engine-owned but no longer ships is removed. Channel-owned files, runtime state and
// secrets are never touched. The same pass also heals drift on an already-synced channel.
const NEVER_OVERLAY = [".env", ".env.*"];
function engineOwnedUnder(policy, relative) {
  if (NEVER_OVERLAY.some(pattern => globPathMatches(pattern, relative))) return false;
  return ![...(policy.channelOwnedPaths || []), ...(policy.runtimeStatePaths || []), ...(policy.releaseArtifactPaths || []), ...(policy.directorPaths || [])]
    .some(pattern => globPathMatches(pattern, relative));
}
function withPathspecFile(paths, fn) {
  const listFile = path.join(os.tmpdir(), `tqp-engine-overlay-${process.pid}-${Date.now()}.txt`); // .git may be a worktree FILE
  fs.writeFileSync(listFile, `${paths.join("\n")}\n`);
  try { return fn(listFile); } finally { fs.rmSync(listFile, {force: true}); }
}
function overlayEngineRelease(root, releaseRef) {
  const policy = loadEngineTreePolicy(root, releaseRef);
  const expected = engineTreeEntries(root, releaseRef).filter(row => engineOwnedUnder(policy, row.path));
  const expectedPaths = new Set(expected.map(row => row.path));
  // Release evidence (build/releases/<hash>.json) is read by adoption: bring the release's evidence files too
  // (added/updated, never removed -- a channel keeps the evidence of every release it adopted).
  for (const record of String(git(root, ["ls-tree", "-r", "-z", "--full-tree", releaseRef]).stdout).split("\0").filter(Boolean)) {
    const tab = record.indexOf("\t"), relative = record.slice(tab + 1).replaceAll("\\", "/"), objectId = record.slice(0, tab).split(" ")[2];
    if ((policy.releaseArtifactPaths || []).some(pattern => globPathMatches(pattern, relative)) && !NEVER_OVERLAY.some(pattern => globPathMatches(pattern, relative))) expected.push({path: relative, objectId});
  }
  const index = new Map();
  for (const record of String(git(root, ["ls-files", "-s", "-z"]).stdout).split("\0").filter(Boolean)) {
    const tab = record.indexOf("\t"); index.set(record.slice(tab + 1).replaceAll("\\", "/"), record.slice(0, tab).split(" ")[1]);
  }
  const restore = expected.filter(row => index.get(row.path) !== row.objectId).map(row => row.path);
  const remove = [...index.keys()].filter(relative => engineOwnedUnder(policy, relative) && !expectedPaths.has(relative));
  // Fail closed on a suspicious mass removal (a policy that stopped classifying channel files as channel-owned).
  if (remove.length > Number(process.env.TQP_OVERLAY_MAX_REMOVALS || 200)) throw new Error(`engine overlay would remove ${remove.length} tracked file(s) (e.g. ${remove.slice(0, 5).join(", ")}); review the engine tree policy`);
  if (restore.length) withPathspecFile(restore, file => { git(root, ["checkout", releaseRef, "--pathspec-from-file", file, "--"]); git(root, ["add", "-f", "--pathspec-from-file", file]); });
  if (remove.length) withPathspecFile(remove, file => git(root, ["rm", "-q", "-r", "--pathspec-from-file", file]));
  return {restored: restore, removed: remove};
}

function appendLedger(step, fields = {}) {
  const file = path.join(engineRoot, "build/runtime/channel_sync_ledger.jsonl");
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.appendFileSync(file, `${JSON.stringify({at: new Date().toISOString(), tool: "channel_sync", step, ...fields})}\n`, "utf8");
}

function emit(report) {
  if (asJson) console.log(JSON.stringify(report, null, 2));
  else console.log(`${report.status}: ${report.slug} ${report.channelHead || "unknown"} (engine ${report.engineHead || "unknown"})${report.message ? ` — ${report.message}` : ""}`);
}

function taggedRelease(engineRoot, tag) {
  const ref = `refs/tags/${tag}`;
  if (git(engineRoot, ["cat-file", "-t", ref], {allowFailure: true}).stdout !== "tag") throw new Error(`release ${tag} is missing or is not an annotated tag`);
  const annotation = git(engineRoot, ["cat-file", "tag", ref]).stdout;
  const message = annotation.split(/\r?\n\r?\n/, 2)[1] || "";
  const match = message.match(/(?:^|\n)engineTreeHash=([0-9a-f]{64})(?:\n|$)/i);
  if (!match) throw new Error(`annotated release tag ${tag} does not declare engineTreeHash`);
  const engineTreeHash = match[1].toLowerCase();
  const commit = git(engineRoot, ["rev-parse", `${ref}^{commit}`]).stdout;
  const actual = computeEngineTreeHash(engineRoot, commit).hash;
  if (actual !== engineTreeHash) throw new Error(`release tag ${tag} points to engine tree ${actual}, not its declared ${engineTreeHash}`);
  const relative = `build/releases/${engineTreeHash}.json`;
  let evidence;
  try { evidence = JSON.parse(git(engineRoot, ["show", `${ref}:${relative}`]).stdout); }
  catch (error) { throw new Error(`release ${tag} has no readable ${relative}: ${error.message}`); }
  validateProtectedValidationEvidence(evidence, {engineTreeHash, requireReleaseRecord: true});
  verifyAnnotatedReleaseEvidence(engineRoot, evidence, {targetRef: ref, requireAncestor: false});
  return {tag, ref, commit, engineTreeHash, evidence};
}

function resolveReleaseTarget(engineRoot, engineBranch, {release, unreleased}) {
  if (release && unreleased) throw new Error("use either --release <tag|hash> or --unreleased, not both");
  const policy = JSON.parse(git(engineRoot, ["show", "HEAD:build/config/engine_release_policy.json"]).stdout);
  const prefix = policy.releaseTagPrefix;
  if (release) {
    const tag = /^[0-9a-f]{64}$/i.test(release) ? `${prefix}${release.toLowerCase()}` : release;
    if (!new RegExp(`^${prefix}[0-9a-f]{64}$`, "i").test(tag)) throw new Error("--release requires an engine-release tag or full engine tree hash");
    return {...taggedRelease(engineRoot, tag), sourceRef: `refs/tags/${tag}`, released: true};
  }
  const branchHead = resolveBranch(engineRoot, engineBranch);
  const treeHash = computeEngineTreeHash(engineRoot, branchHead).hash;
  if (unreleased) return {commit: branchHead, engineTreeHash: treeHash, sourceRef: engineBranch, released: false};
  const refs = git(engineRoot, ["for-each-ref", "--sort=-creatordate", "--format=%(refname:short)", `refs/tags/${prefix}*`]).stdout.split(/\r?\n/).filter(Boolean);
  for (const tag of refs) {
    let candidate;
    try { candidate = taggedRelease(engineRoot, tag); } catch { continue; }
    const ancestor = git(engineRoot, ["merge-base", "--is-ancestor", candidate.commit, branchHead], {allowFailure: true});
    if (ancestor.status === 0 && candidate.engineTreeHash === treeHash) return {...candidate, sourceRef: candidate.ref, released: true};
  }
  throw new Error(`engine head ${branchHead} has unreleased engine tree ${treeHash}; pass --release <tag|hash> or explicitly opt into --unreleased`);
}

let runtimeSnapshot = null;
try {
  const slug = value("--channel");
  if (!slug) throw new Error("usage: node channel_sync.mjs --channel <slug> [--from-branch <branch>] [--json]");
  const registry = readRegistry(engineRoot);
  const row = channelBySlug(registry, slug);
  const engineBranch = value("--from-branch") || row.engineBranch || registry.engine?.branch || gitBranch(engineRoot);
  const root = path.resolve(row.root);
  const report = { schemaVersion: 2, slug: row.slug, root, branch: row.branch, engineBranch, status: "blocked", channelHead: null, engineHead: null, mergeCommit: null, conflicts: [], message: null, release: null, runtimeStateUntracked: 0 };
  const release = resolveReleaseTarget(engineRoot, engineBranch, {release: releaseValue, unreleased: allowUnreleased});
  appendLedger("release-resolved", {slug: row.slug, releaseTag: release.tag || null, engineHead: release.commit, engineTreeHash: release.engineTreeHash, released: release.released});
  report.engineHead = release.commit;
  report.release = release.released ? {tag: release.tag || null, engineTreeHash: release.engineTreeHash} : {status: "unreleased-opt-in", engineTreeHash: release.engineTreeHash};
  report.channelHead = gitHead(root);
  if (gitBranch(root) !== row.branch) throw new Error(`channel worktree is not checked out on ${row.branch}`);
  const incomingRuntimePatterns = loadEngineTreePolicy(engineRoot, release.commit).runtimeStatePaths;
  const sweep = runStaleStateSweep({root, deep: true, phase: "channel-sync-before-dirty-check"});
  if (!sweep.ok) throw new Error("stale-state sweep did not complete safely; channel sync refused");
  const dirtyNonRuntime = statusEntries(root, {incomingRuntimePatterns}).filter(item => !item.runtime).map(item => item.path);
  if (dirtyNonRuntime.length) throw new Error(`channel tree has dirty channel-owned/engine files; commit or review before syncing: ${[...new Set(dirtyNonRuntime)].join(", ")}`);
  appendLedger("channel-state-checked", {slug: row.slug, channelHead: report.channelHead, runtimeChanges: statusEntries(root).filter(item => item.runtime).map(item => item.path)});
  runtimeSnapshot = quiesceRuntimeState(root, {incomingRef: release.sourceRef});
  appendLedger("runtime-state-parked", {slug: row.slug, paths: runtimeSnapshot.entries.length});

  const ancestor = git(root, ["merge-base", "--is-ancestor", report.engineHead, "HEAD"], { allowFailure: true });
  const upToDate = ancestor.status === 0;
  if (!upToDate) {
    // Record ancestry only; the "ours" strategy cannot conflict. Contents come from the overlay below.
    const merge = git(root, ["merge", "--no-commit", "--no-ff", "-s", "ours", release.sourceRef], { allowFailure: true });
    if (merge.status !== 0) {
      report.status = "merge-failed";
      report.message = merge.stderr || merge.stdout || "engine ancestry merge failed";
      git(root, ["merge", "--abort"], { allowFailure: true });
      runtimeSnapshot.restore();
      runtimeSnapshot = null;
      report.runtimeStateUntracked = untrackRuntimeState(root).length;
      appendLedger("merge-failed", {slug: row.slug, status: report.status, message: report.message});
      report.channelHead = gitHead(root);
      emit(report);
      process.exitCode = 2;
    }
  }

  if (!report.status.startsWith("merge-failed")) {
    const overlay = overlayEngineRelease(root, release.sourceRef);
    report.engineOwnedRestored = overlay.restored;
    report.engineOwnedRemoved = overlay.removed;
    report.runtimeStateUntracked = runtimeSnapshot.finish().length;
    runtimeSnapshot = null;
    const staged = git(root, ["diff", "--cached", "--name-only"]).stdout.split(/\r?\n/).filter(Boolean);
    if (!upToDate) git(root, ["commit", "-q", "--no-verify", "-m", `Sync engine release ${release.tag || release.engineTreeHash} (overlay: ${overlay.restored.length} restored, ${overlay.removed.length} removed)`]);
    else if (staged.length) git(root, ["commit", "-q", "--no-verify", "-m", `sync: heal engine-owned drift against ${release.tag || release.engineTreeHash} (${overlay.restored.length} restored, ${overlay.removed.length} removed)`]);
    report.status = upToDate ? (staged.length ? "synced-healed" : "up-to-date") : "synced-overlay";
    report.message = upToDate ? (staged.length ? "channel already had the release; engine-owned drift healed" : "channel already contains the selected engine tree; runtime state is preserved outside the Git index") : "engine release overlaid";
    report.channelHead = gitHead(root);
    report.mergeCommit = report.channelHead;
    const synced = computeEngineTreeHash(root, "HEAD").hash;
    if (synced !== release.engineTreeHash && release.released) throw new Error(`overlay produced engine tree ${synced}, not release ${release.engineTreeHash}`);
    appendLedger("engine-overlay", {slug: row.slug, restored: overlay.restored.length, removed: overlay.removed.length, paths: [...overlay.restored, ...overlay.removed].slice(0, 50)});
    appendLedger("runtime-state-untracked", {slug: row.slug, count: report.runtimeStateUntracked});
    registry.channels[row.slug] = { ...row, lastSyncAt: new Date().toISOString(), lastSyncedEngineHead: report.engineHead, head: report.channelHead };
    writeRegistry(engineRoot, registry);
    appendLedger("registry-updated", {slug: row.slug, channelHead: report.channelHead, engineHead: report.engineHead});
    emit(report);
  }
} catch (error) {
  if (runtimeSnapshot) {
    try { runtimeSnapshot.restore(); } catch {}
    runtimeSnapshot = null;
  }
  try { appendLedger("failed", {error: error.message}); } catch {}
  const report = { schemaVersion: 2, status: "blocked", message: error.message };
  emit(report);
  process.exitCode = 1;
}
