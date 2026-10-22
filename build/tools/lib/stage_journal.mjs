import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {resolveEpisodeAuthority} from "./episode_arbitration.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {readJson as readStreamJson, renameWithRetry} from "./files.mjs";
import {redactPersistedSecrets,redactSecretText} from "./secret_redaction.mjs";
import {candidateBatchPoolBinding,candidateBatchSemanticBinding,computeBatchHash} from "./batch_hash.mjs";
import {recordActiveStageBudgetExceeded,recordStageRunStart,recordStageRunTerminal} from "./stage_timing.mjs";

const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
const now = () => new Date().toISOString();
// STALE_MS: single source for the "how old before a heartbeat is considered stale" threshold.
// Was hardcoded as the literal 120000 in three places (renderStatus, beginStage, stageTrustworthy)
// -- exactly the copy-drift failure mode this file's own header warns about. One constant now.
const STALE_MS = 120000;
const TERMINAL_LOCK_TIMEOUT_MS = 180000;
const LOCK_WARN_MS = 2000;
const JOURNAL_RUNTIME_DIR = ["build", "runtime", "stage_journal"];
const heldJournalLocks = new Set();

function recordTimingSignal(record) {
  try { record(); } catch { /* Timing and budget alerts are observational and cannot fail a stage. */ }
}

function runtimePath(root, ...parts) {
  return path.join(root, ...JOURNAL_RUNTIME_DIR, ...parts);
}

function episodeKey(value) {
  const normalized = String(value || "").toUpperCase();
  return /^EP[0-9]{3,4}$/.test(normalized) ? normalized : "__GLOBAL__";
}

function revisionSidecarPath(root, episode, sha256) {
  return runtimePath(root, "job-input-revisions", episodeKey(episode), `${sha256}.json`);
}

function updateHashFromFile(hash, file) {
  const fd = fs.openSync(file, "r"), buffer = Buffer.alloc(8 * 1024 * 1024);
  try { let count; while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count)); }
  finally { fs.closeSync(fd); }
}

function receiptDir(root) {
  return runtimePath(root, "completion-receipts");
}

function readJsonFile(file) {
  try {
    return readStreamJson(file);
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function readRevisionSidecars(root, compactRows) {
  return (compactRows || []).map(row => {
    if (!row.detailSidecar) return row;
    if (!/^[a-f0-9]{64}$/.test(row.detailSha256 || "")) throw new Error("stage journal revision sidecar hash is malformed");
    const file = revisionSidecarPath(root, row.episode, row.detailSha256);
    if (row.detailSidecar !== path.relative(root, file).replaceAll("\\", "/")) throw new Error("stage journal revision sidecar path is malformed");
    const bytes = fs.readFileSync(file);
    if (crypto.createHash("sha256").update(bytes).digest("hex") !== row.detailSha256) throw new Error("stage journal revision sidecar hash mismatch");
    const full = JSON.parse(bytes);
    if (full.jobId !== row.jobId || full.revision !== row.revision || full.episode !== row.episode) throw new Error("stage journal revision sidecar identity mismatch");
    return full;
  });
}

function persistRevisionDetails(root, row) {
  const full = redactPersistedSecrets(row, {root});
  const bytes = `${JSON.stringify(full, null, 2)}\n`;
  const detailSha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const file = revisionSidecarPath(root, row.episode, detailSha256);
  // Immutable content-addressed files need no shared lock. Publish before the journal pointer.
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
    fs.writeFileSync(tmp, bytes, {flush: true});
    replaceWithRetry(tmp, file);
  }
  const {fingerprints, ...compact} = full;
  return {...compact, detailSha256, detailSidecar: path.relative(root, file).replaceAll("\\", "/")};
}

function loadCompletionReceipts(root) {
  const dir = receiptDir(root);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, {withFileTypes: true})
    .filter(entry => entry.isFile() && entry.name.endsWith(".json"))
    .map(entry => readJsonFile(path.join(dir, entry.name)))
    .filter(row => row && row.schemaVersion === 1 && ["completed", "failed", "interrupted", "parked", "superseded"].includes(row.event) && row.stage && row.runId && Number.isFinite(Date.parse(row.updatedAt || "")));
}

function applyCompletionReceipts(journal, receipts) {
  for (const receipt of receipts) {
    const existing = (journal.history || []).find(row => row.runId === receipt.runId && row.event === receipt.event) || indexedTerminalEvent(journal, receipt.episode, receipt.stage);
    if (existing?.runId === receipt.runId && existing.event === receipt.event) continue;
    const event = {...receipt};
    delete event.schemaVersion;
    journal.history ||= [];
    journal.history.push(event);
    indexTerminal(journal, event);
    if (event.event === "completed" && (!journal.lastCompleted || Date.parse(event.updatedAt) >= Date.parse(journal.lastCompleted.updatedAt || ""))) journal.lastCompleted = event;
    else if (["failed", "interrupted"].includes(event.event) && (!journal.lastFailure || Date.parse(event.updatedAt) >= Date.parse(journal.lastFailure.updatedAt || ""))) journal.lastFailure = event;
    if (journal.active?.[event.runId]) delete journal.active[event.runId];
  }
  return journal;
}

function writeCompletionReceipt(root, receipt) {
  const file = path.join(receiptDir(root), `${receipt.runId}.json`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  if (fs.existsSync(file)) return file;
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(redactPersistedSecrets(receipt), null, 2)}\n`);
  replaceWithRetry(tmp, file);
  return file;
}

// 2026-07-17: an "active" stage record used to be judged stale purely by a 2-minute heartbeat
// timeout, even when its recorded pid had already exited (e.g. a tool call was forcibly
// interrupted rather than receiving SIGINT/SIGTERM, so stage_runner.mjs's own cleanup handlers
// never ran). That left genuinely-dead runs blocking new work for up to 2 minutes with no way
// to tell "slow but alive" from "already gone" apart from waiting it out. isAlive() gives an
// immediate, correct answer via a zero-signal liveness probe (process.kill(pid,0) does not
// actually signal the process -- it only reports ESRCH if no such pid exists) so a dead run is
// recognized instantly instead of on a timer.
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; }
  catch (error) { // W541-declared: DECISIONS row Hardwired behaviour; unknown liveness cannot prove a stale owner.
    return error?.code !== "ESRCH";
  }
}

function actor() {
  if (process.env.PRODUCTION_AGENT) return process.env.PRODUCTION_AGENT.toLowerCase();
  if (process.env.CODEX_THREAD_ID || process.env.CODEX_SHELL) return "codex";
  if (process.env.CLAUDE_CODE || process.env.CLAUDECODE || process.env.ANTHROPIC_API_KEY) return "claude";
  return "user-shell";
}

function redact(value) {
  const text = String(value || "");
  if (/^(?:sk[_-]|eyJ[A-Za-z0-9_-]*\.)/i.test(text) || text.length > 120 && /^[A-Za-z0-9._~-]+$/.test(text)) return "[REDACTED]";
  return redactSecretText(text).replace(/([?&](?:api[_-]?key|key|token|access[_-]?token|client[_-]?secret|wskey)=)[^&\s]+/gi,"$1[REDACTED]");
}

export function hashPath(target) {
  if (!fs.existsSync(target)) return null;
  const stat = fs.statSync(target);
  const hash = crypto.createHash("sha256");
  if (stat.isFile()) updateHashFromFile(hash, target);
  else {
    const walk = dir => {
      for (const entry of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))) {
        const file = path.join(dir,entry.name);
        if (entry.isDirectory()) walk(file);
        else if (entry.isFile()) { hash.update(path.relative(target,file).replaceAll("\\","/")); updateHashFromFile(hash, file); }
      }
    };
    walk(target);
  }
  return hash.digest("hex");
}

// Exported as the shared episode resolver; explicit IDs remain selectors and are
// checked against the active-job/reservation/cursor authority.
export function episodeFrom(root,explicit="",additionalExplicit=[]) {
  return resolveEpisodeAuthority(root,{explicit,additionalExplicit:[...(Array.isArray(additionalExplicit)?additionalExplicit:[additionalExplicit]),process.env.EPISODE_ID||""],source:"stage"}).episode;
}

// Authoring tools (A05 narration) run before A06 publishes the episode's job, so job/reservation/cursor authority cannot exist
// yet; with nothing active they bind the explicit episode under the declared "new-authoring" authority (as production-mode does
// in stage_runner). Once a job exists the normal rule applies (2026-10-22: A05 could never run in a channel).
export function authoringEpisodeFrom(root,explicit){
  try { return episodeFrom(root,explicit); }
  catch (error) {
    if(!/^EP\d{3}$/i.test(String(explicit||"")))throw error;
    return resolveEpisodeAuthority(root,{explicit:String(explicit).toUpperCase(),source:"new-authoring"}).episode;
  }
}

function journalEpisodeAuthority(root,episode) {
  const normalized=String(episode||"").toUpperCase();
  try {
    const reservation=JSON.parse(fs.readFileSync(path.join(root,"production","reservations",normalized,"reservation.json"),"utf8"));
    const owner=JSON.parse(fs.readFileSync(path.join(jobDirectoryForEpisode(root,normalized,reservation.jobId),"job.json"),"utf8"));
    if(reservation.episode===normalized&&owner.episode===normalized&&owner.jobId===reservation.jobId)return normalized;
  } catch {}
  return episodeFrom(root,normalized);
}

function initial(root) {
  return {schemaVersion:1,project:path.basename(root),episode:episodeFrom(root),updatedAt:now(),lastCompleted:null,active:{},terminalIndex:{},history:[]};
}

const terminalEvents=new Set(["completed","failed","interrupted","parked","superseded","invalidated"]);

// Auto-reconciliation is diagnostic/control-plane history, not a producer completion.  Keep its
// stage identity outside the canonical journal-name aliases so recovery_resolver cannot mistake
// the event for a newer completed/failed producer record.
export const AUTO_RECONCILE_STAGE = "__AUTO_RECONCILE__";
function indexTerminal(journal,event) {
  if (!terminalEvents.has(event?.event) || !event?.stage) return;
  const episode=String(event.episode || "__GLOBAL__").toUpperCase();
  journal.terminalIndex ||= {};
  journal.terminalIndex[episode] ||= {};
  const prior=journal.terminalIndex[episode][event.stage];
  if (!prior || String(prior.updatedAt || "").localeCompare(String(event.updatedAt || "")) <= 0)
    journal.terminalIndex[episode][event.stage]=event;
}

function backfillTerminalIndex(journal) {
  journal.terminalIndex ||= {};
  for (const [episode,bucket] of Object.entries(journal.terminalIndex)) {
    if (!bucket || typeof bucket!=="object" || Array.isArray(bucket)) throw new Error(`stage journal terminalIndex.${episode} is malformed`);
    for (const stage of Object.keys(bucket)) indexedTerminalEvent(journal,episode,stage);
  }
  for (const event of journal.history || []) indexTerminal(journal,event);
}

export function indexedTerminalEvent(journal,episode,stage) {
  const episodeKey=String(episode || "__GLOBAL__").toUpperCase(), index=journal?.terminalIndex;
  if (index == null) return null; // legacy journals are migrated by their next terminal write
  if (typeof index!=="object" || Array.isArray(index)) throw new Error("stage journal terminalIndex is malformed");
  const bucket=index[episodeKey];
  if (bucket == null) return null;
  if (typeof bucket!=="object" || Array.isArray(bucket)) throw new Error(`stage journal terminalIndex.${episodeKey} is malformed`);
  const event=bucket[stage];
  if (event == null) return null;
  if (typeof event!=="object" || Array.isArray(event) || event.stage!==stage || String(event.episode || "__GLOBAL__").toUpperCase()!==episodeKey || !terminalEvents.has(event.event) || !Number.isFinite(Date.parse(event.updatedAt || "")))
    throw new Error(`stage journal terminalIndex entry is invalid for ${episodeKey}/${stage}`);
  return event;
}

export function renderStageStatus(journal,{nowMs=Date.now(),isRunAlive=isAlive}={}) {
  const active=Object.values(journal.active || {}).sort((a,b)=>String(b.updatedAt).localeCompare(String(a.updatedAt)));
  const lines=[`# STAGE STATUS — ${journal.project}`,`Updated: ${journal.updatedAt}`,"","This is the immediate operational checkpoint written by tools. It does not replace committed evidence in PIPELINE_STATE.md.","",`## Last completed`,`- ${journal.lastCompleted ? `${journal.lastCompleted.stage} by ${journal.lastCompleted.agent} at ${journal.lastCompleted.completedAt}` : "none"}`];
  if (journal.lastCompleted?.next) lines.push(`- Next: ${journal.lastCompleted.next}`);
  lines.push("","## Active or interrupted work");
  if (!active.length) lines.push("- none");
  for (const item of active) {
    const age=nowMs-Date.parse(item.updatedAt || item.startedAt || 0);
    // PARKED (2026-07-27, H1/GATE_HARDENING_AUDIT.md): a deliberate review-yield exit (e.g. the
    // semantic-QA yield) has no more heartbeats coming on purpose -- it is not stale/interrupted,
    // it is correctly waiting on a human. Never apply the staleness heuristic to it.
    const stale=item.status==="parked" ? "PARKED" : (age > STALE_MS || !isRunAlive(item.pid)) ? "STALE/INTERRUPTED" : item.status.toUpperCase();
    lines.push(`- ${item.stage} — ${stale} — ${item.agent} — run ${item.runId} — heartbeat ${item.updatedAt}`);
    if (item.next) lines.push(`  - Intended next: ${item.next}`);
    if (item.command?.length) lines.push(`  - Command: ${item.command.join(" ")}`);
  }
  lines.push("","## Recovery rule","1. If an active record is fresh, do not duplicate it.","2. If it is stale, inspect its command/evidence, then resume from the last completed stage or rerun only the interrupted idempotent stage.","3. Read PIPELINE_STATE.md for committed production truth and this file for the most recent tool boundary.","");
  return lines.join("\n");
}

function renderStatus(root,journal) {
  const file=path.join(root,"build","STAGE_STATUS.md"),tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.mkdirSync(path.dirname(file),{recursive:true}); fs.writeFileSync(tmp,renderStageStatus(journal)); replaceWithRetry(tmp,file);
}

// Windows can briefly refuse an otherwise-valid atomic rename while an
// antivirus/indexer or a concurrent reader has the destination open. Keep
// the journal mutation fail-closed, but absorb only this transient collision
// inside a short bounded window; never fall back to a non-atomic write.
function replaceWithRetry(tmp,file) { renameWithRetry(tmp,file,{attempts:8,baseDelayMs:25,removeSourceOnFailure:true}); }

/** Open the stage-journal lock file exclusively, waiting (bounded) for live owners. Shared by journal mutation and
 *  channel runtime sync so both wait the same way (the sync failed instantly on a millisecond journal write three
 *  times on 2026-09-28). */
export function openStageJournalLock(lock,{timeoutMs=60000,timeoutMessage="stage journal lock timeout",baseDelayMs=25,maxDelayMs=250}={}) {
  let fd=null;
  // Time-bounded (was 120 x 25 ms = 3 s, which crashed the live watcher under heartbeat/stage contention,
  // 2026-09-28). Windows delete-pending locks raise EPERM/EACCES/EBUSY: contention, not failure. A lock whose
  // owner pid is dead and that is older than 30 s is recovered.
  const deadline=Date.now()+timeoutMs;
  let delayMs = Math.max(1, Number(baseDelayMs) || 25);
  while (Date.now()<deadline) {
    try { fd=fs.openSync(lock,"wx"); break; }
    catch (error) {
      if (!["EEXIST","EPERM","EACCES","EBUSY"].includes(error.code)) throw error;
      if (error.code==="EEXIST") {
        try {
          const owner=JSON.parse(fs.readFileSync(lock,"utf8")), age=Date.now()-fs.statSync(lock).mtimeMs;
          let alive=true; try { process.kill(Number(owner.pid),0); } catch (probe) { alive=probe?.code==="EPERM"; }
          if (!alive && age>30000) { fs.rmSync(lock,{force:true}); continue; }
        } catch {}
      }
      sleep(Math.min(delayMs, Math.max(1, deadline - Date.now())));
      delayMs = Math.min(Math.max(delayMs * 2, delayMs + 1), Math.max(delayMs, Number(maxDelayMs) || 250));
    }
  }
  if (fd == null) throw new Error(timeoutMessage);
  return fd;
}
export function mutateStageJournal(root,fn,options={}) { return mutate(root,fn,options); }
function recordLockHold(root, holdMs, operation) {
  const row = {schemaVersion: 1, operation, holdMs, recordedAt: now(), pid: process.pid};
  try {
    const file = runtimePath(root, "lock-holds.jsonl");
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
  } catch {}
  if (holdMs > LOCK_WARN_MS) console.warn(`stage journal lock held ${holdMs} ms during ${operation}`);
}

function mutate(root,fn,{lockTimeoutMs=60000}={}) {
  const build=path.join(root,"build"),file=path.join(build,"stage_journal.json"),lock=`${file}.lock`;
  const lockKey = path.resolve(lock).toLowerCase();
  if (heldJournalLocks.has(lockKey)) throw new Error("stage journal mutation is not re-entrant");
  fs.mkdirSync(build,{recursive:true});
  let snapshot;
  try { snapshot = readJsonFile(file) || initial(root); }
  catch (error) { throw new Error(`stage journal is corrupt; recover it from evidence before continuing: ${error.message}`); }
  // Episode arbitration repeatedly parses large job manifests; do it before taking the journal lock.
  const episode = journalEpisodeAuthority(root, snapshot.episode || "");
  const revisions = new Map();
  for (const row of snapshot.jobInputRevisions || []) {
    if (Object.hasOwn(row, "fingerprints")) revisions.set(JSON.stringify(row), persistRevisionDetails(root, row));
  }
  const receipts = loadCompletionReceipts(root);
  const fd=openStageJournalLock(lock,{timeoutMs:lockTimeoutMs});
  heldJournalLocks.add(lockKey);
  const acquiredAt = Date.now();
  let result = null;
  try {
    fs.writeSync(fd, JSON.stringify({kind:"stage-journal",pid:process.pid,acquiredAt:new Date().toISOString()}));
    fs.fsyncSync(fd);
    let journal=fs.existsSync(file) ? null : snapshot;
    if(fs.existsSync(file)){try { journal=JSON.parse(fs.readFileSync(file,"utf8")); } catch(error) { throw new Error(`stage journal is corrupt; recover it from evidence before continuing: ${error.message}`); }}
    if(!journal||journal.schemaVersion!==1||typeof journal.active!=="object"||!Array.isArray(journal.history)||journal.terminalIndex!=null&&(typeof journal.terminalIndex!=="object"||Array.isArray(journal.terminalIndex)))throw new Error("stage journal has an unsupported shape; refusing to erase handoff history");
    if (Array.isArray(journal.jobInputRevisions)) journal.jobInputRevisions = journal.jobInputRevisions.map(row => Object.hasOwn(row, "fingerprints") ? revisions.get(JSON.stringify(row)) || persistRevisionDetails(root, row) : row);
    applyCompletionReceipts(journal, receipts);
    // Keep the small global journal history for diagnostics. Complete per-episode run timings
    // live in stage_timing/<episode>.jsonl and are not evicted by unrelated heartbeats or runs.
    backfillTerminalIndex(journal);
    journal=fn(journal) || journal;
    journal.updatedAt=now(); journal.episode=journal.episode === snapshot.episode ? episode : journalEpisodeAuthority(root, journal.episode || "");
    journal.history=(journal.history || []).slice(-499);
    const tmp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp,`${JSON.stringify(redactPersistedSecrets(journal),null,2)}\n`); replaceWithRetry(tmp,file);
    result = journal;
  } finally {
    try { fs.closeSync(fd); } catch {}
    try { fs.rmSync(lock,{force:true}); } finally { heldJournalLocks.delete(lockKey); }
    recordLockHold(root, Date.now() - acquiredAt, "mutate");
  }
  if (result) {
    try { renderStatus(root,result); }
    catch (error) { console.warn(`stage journal status projection deferred: ${redact(error.message)}`); }
  }
  if (result) {
    for (const receipt of loadCompletionReceipts(root)) {
      if (result.history?.some(row => row.runId === receipt.runId && row.event === receipt.event)) {
        try { fs.rmSync(path.join(receiptDir(root), `${receipt.runId}.json`), {force: true}); } catch {}
      }
    }
  }
  return result;
}

/**
 * Record one bounded stale-stage reconciliation without rebinding a producer completion.
 * `beforeHashes` and `afterHashes` are supplied by the supervisor from the stage's declared
 * evidence.  The event deliberately uses AUTO_RECONCILE_STAGE; consumers can inspect
 * `reconciledStage` while the canonical resolver continues to use only producer journal names.
 */
export function recordAutoReconciled(root=process.cwd(), {
  episode="",
  reconciledStage,
  cause,
  costClass,
  reason="",
  beforeHashes={},
  afterHashes={},
  steps=[],
  runId=null,
  supervisorRunId=null,
  details={}
}={}) {
  if (!reconciledStage || !cause) throw new Error("auto-reconciled event requires stage and cause");
  return mutate(root, journal => {
    const event = {
      event: "auto-reconciled",
      stage: AUTO_RECONCILE_STAGE,
      reconciledStage: String(reconciledStage),
      cause: String(cause),
      costClass: String(costClass || "unknown"),
      reason: String(reason || ""),
      episode: journalEpisodeAuthority(root, episode) || String(episode || "").toUpperCase() || null,
      runId: runId || null,
      supervisorRunId: supervisorRunId || null,
      beforeHashes: {...beforeHashes},
      afterHashes: {...afterHashes},
      steps: Array.isArray(steps) ? steps.map(step => ({...step})) : [],
      details: details && typeof details === "object" ? {...details} : {},
      updatedAt: now(),
    };
    journal.history.push(event);
    return journal;
  });
}

export function recordJobInputRevision(root=process.cwd(), {episode, jobId, revision, from, to, reason, at = now(), invalidatedStages = [], fingerprints = {}} = {}) {
  if (!jobId || !Number.isSafeInteger(revision) || revision < 1 || !reason || !Number.isFinite(Date.parse(at))) throw new Error("job input revision journal event is malformed");
  const normalizedEpisode = String(episode).toUpperCase();
  const event = {event: "input-revision", stage: "__JOB_REVISION__", episode: normalizedEpisode, jobId, revision, from, to, reason, at, invalidatedStages: [...invalidatedStages], fingerprints, updatedAt: at};
  const compact = persistRevisionDetails(root, event);
  const result = mutate(root, journal => {
    journal.jobInputRevisions ||= [];
    const existing = journal.jobInputRevisions.find(row => row.jobId === jobId && row.episode === normalizedEpisode && row.revision === revision);
    if (existing) return journal;
    journal.jobInputRevisions.push(compact);
    journal.jobInputRevisions = journal.jobInputRevisions.slice(-100);
    for (const stage of invalidatedStages) {
      const identity = stage.stageRunnerName || stage.name || stage.id;
      const superseded = {event: "superseded", stage: identity, episode: String(episode).toUpperCase(), jobId, revision, updatedAt: at, reason: "job-input-revision-changed-stage-fingerprint", fromFingerprint: stage.fromFingerprint, toFingerprint: stage.toFingerprint, changedPaths: stage.changedPaths || []};
      journal.history.push(superseded);
      indexTerminal(journal, superseded);
    }
    return journal;
  });
  return result;
}

export function recordHistorySourcingInvalidation(root=process.cwd(), {episode, jobId, receiptPath, receiptSha256, recordedAt, invalidatedStages=[]}={}) {
  const normalizedEpisode=String(episode||"").toUpperCase(), expectedStages=["S12","S13","S14","S15"], receiptPathValue=typeof receiptPath==="string"?receiptPath.replaceAll("\\","/"):"";
  if(!/^EP\d{3,4}$/.test(normalizedEpisode)||typeof jobId!=="string"||!jobId.trim()||!Array.isArray(invalidatedStages)||JSON.stringify(invalidatedStages)!==JSON.stringify(expectedStages)||!/^([a-f0-9]{64})$/i.test(String(receiptSha256||""))||!receiptPathValue||path.isAbsolute(receiptPathValue)||receiptPathValue.split("/").some(part=>!part||part==="."||part==="..")||!Number.isFinite(Date.parse(recordedAt||"")))
    throw new Error("history sourcing invalidation journal event is malformed");
  const mapFile=path.join(root,"production","EXECUTION_MAP.json");
  let map;
  try { map=JSON.parse(fs.readFileSync(mapFile,"utf8")); } catch { throw new Error("execution map is unreadable during history sourcing invalidation"); }
  const stages=expectedStages.map(id=>{
    const row=(map.stages||[]).find(item=>item.id===id),stage=row?.stageRunnerName;
    if(typeof stage!=="string"||!stage.trim()||!Array.isArray(row?.evidence)||!row.evidence.length)throw new Error(`execution map is missing ${id} journal identity or evidence`);
    return {id,stage};
  });
  return mutate(root,journal=>{
    journal.historySourcingInvalidations ||= [];
    if(!Array.isArray(journal.historySourcingInvalidations))throw new Error("stage journal historySourcingInvalidations is malformed");
    const existing=journal.historySourcingInvalidations.find(row=>row.episode===normalizedEpisode&&row.receiptSha256===receiptSha256);
    if(existing){
      if(existing.receiptPath!==receiptPathValue||existing.jobId!==jobId||JSON.stringify(existing.invalidatedStages)!==JSON.stringify(expectedStages)||existing.recordedAt!==recordedAt)
        throw new Error("history sourcing invalidation receipt identity conflicts with its journal record");
      return journal;
    }
    const operation={episode:normalizedEpisode,jobId,receiptPath:receiptPathValue,receiptSha256,recordedAt,invalidatedStages:[...expectedStages]};
    journal.historySourcingInvalidations.push(operation);
    for(const {id,stage} of stages){
      const event={event:"invalidated",stage,stageId:id,episode:normalizedEpisode,jobId,reason:"history-sourcing-invalidation",receiptPath:receiptPathValue,receiptSha256,invalidatedStages:[...expectedStages],updatedAt:recordedAt};
      journal.history.push(event);
      indexTerminal(journal,event);
    }
    return journal;
  });
}

export function beginStage(stage,{root=process.cwd(),episode="",next="",command=process.argv.slice(1),details={},terminalLockTimeoutMs=TERMINAL_LOCK_TIMEOUT_MS}={}) {
  if (!stage || String(stage).trim().length < 2) throw new Error("stage name required");
  const runId=crypto.randomUUID();
  const timingStage=String(details?.timingStageId || stage), timingTool=String(details?.timingTool || stage), closedTimingRuns=[];
  const clearEpisode=String(stage)==="episode-clear"&&/^EP\d{3}$/.test(String(episode||""))?String(episode).toUpperCase():null;
  const base={runId,stage:String(stage),status:"started",agent:actor(),episode:clearEpisode||episodeFrom(root,episode),pid:process.pid,parentRunId:process.env.PARENT_STAGE_RUN_ID || null,startedAt:now(),updatedAt:now(),next:String(next || ""),command:(command || []).map(redact),details};
  mutate(root,journal=>{
    journal.active ||= {};
    for (const [activeRunId, active] of Object.entries(journal.active)) {
      const pidDead = !isAlive(active.pid);
      // A dead owner is not concurrent work, regardless of its stage name. Ctrl-C, host shutdown,
      // or a killed process can leave several nested stage records behind; waiting for each exact
      // stage to be rerun strands the singleton guard. Any normal stage boundary may safely retire
      // those dead records, while live distinct stages remain untouched.
      if (active.stage !== base.stage && !pidDead) continue;
      // PARKED entries were deliberately left waiting on a human (H1 semantic-review yield) --
      // superseding one with a fresh rerun is the intended recovery path, not a stale/dead-run
      // recovery. Clear it plainly rather than fabricating an "interrupted" event that never happened.
      if (active.status === "parked") {
        const superseded={...active,event:"superseded",supersededAt:now(),updatedAt:now()};
        journal.history.push(superseded); indexTerminal(journal,superseded);
        closedTimingRuns.push({active,endedAt:superseded.updatedAt,status:"superseded",cause:"stage-superseded"});
        delete journal.active[activeRunId];
        continue;
      }
      const age = Date.now() - Date.parse(active.updatedAt || active.startedAt || 0);
      if (age <= STALE_MS && !pidDead) throw new Error(`stage ${base.stage} already has a fresh active run ${activeRunId}; wait for it or inspect build/STAGE_STATUS.md instead of duplicating it`);
      const interrupted = {...active,status:"interrupted",failedAt:now(),updatedAt:now(),error:pidDead ? `recorded pid ${active.pid} is no longer running (forcibly interrupted before cleanup) -- recovered immediately without waiting out the heartbeat timeout` : "stale heartbeat recovered by an idempotent rerun"};
      journal.history.push({...interrupted,event:"interrupted"});
      indexTerminal(journal,{...interrupted,event:"interrupted"});
      closedTimingRuns.push({active,endedAt:interrupted.updatedAt,status:"interrupted",cause:"stale-stage-recovered"});
      journal.lastFailure = interrupted;
      delete journal.active[activeRunId];
    }
    journal.active[runId]=base;
    journal.history.push({...base,event:"started"});
    return journal;
  });
  for (const closed of closedTimingRuns) recordTimingSignal(()=>recordStageRunTerminal(root,{episode:closed.active.episode,stage:closed.active.details?.timingStageId || closed.active.stage,tool:closed.active.details?.timingTool || closed.active.stage,runId:closed.active.runId,startedAt:closed.active.startedAt,endedAt:closed.endedAt,status:closed.status,cause:closed.cause}));
  recordTimingSignal(()=>recordStageRunStart(root,{episode:base.episode,stage:timingStage,tool:timingTool,runId,startedAt:base.startedAt}));
  let finished=false;
  const update=(status,payload={}, {recordHistory=true,lockTimeoutMs=["completed","failed","interrupted","parked","superseded"].includes(status) ? terminalLockTimeoutMs : 60000}={})=>{
    let timingTerminal=null;
    let journal;
    try {
      journal=mutate(root,journal=>{
      const current=journal.active?.[runId] || base;
      const event={...current,...payload,status,updatedAt:now()};
      if (recordHistory) {
        const historyEvent={...event,event:status};
        journal.history.push(historyEvent);
        indexTerminal(journal,historyEvent);
      }
      if (status === "completed") { event.completedAt=event.updatedAt; journal.lastCompleted=event; delete journal.active[runId]; }
      else if (status === "failed" || status === "interrupted") { event.failedAt=event.updatedAt; journal.lastFailure=event; delete journal.active[runId]; }
      else if (status === "superseded") delete journal.active[runId];
      else journal.active[runId]=event;
      if (recordHistory && ["completed","failed","interrupted","parked","superseded"].includes(status)) timingTerminal={episode:event.episode,stage:event.details?.timingStageId || event.stage,tool:event.details?.timingTool || event.stage,runId:event.runId,startedAt:event.startedAt,endedAt:event.updatedAt,status,cause:payload.cause || (status === "failed" ? "stage-failed" : status === "interrupted" ? "stage-interrupted" : status === "parked" ? "human-review-required" : "stage-superseded")};
      return journal;
      },{lockTimeoutMs});
    } catch (error) {
      // W541-declared: DECISIONS row Hardwired behaviour. On terminal lock timeout the outcome is written as an idempotent
      // completion receipt that readStageJournal resolves immediately and the next writer folds in (tested in
      // stage_journal_lock.test.mjs); dropping it would lose a finished stage. Any other error still throws.
      const terminal = recordHistory && ["completed","failed","interrupted","parked","superseded"].includes(status);
      if (!terminal || !/lock timeout/.test(String(error?.message || error))) throw error;
      const event={...base,...payload,status,updatedAt:now()};
      if (status === "completed") event.completedAt=event.updatedAt;
      else if (["failed","interrupted"].includes(status)) event.failedAt=event.updatedAt;
      const receipt={schemaVersion:1,...event,event:status};
      writeCompletionReceipt(root, receipt);
      journal=readStageJournal(root);
      timingTerminal={episode:event.episode,stage:event.details?.timingStageId || event.stage,tool:event.details?.timingTool || event.stage,runId:event.runId,startedAt:event.startedAt,endedAt:event.updatedAt,status,cause:payload.cause || (status === "failed" ? "stage-failed" : status === "interrupted" ? "stage-interrupted" : status === "parked" ? "human-review-required" : "stage-superseded")};
      console.warn(`STAGE_JOURNAL_TERMINAL_RECEIPT lock contention persisted ${status} receipt for ${runId}`);
    }
    if (timingTerminal) recordTimingSignal(()=>recordStageRunTerminal(root,timingTerminal));
    return journal;
  };
  return {
    runId,
    heartbeat(note="") {
      if (finished) return;
      // One short, non-starving lock attempt keeps the wrapper responsive; a failed update is typed liveness failure.
      let journal;
      try { journal=update("running",note ? {note:String(note)} : {},{recordHistory:false,lockTimeoutMs:250}); }
      catch (error) { // W541-declared: DECISIONS row Hardwired behaviour. A heartbeat is liveness only; on a held lock it is
        // skipped (the next one catches up). Throwing here killed Video 1 S13 (2026-09-29). Other errors still throw.
        if (/lock timeout/.test(String(error?.message)) || ["EPERM","EACCES","EBUSY"].includes(error?.code)) return;
        throw error;
      }
      const current=journal.active?.[runId];
      if (current) recordTimingSignal(()=>recordActiveStageBudgetExceeded(root,{episode:current.episode,stage:current.details?.timingStageId || current.stage,tool:current.details?.timingTool || current.stage,runId,startedAt:current.startedAt,at:current.updatedAt}));
    },
    complete({evidence=[],next:nextOverride="",summary="",details:more={}}={}) {
      if (finished) return; finished=true;
      const proof=(evidence || []).map(value=>{const absolute=path.resolve(root,value);return {path:path.relative(root,absolute),exists:fs.existsSync(absolute),sha256:hashPath(absolute)};});
      const completionDetails={...details,...more};
      if (["S12","history-candidates"].includes(String(stage))) {
        const candidatesFile=path.join(root,"assets","history","_review","candidates.json");
        if (fs.existsSync(candidatesFile)) {
          const sheet=readJsonFile(candidatesFile);
          const poolBinding=candidateBatchPoolBinding(sheet);
          if (poolBinding) {
            if (sheet.batchHash!==computeBatchHash(sheet)) throw new Error("pool-first S12 journal binding refused a stale candidate batch");
            const identityFile=path.join(root,"assets","history","_review","candidate_identity.json");
            if (!fs.existsSync(identityFile) || JSON.stringify(JSON.parse(fs.readFileSync(identityFile,"utf8")))!==JSON.stringify(candidateBatchSemanticBinding(sheet)))
              throw new Error("pool-first S12 journal binding requires the current candidate semantic identity sidecar");
            completionDetails.poolFlowIdentity=poolBinding;
          }
        }
      }
      update("completed",{summary:String(summary || ""),next:String(nextOverride || next || ""),evidence:proof,details:completionDetails});
    },
    fail(error,{next:nextOverride="",details:more={}}={}) { if (finished) return; finished=true; update("failed",{error:redact(error?.message || error),next:String(nextOverride || next || ""),details:{...details,...more}}); },
    interrupt(reason="process interrupted") { if (finished) return; finished=true; update("interrupted",{error:redact(reason)}); },
    // PARKED (2026-07-27, H1/GATE_HARDENING_AUDIT.md): a deliberate review-yield -- distinct from
    // complete (nothing to review yet) and fail (this is not a defect). No more heartbeats are
    // coming on purpose; renderStatus()/beginStage()'s duplicate-guard both special-case this status
    // so it reads as PARKED, not STALE/INTERRUPTED, and a rerun supersedes it cleanly.
    park(reason="awaiting human review",{next:nextOverride=""}={}) { if (finished) return; finished=true; update("parked",{note:redact(reason),next:String(nextOverride || next || "")}); }
  };
}

// Shared exit-code contract (2026-07-27, H1): a stage that yields for mandatory human review
// (not a defect, not completion) exits with this code so stage_runner.mjs can call tracker.park()
// instead of tracker.fail() -- one source of truth so the two sides can never drift apart.
export const REVIEW_YIELD_EXIT_CODE = 42;

// Same reason (2026-08-06): reset_episode.mjs WRITES this stage name into the journal it rewrites,
// and stage_runner.mjs READS it to recognise that the journal was deliberately wiped by an accepted
// final reset (so it must not re-add a completion entry for a run that no longer exists). The
// literal lived independently in both files -- rename it in one and the other silently stops
// recognising the terminal state, leaving a phantom entry in a freshly reset journal.
export const TERMINAL_RESET_STAGE = "accepted-final-reset";

export function readStageJournal(root=process.cwd()) {
  const file=path.join(root,"build","stage_journal.json");
  const journal = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,"utf8")) : initial(root);
  if (Array.isArray(journal.jobInputRevisions)) journal.jobInputRevisions = readRevisionSidecars(root, journal.jobInputRevisions);
  applyCompletionReceipts(journal, loadCompletionReceipts(root));
  return journal;
}

// stageTrustworthy (2026-08-02): renderStatus()'s STALE/INTERRUPTED label was, until now, only
// ever displayed (STAGE_STATUS.md) or consulted by beginStage()'s own duplicate-run guard --
// no verify_*/audit_* consumer of a stage's OUTPUT artifact ever asked the journal whether the
// run that produced it actually finished cleanly. In practice pipeline.contract.mjs's own
// hash/mtime/episode checks on each artifact independently caught every real incident so far,
// but that is two unrelated mechanisms happening to both hold, not one connected system -- a
// crash that leaves a byte-valid-but-wrong artifact (e.g. a producer killed mid-write that still
// flushes a complete, parseable, current-episode JSON file just before dying) would satisfy every
// existing check while its OWN journal record still reads STALE/INTERRUPTED. This closes that gap
// by giving downstream checks a direct, named signal instead of relying on it as a side effect.
export function stageTrustworthy(stage,{root=process.cwd(),episode=episodeFrom(root)}={}) {
  episode=episode ? String(episode).toUpperCase() : null;
  const journal=readStageJournal(root);
  for (const active of Object.values(journal.active || {})) {
    if (active.stage !== stage || active.status === "parked" || episode && active.episode !== episode) continue;
    const age=Date.now()-Date.parse(active.updatedAt || active.startedAt || 0);
    if (age > STALE_MS || !isAlive(active.pid)) return {ok:false,reason:`stage "${stage}" has a STALE/INTERRUPTED active run ${active.runId} in build/stage_journal.json -- its output cannot be trusted until the idempotent stage is rerun (see build/STAGE_STATUS.md)`};
    // A FRESH, still-running run used to fall straight through to the history check below, where
    // its own "started"/"running" event is not "failed"/"interrupted" -- so an unfinished stage was
    // reported TRUSTWORTHY and a consumer could bind to a half-written artifact (2026-08-06). In
    // progress is not the same as finished cleanly. The one exception is this very process asking
    // about its own stage (STAGE_RUN_ID), which is a self-check, not a concurrent producer.
    if (active.runId !== String(process.env.STAGE_RUN_ID || "")) return {ok:false,reason:`stage "${stage}" has run ${active.runId} still IN PROGRESS (heartbeat ${active.updatedAt}) -- wait for it to complete; its output is not final yet`};
  }
  const indexed=[];
  for(const [episodeKey,bucket] of Object.entries(journal.terminalIndex || {})) {
    if(!bucket||typeof bucket!=="object"||Array.isArray(bucket)) throw new Error(`stage journal terminalIndex.${episodeKey} is malformed`);
    if((!episode || episodeKey===episode) && Object.prototype.hasOwnProperty.call(bucket,stage)) indexed.push(indexedTerminalEvent(journal,episodeKey,stage));
  }
  const events=[...(journal.history || []).filter(e=>e.stage===stage&&(!episode||e.episode===episode)),...indexed].sort((a,b)=>String(a.updatedAt).localeCompare(String(b.updatedAt)));
  const last=events[events.length-1];
  if (last && (last.event==="failed" || last.event==="interrupted")) return {ok:false,reason:`most recent recorded run of stage "${stage}" ended ${last.event} at ${last.updatedAt} (run ${last.runId}) with no newer completed run -- rerun the idempotent stage before trusting its output`};
  if (last?.event==="invalidated") return {ok:false,reason:`most recent completion of stage "${stage}" was invalidated by sourcing receipt ${last.receiptSha256} -- rerun the stage before trusting its output`};
  return {ok:true,reason:null};
}
