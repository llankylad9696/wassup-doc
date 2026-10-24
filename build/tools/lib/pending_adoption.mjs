import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawn, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {clearShipDrainRequest, isProcessAlive, liveStageOwners, stopAutopilot} from "./autopilot_drain.mjs";
import {computeEngineTreeHash} from "./engine_tree.mjs";
import {readControlPacket} from "./control_packet.mjs";
import {readRegistry, channelBySlug, registryPathForEngine} from "./channel_projects.mjs";
import {resolveQualificationLineageLocation} from "./provider_qualification_release.mjs";

const FILE = "build/runtime/pending_adoption.json";
const RESULT = "build/runtime/pending_adoption_result.json";
const fileFor = root => path.join(root, FILE);
const read = file => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
function write(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temporary, file);
}
function run(command, args, cwd, env = process.env) {
  const child = spawnSync(command, args, {cwd, env, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 64 * 1024 * 1024});
  // W721: keep the per-step timings of a boundary adoption (channel_sync / adopt-release print SHIP_SUBSTEP on stderr); the
  // 2026-10-24 adopt-release took 15.5 min here vs ~60 s in a ship and left no trace of where.
  for (const line of String(child.stderr || "").split(/\r?\n/)) if (line.startsWith("SHIP_SUBSTEP ")) process.stderr.write(`${line}\n`);
  if (child.error || child.status !== 0) throw new Error(`${path.basename(command)} ${path.basename(String(args?.[0] || ""))} failed (${child.error?.code || child.status || "unknown"}): ${String(child.stderr || child.stdout || "").trim().slice(-400)}`);
  return String(child.stdout || "").trim();
}
const git = (root, ...args) => run("git", args, root);
const validTag = tag => /^engine-release-[0-9a-f]{64}-[0-9a-f]{64}$/.test(tag || "");
function assertPending(row) {
  if (row?.schemaVersion !== 1 || !["pending", "failed"].includes(row.status) || !validTag(row.releaseTag) ||
      row.engineTreeHash !== row.releaseTag.slice(15, 79) || !/^EP\d{3}$/.test(row.episode || "") ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row.slug || "") || !/^[A-Za-z0-9._:-]+$/.test(row.shipId || "") ||
      !Number.isSafeInteger(row.shipStartedAt) || row.shipStartedAt < 1) throw new Error("pending adoption record is malformed");
  return row;
}
export function readPendingAdoption(root) { const row = read(fileFor(root)); return row ? assertPending(row) : null; }

export function queuePendingAdoption({root, engineRoot, releaseTag, engineTreeHash, shipId, shipStartedAt, slug, episode,
  lookupChannel = (base, name) => channelBySlug(readRegistry(base), name)}) {
  const row = assertPending({schemaVersion: 1, status: "pending", releaseTag, engineTreeHash, shipId,
    shipStartedAt: Number(shipStartedAt), slug, episode, queuedAt: new Date().toISOString()});
  const registered = lookupChannel(engineRoot, slug);
  if (path.resolve(registered.root) !== path.resolve(root)) throw new Error("pending adoption target differs from registered channel");
  const existing = readPendingAdoption(root);
  if (existing && existing.shipStartedAt > row.shipStartedAt) return existing;
  if (existing && existing.shipStartedAt === row.shipStartedAt && existing.shipId !== row.shipId)
    throw new Error("concurrent ships have the same ordering identity");
  write(fileFor(root), row);
  return row;
}

export function clearPendingAdoption(root, shipStartedAt) {
  const existing = readPendingAdoption(root);
  if (existing && existing.shipStartedAt <= Number(shipStartedAt)) fs.rmSync(fileFor(root), {force: true});
}

function snapshot(files) {
  return new Map(files.map(file => [file, fs.existsSync(file) ? fs.readFileSync(file) : null]));
}
function restore(bytes) {
  for (const [file, value] of bytes) {
    if (value === null) fs.rmSync(file, {force: true});
    else { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, value); }
  }
}
function lineageState(root, slug) {
  const location = resolveQualificationLineageLocation({root, target: {slug, episodeId: null}});
  if (!location.ledgerPath) return null;
  const ref = spawnSync("git", ["rev-parse", "--verify", location.refName], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (ref.error || ![0, 1, 128].includes(ref.status)) throw new Error("cannot inspect qualification lineage ref");
  return {file: path.join(root, location.ledgerPath), refName: location.refName,
    oldOid: ref.status === 0 ? String(ref.stdout).trim() : null};
}
function verifyPacket(engineRoot, root, branch) {
  const before = git(root, "rev-parse", "HEAD");
  if (git(root, "symbolic-ref", "--short", "HEAD") !== branch) throw new Error("channel branch changed before packet refresh");
  run(process.execPath, [path.join(engineRoot, "plan/tools/packet_sync.mjs"), "--root", root, "--quiet"], root,
    {...process.env, PACKET_SYNC_BRANCH: branch});
  if (git(root, "rev-parse", "HEAD") !== before) throw new Error("channel HEAD changed during packet refresh");
  const packet = readControlPacket(root);
  if (packet?.current_revision_sha !== before || packet?.next_action?.exact_head !== before) throw new Error("packet identity did not refresh to channel HEAD");
}

// The replaced watcher can still hold its log for a moment after it is stopped (Windows EBUSY): the queued adoption of
// ship s failed there after a 20-minute apply (EP001 2026-10-23 00:22Z). Retry briefly before failing.
function openLogWithRetry(file, {attempts = 30, waitMs = 500} = {}) {
  for (let attempt = 1; ; attempt++) {
    try { return fs.openSync(file, "a"); }
    catch (error) {
      if (!["EBUSY", "EPERM", "EACCES"].includes(error?.code) || attempt >= attempts) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitMs);
    }
  }
}
// The applying watcher's own parent chain (ship_release's `cmd /c ... 1>>autopilot_watch.stdout.log`) keeps the shared log
// open without write sharing, so the replacement can never open it while that chain lives (EP001 2026-10-23 12:38Z: ship ad's
// adoption failed EBUSY after the retry). A still-busy log gets a dated sibling instead of failing the adoption.
export function openWatcherLog(root, stream, stamp, {open = openLogWithRetry} = {}) {
  const shared = path.join(root, `build/runtime/autopilot_watch.${stream}.log`);
  try { return open(shared); }
  catch (error) {
    if (!["EBUSY", "EPERM", "EACCES"].includes(error?.code)) throw error;
    return fs.openSync(path.join(root, `build/runtime/autopilot_watch.${stream}.${stamp}.log`), "a");
  }
}
function startWatcher(root, engineRoot) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "");
  const out = openWatcherLog(root, "stdout", stamp);
  const err = openWatcherLog(root, "stderr", stamp);
  try {
    const codexPath = path.join(engineRoot, "build/runtime/tools/codex-cli/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe");
    const child = spawn(process.execPath, [path.join(root, "build/tools/autopilot.mjs"), "--watch"],
      {cwd: root, env: {...process.env, PRODUCTION_AGENT: "agent", CODEX_CLI_PATH: process.env.CODEX_CLI_PATH || codexPath},
        detached: true, windowsHide: true, shell: false, stdio: ["ignore", out, err]});
    child.once("error", () => {});
    if (!child.pid) throw new Error("replacement watcher could not start");
    child.unref();
  } finally { fs.closeSync(out); fs.closeSync(err); }
  return true;
}
function restartWatcher(root, processId, engineRoot) {
  const owner = read(path.join(root, "build/runtime/autopilot_watch_owner.json"));
  if (owner?.pid !== processId) {
    if (process.argv.includes("--watch")) throw new Error("watcher ownership changed before adoption handoff");
    return false;
  }
  startWatcher(root, engineRoot);
  // The current process has already completed its stage. Its loaded modules
  // describe the old engine and must never perform another claim.
  setImmediate(() => process.exit(0));
  return true;
}

function launchBridge({root, engineRoot}) {
  const ownerFile = path.join(root, "build/runtime/pending_adoption_bridge_owner.json");
  const owner = read(ownerFile);
  if (isProcessAlive(owner?.pid)) return owner.pid;
  const log = fs.openSync(path.join(root, "build/runtime/pending_adoption_bridge.log"), "a");
  try {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--bridge", "--channel-root", root,
      "--engine-root", engineRoot], {cwd: root, env: {...process.env, TQP_SHIP_PARENT_PID: ""},
      detached: true, windowsHide: true, shell: false, stdio: ["ignore", log, log]});
    child.once("error", () => {});
    if (!child.pid) throw new Error("pending adoption bridge could not start");
    write(ownerFile, {schemaVersion: 1, pid: child.pid, startedAt: new Date().toISOString()});
    child.unref();
    const drainFile = path.join(root, "build/runtime/autopilot_drain_request.json"), deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      const drain = read(drainFile), pending = readPendingAdoption(root);
      if (drain?.shipPid === child.pid || !drain || pending?.status !== "pending") break;
      if (!isProcessAlive(child.pid)) throw new Error("pending adoption bridge exited before owning the drain");
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
    if (read(drainFile)?.shipPid && read(drainFile).shipPid !== child.pid && readPendingAdoption(root)?.status === "pending")
      throw new Error("pending adoption bridge did not take over the drain");
    return child.pid;
  } finally { fs.closeSync(log); }
}

function runBridge({root, engineRoot}) {
  const ownerFile = path.join(root, "build/runtime/pending_adoption_bridge_owner.json");
  try { return runBridgeOwned({root, engineRoot}); }
  finally { if (read(ownerFile)?.pid === process.pid) fs.rmSync(ownerFile, {force: true}); }
}
function runBridgeOwned({root, engineRoot}) {
  // Bootstrap only: a watcher loaded before this feature existed cannot see
  // the queue. This coordinator owns a scoped drain until that old watcher
  // reaches its stage boundary; normal future releases use the supervisor hook.
  try { stopAutopilot({root, waitMs: 7 * 24 * 60 * 60 * 1000}); }
  catch {
    const row = readPendingAdoption(root);
    if (row?.status === "pending") {
      write(fileFor(root), {...row, status: "failed", failure: {code: "PENDING_ADOPTION_BRIDGE_FAILED", at: new Date().toISOString()}});
      write(path.join(root, RESULT), {schemaVersion: 1, status: "failed", shipId: row.shipId,
        releaseTag: row.releaseTag, reason: "PENDING_ADOPTION_BRIDGE_FAILED"});
    }
    throw new Error("pending adoption bridge could not drain the previous watcher");
  }
  const result = applyPendingAdoption({root, engineRoot, onAdopted: () => startWatcher(root, engineRoot)});
  if (result?.status !== "pending-adoption-restarting") throw new Error(`bridge stopped: ${result?.reason || result?.status || "no pending adoption"}`);
  return result;
}

// Called before any claim. The old watcher never runs another P stage after its
// own engine bytes have been replaced: it hands ownership to a fresh watcher.
export function applyPendingAdoption({root, engineRoot, processId = process.pid, execute = run, onAdopted = null,
  lookupChannel = (base, slug) => channelBySlug(readRegistry(base), slug),
  releaseHash = (base, tag) => computeEngineTreeHash(base, tag).hash,
  channelHash = base => computeEngineTreeHash(base, "HEAD").hash,
  refreshPacket = verifyPacket, gitCommand = git, resolveLineageState = lineageState,
  stagedChanges = base => {
    const result = spawnSync("git", ["diff", "--cached", "--quiet"], {cwd: base, windowsHide: true, shell: false});
    if (result.status === 1) return true;
    if (result.status !== 0) throw new Error("could not inspect adoption commit index");
    return false;
  }} = {}) {
  let row;
  try { row = readPendingAdoption(root); }
  catch {
    write(path.join(root, RESULT), {schemaVersion: 1, status: "failed", reason: "PENDING_ADOPTION_MALFORMED"});
    return {status: "pending-adoption-failed", reason: "PENDING_ADOPTION_MALFORMED"};
  }
  if (!row) return null;
  if (row.status === "failed") return {status: "pending-adoption-failed", reason: row.failure?.code || "PENDING_ADOPTION_FAILED", shipId: row.shipId};
  try { if (liveStageOwners(root).length) return {status: "pending-adoption-waiting-for-stage", shipId: row.shipId}; }
  catch {
    write(path.join(root, RESULT), {schemaVersion: 1, status: "failed", shipId: row.shipId, reason: "STAGE_OWNER_INDEX_MALFORMED"});
    return {status: "pending-adoption-failed", reason: "STAGE_OWNER_INDEX_MALFORMED", shipId: row.shipId};
  }
  const lock = `${fileFor(root)}.lock`;
  let fd;
  try { fd = fs.openSync(lock, "wx"); }
  catch { return {status: "pending-adoption-busy", shipId: row.shipId}; }
  let previousHead = null, saved = null, changed = false, lineage = null;
  try {
    if (liveStageOwners(root).length) return {status: "pending-adoption-waiting-for-stage", shipId: row.shipId};
    const current = readPendingAdoption(root);
    if (current.shipId !== row.shipId) return {status: "pending-adoption-superseded", shipId: row.shipId};
    const registered = lookupChannel(engineRoot, row.slug);
    if (path.resolve(registered.root) !== path.resolve(root) || registered.branch !== `channel/${row.slug}`)
      throw new Error("registered channel identity changed");
    if (releaseHash(engineRoot, row.releaseTag) !== row.engineTreeHash)
      throw new Error("tagged engine tree differs from queued hash");
    previousHead = gitCommand(root, "rev-parse", "HEAD");
    const files = [path.join(root, "build/gate_manifest.json"), path.join(root, "build/runtime/engine_release_adoption.json"),
      path.join(root, "build/runtime/reuse_ledger.jsonl"),
      // adopt-release appends a delegated approval whose evidence lives in git-tracked build/gate_evidence: a rollback that kept
      // the approval but reset the evidence broke every later delegation check (ship ae preflight, EP001 2026-10-23).
      path.join(root, "build/runtime/build_delegation.json"),
      path.join(root, ".codex/control-packet.runtime.json"),
      path.join(engineRoot, "build/runtime/channel_sync_ledger.jsonl"), registryPathForEngine(engineRoot)];
    lineage = resolveLineageState(root, row.slug);
    if (lineage) files.push(lineage.file);
    saved = snapshot(files);
    changed = true;
    execute(process.execPath, [path.join(engineRoot, "build/tools/channel_sync.mjs"), "--channel", row.slug,
      "--engine-root", engineRoot, "--release", row.releaseTag], engineRoot, {...process.env, TQP_SYNC_EXEMPT_RUN_ID: process.env.STAGE_RUN_ID || "", TQP_SYNC_EXEMPT_LEASE_PID: String(process.pid)});
    if (channelHash(root) !== row.engineTreeHash) throw new Error("synced channel tree differs from queued release");
    execute(process.execPath, [path.join(root, "build/tools/production_mode.mjs"), "--adopt-release", "--episode", row.episode], root,
      {...process.env, PRODUCTION_AGENT: "agent"});
    gitCommand(root, "add", "-f", "build/gate_manifest.json", "build/gate_evidence");
    if (lineage && fs.existsSync(lineage.file)) gitCommand(root, "add", "-f", "--", path.relative(root, lineage.file));
    if (stagedChanges(root)) gitCommand(root, "commit", "-q", "-m", `channel: adopt engine release ${row.engineTreeHash.slice(0, 7)}`);
    refreshPacket(engineRoot, root, `channel/${row.slug}`);
    const latest = readPendingAdoption(root);
    if (latest?.shipId !== row.shipId) throw new Error("pending adoption was superseded during apply");
    write(path.join(root, RESULT), {schemaVersion: 1, status: "adopted", shipId: row.shipId,
      releaseTag: row.releaseTag, engineTreeHash: row.engineTreeHash, channelHead: gitCommand(root, "rev-parse", "HEAD"), at: new Date().toISOString()});
    fs.rmSync(fileFor(root), {force: true});
    const restarted = onAdopted ? onAdopted({root, row}) : restartWatcher(root, processId, engineRoot);
    return {status: restarted ? "pending-adoption-restarting" : "pending-adoption-applied", shipId: row.shipId};
  } catch (error) {
    let rollback = null;
    if (changed && previousHead) {
      try {
        gitCommand(root, "reset", "--hard", previousHead);
        if (saved) restore(saved);
        if (lineage?.refName) {
          if (lineage.oldOid) gitCommand(root, "update-ref", lineage.refName, lineage.oldOid);
          else { try { gitCommand(root, "update-ref", "-d", lineage.refName); } catch { /* no ref was created */ } }
        }
      }
      catch { rollback = "ROLLBACK_FAILED"; }
    }
    const failed = {...row, status: "failed", failure: {code: rollback || "PENDING_ADOPTION_APPLY_FAILED", message: String(error?.message || error).slice(0, 600), at: new Date().toISOString()}};
    const latest = readPendingAdoption(root);
    if (latest && latest.shipId !== row.shipId) return {status: "pending-adoption-superseded", shipId: row.shipId};
    write(fileFor(root), failed);
    write(path.join(root, RESULT), {schemaVersion: 1, status: "failed", shipId: row.shipId, releaseTag: row.releaseTag,
      oldEngineHead: previousHead, reason: failed.failure.code});
    return {status: "pending-adoption-failed", reason: failed.failure.code, shipId: row.shipId};
  } finally { fs.closeSync(fd); fs.rmSync(lock, {force: true}); }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), value = flag => args[args.indexOf(flag) + 1];
  try {
    if (args[0] === "--queue") console.log(JSON.stringify(queuePendingAdoption({root: value("--channel-root"), engineRoot: value("--engine-root"),
      releaseTag: value("--release"), engineTreeHash: value("--hash"), shipId: value("--ship-id"),
      shipStartedAt: value("--ship-started-at"), slug: value("--slug"), episode: value("--episode")})));
    else if (args[0] === "--clear") clearPendingAdoption(value("--channel-root"), value("--ship-started-at"));
    else if (args[0] === "--clear-ship-drain") clearShipDrainRequest(value("--channel-root"), value("--ship-pid"));
    else if (args[0] === "--launch-bridge") console.log(`pending adoption bridge pid=${launchBridge({root: value("--channel-root"), engineRoot: value("--engine-root")})}`);
    else if (args[0] === "--bridge") console.log(JSON.stringify(runBridge({root: value("--channel-root"), engineRoot: value("--engine-root")})));
    else throw new Error("unknown pending adoption operation");
  } catch (error) { console.error(`pending adoption refused: ${error.message}`); process.exitCode = 1; }
}
