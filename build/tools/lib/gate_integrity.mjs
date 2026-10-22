// GATE-CODE INTEGRITY PINNING (2026-07-14, Codex-incident remediation; rescoped 2026-07-17
// per user direction to remove approval fatigue while keeping the actual backstop intact).
//
// THE INCIDENT: during the EP021 run an agent, blocked by gates, edited the gates themselves
// (12 modifications in 24h: --strict removed, loop-visibility neutered, provenance episode-
// scoped, overlap tolerance widened) and every downstream check "passed" because each gate
// verifies a proxy, not the gate CODE. Lesson (Goodhart): agent-editable gates are not gates.
//
// 2026-07-18 USER-APPROVED HARDENING: all judges, validators, policies, orchestrators, package
// triggers, doctrine, security tests, final acceptance, reset authorization, and state/stage
// mechanisms are HARDCODED. AUTO is intentionally narrow: producers, retrievers, render workers,
// adapters, and operational plumbing remain tracked and require explicit adoption after changes.
// A producer may change how work is made; it may not change what counts as a pass.
//
// THE MECHANISM (unchanged for HARDCODED): `npm run mode` (production_mode.mjs) computes sha256
// of every gate-class file and pins them in build/gate_manifest.json. Every gate entrypoint calls
// verifyGateIntegrity() on startup. HARDCODED-tier drift = hard exit(1) naming the drifted
// file(s); normal remediation is either the USER (human) re-approving via:
//     npm run mode -- --reapprove-gates --reason "<substantive reason citing the gate change>"
// or the explicit user-delegated development-build state in build/runtime/build_delegation.json.
// The delegated path records agent/delegation provenance, requires the explicit
// protected-gate-repin capability plus content-addressed validation evidence, and is revoked
// automatically at the defined build completion. It does not make the agent a user.
// AUTO-tier drift blocks like HARDCODED drift; only explicit adoption or reapproval updates identity.
// Git is the second layer for HARDCODED changes: every such edit must be a commit citing the
// motivating defect.
//
// MODE-FIRST: before a production mode is declared, every gated production tool refuses to run.
// production_mode.mjs is the sole baseline bootstrap. The manifest persists across episodes;
// ordinary mode declaration validates it and cannot silently mint a new trust baseline.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {createRequire} from "node:module";
import {requireStageContext} from "./stage_context.mjs";
import {logInvocation} from "./invocation_log.mjs";
import {appendDelegatedApproval,GATE_REPIN_CAPABILITY,PRODUCTION_RECOVERY_CAPABILITY,requireActiveBuildDelegation,validateDelegatedValidationEvidence} from "./build_delegation.mjs";
import {computeEngineTreeHash,isChannelProject} from "./engine_tree.mjs";
import {renameWithRetry} from "./files.mjs";
import {storeGateEvidence,verifyManifestGateEvidence} from "./gate_evidence.mjs";
import {delegatedRepinRefused} from "./adoption_drift.mjs";
import {withIntegrityReads} from "./test_input_trace.mjs";

// The tier lists live in ./gate_file_tiers.mjs (W574). They load on first use, not at import: about
// nine in ten tests import a gated tool without ever reading a tier, and an eager import put every
// new-file registration into those tests' input closure, so each order reran about half the suite.
// The exported arrays keep their identity and array behaviour; only the load is deferred.
const requireTiers=createRequire(import.meta.url);
let tierModule=null;
const tiers=()=>(tierModule??=requireTiers("./gate_file_tiers.mjs"));
function lazyGateList(load){
  const target=[];let filled=false;
  const fill=()=>{if(!filled){filled=true;target.push(...load());}};
  const traps=["get","set","has","ownKeys","getOwnPropertyDescriptor","defineProperty","deleteProperty"];
  return new Proxy(target,Object.fromEntries(traps.map(trap=>[trap,(...args)=>{fill();return Reflect[trap](...args);}])));
}
export const GATE_FILES_HARDCODED = lazyGateList(()=>tiers().GATE_FILES_HARDCODED);
export const GATE_FILES_AUTO = lazyGateList(()=>tiers().GATE_FILES_AUTO);

// Kept for any caller that wants "every gate-tracked file" (e.g. sync_suite parity checks).
export const GATE_FILES = lazyGateList(()=>[...GATE_FILES_HARDCODED, ...GATE_FILES_AUTO]);

function applicableGateFiles(files, root = process.cwd()) {
  return isChannelProject(root) ? files.filter(relative => !relative.startsWith("plan/")) : files;
}

export function gateFilesForRoot(root = process.cwd()) {
  return applicableGateFiles(GATE_FILES, root);
}

function hardcodedGateFilesForRoot(root = process.cwd()) {
  return applicableGateFiles(GATE_FILES_HARDCODED, root);
}

function manifestGateFilesForRoot(files, root = process.cwd()) {
  return Object.keys(files || {}).filter(relative => !isChannelProject(root) || !relative.startsWith("plan/"));
}

// Read-only comparison tools are registered for audit and rule coverage, but do not participate
// in production gate hashes or stage-input fingerprints. Adding an offline reporter there would
// invalidate legacy episode fingerprints even though it cannot affect production work.
export const GATE_FILES_OBSERVATIONAL = Object.freeze([
  "build/tools/pool_shadow_compare.mjs",
  "build/tools/board/board_state.mjs",
  "build/tools/board/board_server.mjs",
  "build/tools/test_board.mjs",
]);

export function assertObservationalToolRegistered(relative) {
  if (!GATE_FILES_OBSERVATIONAL.includes(String(relative || ""))) {
    throw new Error(`observational tool is not registered: ${relative}`);
  }
  if (GATE_FILES.includes(relative)) {
    throw new Error(`observational tool must stay outside production fingerprints: ${relative}`);
  }
  return true;
}

const MANIFEST = () => path.join(process.cwd(), "build", "gate_manifest.json");
const MODE_FILE = () => path.join(process.cwd(), "build", "production_mode.json");

function canonicalGateBytes(bytes, relative) {
  if (/\.(?:sh|bash|ps1|cmd|bat|mjs|cjs|js|ts|tsx|jsx|py)$/i.test(String(relative || ""))) return bytes;
  try {
    // Git may check the same committed text file out with LF or CRLF in separate worktrees.
    // Gate identity follows Git's text-content semantics while preserving byte-exact hashing
    // for any binary or invalid-UTF-8 file that enters the list.
    const text = new TextDecoder("utf-8", {fatal: true}).decode(bytes);
    return Buffer.from(text.replaceAll("\r\n", "\n"), "utf8");
  } catch {
    return bytes;
  }
}

// Integrity hashing is verification, not consumption: P-stage code identity skips these reads (W655).
function hashFiles(list, root = process.cwd()) {
  return withIntegrityReads(() => {
    const files = {};
    for (const rel of list) {
      const p = path.join(root, rel);
      files[rel] = fs.existsSync(p)
        ? crypto.createHash("sha256").update(canonicalGateBytes(fs.readFileSync(p), rel)).digest("hex")
        : null; // absent files pin as null — appearing later is drift, disappearing is drift
    }
    return files;
  });
}

export function hashGateFiles(root = process.cwd()) {
  return hashFiles(gateFilesForRoot(root), root);
}

// Read-only counterpart to verifyGateIntegrity(). Recovery diagnostics report the real baseline
// state without minting an approval or changing gate identity.
export function inspectGateIntegrity(root = process.cwd()) {
  const manifestFile = path.join(root, "build", "gate_manifest.json");
  const modeFile = path.join(root, "build", "production_mode.json");
  const result = { ok: false, modeDeclared: fs.existsSync(modeFile), manifestPresent: fs.existsSync(manifestFile), manifest: null, driftedHardcoded: [], driftedAuto: [], reason: null };
  if (!result.modeDeclared) { result.reason = "production mode is not declared"; return result; }
  if (!result.manifestPresent) { result.reason = "gate manifest is missing"; return result; }
  try {
    result.manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    verifyManifestGateEvidence(root, result.manifest);
  }
  catch (error) { result.reason = `gate manifest unreadable: ${error.message}`; return result; }
  const live = hashGateFiles(root), hardcoded = new Set(hardcodedGateFilesForRoot(root));
  for (const relative of new Set([...manifestGateFilesForRoot(result.manifest.files, root), ...Object.keys(live)])) {
    if ((result.manifest.files || {})[relative] === live[relative]) continue;
    (hardcoded.has(relative) ? result.driftedHardcoded : result.driftedAuto).push(relative);
  }
  result.ok = result.driftedHardcoded.length === 0 && result.driftedAuto.length === 0;
  result.reason = result.ok ? "gate baseline matches current control plane" : "gate baseline drift requires explicit release adoption or reapproval";
  return result;
}

// Write-to-temp-then-rename so a crash/kill mid-write cannot leave build/gate_manifest.json
// truncated (rename is atomic on both POSIX and NTFS; a partial temp file is simply orphaned).
function writeManifestAtomic(doc) {
  const dest = MANIFEST();
  const tmp = `${dest}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(doc, null, 2) + "\n");
  renameWithRetry(tmp, dest, {removeSourceOnFailure: true});
}

// The pipeline runs multiple gated tools concurrently (parallel render/producer workers). A plain
// read-then-write of build/gate_manifest.json here let two concurrent AUTO-tier repins both read
// the same manifest and the later rename silently drop the earlier auto-approval entry, permanently
// losing that attestation from the ledger (matches the exact race already fixed the same way in
// lib/llm_client.mjs's spend ledger). An mkdir-based exclusive lock serializes the read-merge-write.
function withManifestLock(fn) {
  const lockDir = `${MANIFEST()}.lock`;
  fs.mkdirSync(path.dirname(lockDir), { recursive: true });
  const deadline = Date.now() + 15000;
  const owner = {pid: process.pid, acquiredAt: new Date().toISOString(), lockId: crypto.randomUUID()};
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      try { fs.writeFileSync(path.join(lockDir, "owner.json"), `${JSON.stringify(owner)}\n`, {flag: "wx"}); }
      catch (error) { fs.rmSync(lockDir, {recursive: true, force: true}); throw error; }
      break;
    }
    catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() > deadline) throw new Error("gate_manifest.json.lock held past 15s -- possible stuck lock, refusing to proceed");
    }
  }
  try { return fn(); }
  finally {
    try {
      const ownerFile = path.join(lockDir, "owner.json"), current = JSON.parse(fs.readFileSync(ownerFile, "utf8"));
      if (current.pid === owner.pid && current.lockId === owner.lockId) { fs.unlinkSync(ownerFile); fs.rmdirSync(lockDir); }
    } catch { /* preserve a lock whose ownership cannot be proven */ }
  }
}

function gitWorktreeRoot(){
  let cursor=path.resolve(process.cwd());
  for(;;){
    if(fs.existsSync(path.join(cursor,".git")))return cursor;
    const parent=path.dirname(cursor);
    if(parent===cursor)throw new Error(`cannot locate a Git worktree above ${process.cwd()}`);
    cursor=parent;
  }
}
function gitOutput(args){
  // Git's dubious-ownership guard can otherwise reject a legitimate user reapproval when
  // the terminal host and the worktree owner use different Windows identities. Trust only
  // the exact enclosing worktree discovered locally; do not use a wildcard safe.directory.
  const worktree=gitWorktreeRoot();
  const result=spawnSync("git",["-c",`safe.directory=${worktree}`,...args],{cwd:process.cwd(),encoding:"utf8",windowsHide:true,shell:false});
  if(result.status!==0){
    const detail=[result.error?.message,result.stderr,result.stdout].filter(Boolean).join("\n").trim();
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
  return String(result.stdout||"").trim();
}
function assertCommittedFiles(files,label){
  const status=gitOutput(["status","--porcelain=v1","--untracked-files=all","--",...files]);
  if(status)throw new Error(`${label} requires committed, clean files; commit and review these changes first:\n${status}`);
  // One ls-files for the whole set: a git process per file cost ~456 spawns / 56 s per adoption (2026-10-11 profile).
  const tracked=new Set(gitOutput(["ls-files","-z","--full-name","--",...files]).split("\0").filter(Boolean));
  const prefix=gitOutput(["rev-parse","--show-prefix"]);
  const untracked=files.filter(relative=>!tracked.has(path.posix.normalize(`${prefix}${String(relative).replaceAll("\\","/")}`)));
  if(untracked.length)throw new Error(`git ls-files --error-unmatch failed: ${untracked.join(", ")} not tracked`);
  return gitOutput(["rev-parse","HEAD"]);
}
function requireInteractiveUser(action){
  const actor=String(process.env.PRODUCTION_AGENT||"").toLowerCase();
  if(actor!=="user"||process.stdin.isTTY!==true||process.stdout.isTTY!==true){
    throw new Error(`${action} is user-terminal-only and requires an interactive terminal with PRODUCTION_AGENT=user`);
  }
}

// stage_runner gives the child the user's real terminal only for an interactive user gate re-approval (resolveGateAuthority
// requires stdin and stdout TTYs); every other stage keeps piped, secret-redacted output.
export function interactiveUserApprovalStdio({stage,childArgv=[],agent="",stdinTTY=false,stdoutTTY=false}={}){
  return stage==="production-mode"&&String(agent||"").toLowerCase()==="user"&&childArgv.includes("--reapprove-gates")&&stdinTTY===true&&stdoutTTY===true;
}

export function resolveGateAuthority({root=process.cwd(),actor=process.env.PRODUCTION_AGENT||"",reapprove=false,interactive=(process.stdin.isTTY===true&&process.stdout.isTTY===true),episode=null}={}){
  actor=String(actor||"").toLowerCase();
  if(actor==="user"){
    if(!interactive) throw new Error("user gate re-approval requires an interactive terminal with PRODUCTION_AGENT=user");
    return {kind:"user",actor};
  }
  if(reapprove && actor==="agent"){
    const delegation=requireActiveBuildDelegation(root,actor,{capability:GATE_REPIN_CAPABILITY,episode});
    if(!episode && delegation.scope?.episode) throw new Error("delegated gate re-approval requires an explicit episode scope");
    return {kind:"delegated",actor,delegation};
  }
  throw new Error("gate re-approval requires PRODUCTION_AGENT=user or an active user-delegated build authority with PRODUCTION_AGENT=agent");
}

export function pinGateManifest({ reason, reapprove = false, validationEvidence = null, episode = null } = {}) {
  requireStageContext("pinGateManifest");
  const authority=resolveGateAuthority({reapprove,episode});
  const protectedFiles=hardcodedGateFilesForRoot();
  const commit=assertCommittedFiles(protectedFiles,reapprove?"gate reapproval":"initial gate baseline");
  const prior=fs.existsSync(MANIFEST())?JSON.parse(fs.readFileSync(MANIFEST(),"utf8")):null;
  if(prior)verifyManifestGateEvidence(process.cwd(),prior);
  const live=hashGateFiles(),affected=Object.keys(live).filter(file=>(prior?.files||{})[file]!==live[file]);
  const hardcodedSet=new Set(protectedFiles);
  const affectedProtected=affected.filter(file=>hardcodedSet.has(file));
  const affectedAuto=affected.filter(file=>!hardcodedSet.has(file));
  const autoCommit=authority.kind==="delegated"&&affectedAuto.length?assertCommittedFiles(affectedAuto,"delegated AUTO-tier repin"):null;
  if(authority.kind==="delegated" && delegatedRepinRefused({reapprove,priorCommit:prior?.commit,commit,affectedProtected,affectedAuto}))
    throw new Error("delegated gate approval requires a new committed protected baseline with actual drift");
  if(authority.kind==="delegated") {
    validateDelegatedValidationEvidence(validationEvidence,commit,{engineTreeHash:computeEngineTreeHash(process.cwd(),"HEAD").hash,protectedFiles:Object.fromEntries(affectedProtected.map(file=>[file,live[file]]))});
  }
  const validationEvidenceHash=authority.kind==="delegated"?storeGateEvidence(process.cwd(),validationEvidence):null;
  // A delegated approval names changed protected state; an AUTO-only drift (2026-10-21: a release changing only run_preflight.mjs)
  // is recorded in autoApprovals below. Building a delegated record for it made appendDelegatedApproval throw after the manifest
  // was already written, failing the channel adoption and leaving a half-written gate manifest.
  const delegatedRecord=authority.kind==="delegated"&&affectedProtected.length?{
    actor:"agent",
    authority:"delegated-by-user",
    delegationId:authority.delegation.delegationId,
    episode:episode || authority.delegation.scope?.episode || null,
    commit,
    reason:String(reason||"").trim(),
    timestamp:new Date().toISOString(),
    affectedProtectedState:affectedProtected.map(file=>({file,before:prior?.files?.[file]??null,after:live[file]})),
    validationEvidenceHash,
    grantedCapabilities:[...(authority.delegation.capabilities || [])],
    recoveryCapabilities:(authority.delegation.capabilities || []).filter(capability => capability === PRODUCTION_RECOVERY_CAPABILITY),
  }:null;
  const doc = {
    pinnedAt: new Date().toISOString(),
    pinnedBy: authority.kind==="delegated"?"agent":"user",
    authority: authority.kind==="delegated"?"delegated-by-user":"user",
    ...(authority.kind==="delegated"?{delegationId:authority.delegation.delegationId}:{}),
    reapproval: !!reapprove,
    reason: reason || null,
    commit,
    files: live,
    // Re-pinning a protected baseline must not erase earlier AUTO-tier attestations;
    // terminal recovery may rely on the exact newer AUTO commit and its timestamp,
    // and the audit trail must remain append-only across delegated/user approvals.
    autoApprovals: [
      ...(Array.isArray(prior?.autoApprovals) ? prior.autoApprovals : []),
      ...(autoCommit ? [{at:new Date().toISOString(),tool:"gate_integrity(delegated-repin)",agent:"agent",commit:autoCommit,files:affectedAuto.map(file=>({file,before:prior?.files?.[file]??null,after:live[file]}))}] : []),
    ],
    delegatedApprovals: [...(prior?.delegatedApprovals||[]),...(delegatedRecord?[delegatedRecord]:[])],
    ...(delegatedRecord ? {
      grantedCapabilities: delegatedRecord.grantedCapabilities,
      recoveryCapabilities: delegatedRecord.recoveryCapabilities,
    } : {}),
  };
  writeManifestAtomic(doc);
  if(delegatedRecord){
    appendDelegatedApproval(process.cwd(),{...delegatedRecord,validationEvidence});
    logInvocation({
      tool:"gate_integrity(delegated-repin)",
      args:["--reapprove-gates",...(reason?["--reason",reason]:[])],
      exitCode:0,
      outputSummary:`delegated gate baseline re-pinned for ${affected.length} protected file(s)`,
      metadata:delegatedRecord,
    });
  }
  return doc;
}

// Call at the top of every gate entrypoint. All tracked drift stops the stage until an explicit
// release adoption or user/delegated reapproval updates the manifest.
export function verifyGateIntegrity(toolName = "gate") {
  requireStageContext(toolName);
  // Mode declaration is stop zero. No gated production tool may run against an unpinned baseline.
  if (!fs.existsSync(MODE_FILE())) {
    console.error(`GATE INTEGRITY FAIL (${toolName}): production mode must be declared before any gated production command. Run npm run mode first.`);
    process.exit(1);
  }
  if (!fs.existsSync(MANIFEST())) {
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): production mode is declared but build/gate_manifest.json is missing.\n` +
      `  The gate-code baseline was never pinned (or was deleted — deletion is itself drift).\n` +
      `  REMEDIATION (USER, or active delegated build authority): npm run mode -- --reapprove-gates --episode EPxxx --validation-evidence <repo-local-json> --reason "<substantive>"\n`);
    process.exit(1);
  }
  let man;
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); verifyManifestGateEvidence(process.cwd(), man); }
  catch { console.error(`\n■ GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live = hashGateFiles();
  const hardcodedSet = new Set(hardcodedGateFilesForRoot());
  const driftedHardcoded = [], driftedAuto = [];
  for (const rel of new Set([...manifestGateFilesForRoot(man.files), ...Object.keys(live)])) {
    if ((man.files || {})[rel] === live[rel]) continue;
    (hardcodedSet.has(rel) ? driftedHardcoded : driftedAuto).push(rel);
  }
  if (driftedHardcoded.length || driftedAuto.length) {
    const drifted = [...driftedHardcoded, ...driftedAuto];
    console.error(
      `\n■ GATE INTEGRITY FAIL (${toolName}): tracked gate code has CHANGED since the adopted baseline (pinned ${man.pinnedAt} by ${man.pinnedBy}).\n` +
      drifted.map(f => `    ✘ ${f}`).join("\n") + `\n` +
      `  Gate changes require explicit release adoption or user/delegated reapproval.\n` +
      `  An agent must never impersonate the user or approve without that state.\n` +
      `  Review with: git diff -- ${drifted.join(" ")}\n`);
    process.exit(1);
  }
  return true;
}

export function verifyGateIntegrityForMode(toolName = "production_mode.mjs") {
  requireStageContext(toolName);
  if (!fs.existsSync(MANIFEST())) return false;
  let man;
  try { man = JSON.parse(fs.readFileSync(MANIFEST(), "utf8")); verifyManifestGateEvidence(process.cwd(), man); }
  catch { console.error(`GATE INTEGRITY FAIL (${toolName}): build/gate_manifest.json unreadable.`); process.exit(1); }
  const live=hashGateFiles(),hardcodedSet=new Set(hardcodedGateFilesForRoot()),driftedHardcoded=[],driftedAuto=[];
  for(const rel of new Set([...manifestGateFilesForRoot(man.files),...Object.keys(live)])){
    if((man.files||{})[rel]===live[rel])continue;
    (hardcodedSet.has(rel)?driftedHardcoded:driftedAuto).push(rel);
  }
  if(driftedHardcoded.length||driftedAuto.length){
    const drifted=[...driftedHardcoded,...driftedAuto];
    console.error(`GATE INTEGRITY FAIL (${toolName}): explicit release adoption or user/delegated reapproval is required before mode declaration:\n${drifted.map(file=>`  - ${file}`).join("\n")}`);
    process.exit(1);
  }
  return true;
}
