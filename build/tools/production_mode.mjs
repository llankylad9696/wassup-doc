#!/usr/bin/env node
// PRODUCTION MODE ARTIFACT TOOL.
// Normal Phase 3.4 production does not ask the operator to choose a mode every episode: the
// persistent supervisor establishes production/SUPERVISOR_POLICY.json.productionMode during
// startup. This CLI remains the explicit diagnostic/change-control path for inspecting, declaring,
// or substantively switching that durable artifact. It must never invent a mode implicitly.
//
// Compatibility modes remain supported because historical/current episode state can reference
// them. A mid-episode switch is allowed only through --switch with a substantive recorded reason.
//
// Usage:
//   node build/tools/production_mode.mjs <mode> --episode EPxxx
//   node build/tools/production_mode.mjs <mode> --episode EPxxx --switch --reason "<substantive>"
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { autoLogInvocation } from "./lib/invocation_log.mjs";
import {flagValue,renameWithRetry,writeJson} from "./lib/files.mjs";
import { GATE_FILES_HARDCODED, hashGateFiles, pinGateManifest, resolveGateAuthority, verifyGateIntegrityForMode } from "./lib/gate_integrity.mjs";
import {computeEngineTreeHash, isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {adoptionDriftFiles} from "./lib/adoption_drift.mjs";
import {readReleaseEvidence, validateProtectedValidationEvidence, verifyAnnotatedReleaseEvidence, verifyProtectedCriticalSuite} from "./protected_validation_evidence.mjs";
import {acceptedQualificationIdentity,acceptedQualificationIdentityDigest,canonicalQualificationBytes,commitQualificationAcceptance,exactDigest,qualificationBinding as bindQualification,readQualificationLineage,resolveQualificationTarget} from "./lib/provider_qualification_release.mjs";
import {recordAdoptionReplayReuse} from "./lib/provider_qualification_release.mjs";

const ROOT = process.cwd();
const finishInvocation=autoLogInvocation("production_mode.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const get = (f, d) => flagValue(argv,f,d);
const MODES = ["claude-only", "codex-only", "claude+codex"];
const mode = argv.find(a => MODES.includes(a));
const episode = (get("--episode", "") || "").toUpperCase();
const P = path.join(ROOT, "build", "production_mode.json");
const CHANNEL_PROFILE = path.join(ROOT, "production", "CHANNEL_PROFILE.md");
const PROFILE = path.join(ROOT, "build", "intelligence", "channel_profile.json");

function resolvedChannel() {
  if (!fs.existsSync(CHANNEL_PROFILE)) throw new Error(`resolved channel config is missing: ${path.relative(ROOT, CHANNEL_PROFILE)}`);
  const text = fs.readFileSync(CHANNEL_PROFILE, "utf8");
  const match = text.match(/^[-*]\s*Name:\s*(.+?)\s*$/m);
  if (!match) throw new Error(`${path.relative(ROOT, CHANNEL_PROFILE)} has no channel Name`);
  return match[1].trim();
}

function resolvedProfile() {
  if (!fs.existsSync(PROFILE)) throw new Error(`resolved profile config is missing: ${path.relative(ROOT, PROFILE)}`);
  let profile;
  try { profile = JSON.parse(fs.readFileSync(PROFILE, "utf8")); }
  catch (error) { throw new Error(`${path.relative(ROOT, PROFILE)} is unreadable: ${error.message}`); }
  const entries = Object.entries(profile.profile_mix ?? {})
    .filter(([, weight]) => Number.isFinite(weight) && weight > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (!entries.length) throw new Error(`${path.relative(ROOT, PROFILE)} profile_mix has no positive profile`);
  return entries[0][0];
}

if (argv.includes("--adopt-release")) {
  let qualificationLockPath=null,qualificationLockFd=null;
  let substepStarted = performance.now();
  const shipSubstep = step => { const endedAt = new Date().toISOString(), actualMs = Math.round(performance.now() - substepStarted); substepStarted = performance.now(); console.error(`SHIP_SUBSTEP ${JSON.stringify({tool: "adopt-release", step, endedAt, actualMs})}`); };
  try {
    if (argv.includes("--reapprove-gates")) throw new Error("use either --adopt-release or --reapprove-gates, not both");
    if (!/^EP\d{3}$/.test(episode)) throw new Error(`--adopt-release requires an explicit --episode EPxxx scope (got "${episode}")`);
    const agent = String(process.env.PRODUCTION_AGENT || "").toLowerCase();
    if (agent !== "agent") throw new Error("--adopt-release is delegated-only and requires PRODUCTION_AGENT=agent");
    const gateAuthority = resolveGateAuthority({root: ROOT, actor: agent, reapprove: true, interactive: false, episode});
    shipSubstep("authority");
    const engineTreeHash = computeEngineTreeHash(ROOT, "HEAD").hash;
    const installedProjection=fs.readFileSync(path.join(ROOT,"build/audit/provider_qualification_release.json"));
    const evidence = readReleaseEvidence(ROOT, engineTreeHash, exactDigest(installedProjection));
    const releaseProvenance=verifyAnnotatedReleaseEvidence(ROOT, evidence, {targetRef: "HEAD", requireAncestor: true});
    shipSubstep("release-provenance");
    const criticalSuite = verifyProtectedCriticalSuite(ROOT, evidence);
    shipSubstep("protected-critical-suite");
    const gateHashes = hashGateFiles(ROOT);
    const protectedFiles = Object.fromEntries(GATE_FILES_HARDCODED.filter(relative => isEngineOwnedPath(relative, ROOT)).map(relative => [relative, gateHashes[relative]]));
    validateProtectedValidationEvidence(evidence, {root: ROOT, engineTreeHash, protectedFiles, requireReleaseRecord: true});
    shipSubstep("protected-hashes");
    const adoptionPath=path.join(ROOT,"build/runtime/engine_release_adoption.json");
    qualificationLockPath=`${adoptionPath}.qualification.lock`;
    qualificationLockFd=fs.openSync(qualificationLockPath,"wx");
    const candidateBytes=Buffer.from(evidence.qualificationProjection,"base64"),candidate=JSON.parse(candidateBytes.toString("utf8"));
    if(!candidateBytes.equals(installedProjection)||exactDigest(candidateBytes)!==evidence.qualificationBinding.projectionDigest) throw new Error("installed qualification projection differs from protected release bytes");
    if(candidate.target?.episodeId!==episode) throw new Error("qualification candidate episode does not match adoption scope");
    const channelProject=JSON.parse(fs.readFileSync(path.join(ROOT,"build/channel_project.json"),"utf8")),resolved=resolveQualificationTarget({engineRoot:channelProject.engineRoot,targetRoot:ROOT,targetSlug:channelProject.slug,targetEpisode:episode}),target=resolved.target,lineage=readQualificationLineage({root:ROOT,target,allowPending:true}),tail=lineage.tail;
    shipSubstep("qualification-lineage");
    const identity=acceptedQualificationIdentity({binding:evidence.qualificationBinding,releaseEvidence:evidence}),identityDigest=acceptedQualificationIdentityDigest(identity);
    const transition=tail.kind!=="MigrationRootV1"&&canonicalQualificationBytes(identity).equals(canonicalQualificationBytes(tail.acceptedIdentity))?"replay":"successor";
    if(transition==="replay"&&evidence.releaseIdentityHash!==tail.acceptedIdentity.releaseIdentityHash)throw new Error("same qualification identity is bound to a different release identity");
    const parentDigest=tail.kind==="MigrationRootV1"?tail.manifestDigest:tail.acceptedIdentity.projectionDigest,parentAdoption=tail.kind==="MigrationRootV1"?tail.manifestDigest:tail.acceptedIdentityDigest;
    if(transition==="successor"&&(identity.predecessor.generation!==tail.generation||identity.predecessor.digest!==parentDigest||identity.predecessor.adoptionDigest!==parentAdoption))throw new Error("qualification predecessor differs from authenticated lineage tail");
    const manifestPath = path.join(ROOT, "build", "gate_manifest.json");
    const prior = fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, "utf8")) : null;
    const driftedProtected = adoptionDriftFiles({gateHashes, priorFiles: prior?.files || {}, hardcoded: GATE_FILES_HARDCODED, isEngineOwned: relative => isEngineOwnedPath(relative, ROOT)});
    const recordAdoption = () => {
      const accepted=commitQualificationAcceptance({root:ROOT,target,candidate,releaseEvidence:{releaseIdentityHash:evidence.releaseIdentityHash,tag:evidence.tagName,peeledCommit:releaseProvenance.tagCommit,evidencePath:evidence.releaseFile,projectionPath:"build/audit/provider_qualification_release.json"},expectedAnchorOid:lineage.anchorOid});
      const next={schemaVersion:2,engineTreeHash,sourceCommit:evidence.sourceCommit,releaseIdentityHash:evidence.releaseIdentityHash,releaseFile:evidence.releaseFile,episode,adoptedAt:new Date().toISOString(),qualificationBinding:evidence.qualificationBinding,highestAcceptedQualificationGeneration:candidate.generation,acceptedIdentityDigest:accepted.acceptedIdentityDigest||identityDigest,anchorOid:accepted.anchorOid};
      const temp=`${adoptionPath}.${process.pid}.tmp`;fs.mkdirSync(path.dirname(adoptionPath),{recursive:true});fs.writeFileSync(temp,`${JSON.stringify(next,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,adoptionPath);
      recordAdoptionReplayReuse({root:ROOT,releaseTag:evidence.tagName,engineTreeHash,qualificationProjectionDigest:evidence.qualificationBinding.projectionDigest,targetChannel:channelProject.slug,targetEpisode:episode,adoptionManifest:next,command:["node","build/tools/production_mode.mjs",...argv],validatedEvidence:true});
      fs.closeSync(qualificationLockFd);qualificationLockFd=null;fs.unlinkSync(qualificationLockPath);qualificationLockPath=null;
      return accepted;
    };
    if (!driftedProtected.length) {
      recordAdoption();
      shipSubstep("record-adoption");
      finishInvocation({tool: "production_mode.mjs --adopt-release", args: argv, exitCode: 0,
        outputSummary: `released engine ${engineTreeHash} validated; protected critical suite independently passed; no protected gate drift required a re-pin`, metadata: {episode, engineTreeHash, criticalSuite, sourceCommit: evidence.sourceCommit, pinnedBy: "agent", authority: "delegated-by-user", delegationId: gateAuthority.delegation.delegationId}});
      console.log(`release ${engineTreeHash} verified for ${episode}; protected gate baseline already matches, no re-pin needed`);
      process.exit(0);
    }
    const doc = pinGateManifest({reason: `Adopt released engine ${engineTreeHash.slice(0, 16)} after content-addressed validation.`, reapprove: true, validationEvidence: evidence, episode});
    shipSubstep("protected-gate-repin");
    recordAdoption();
    shipSubstep("record-adoption");
    finishInvocation({tool: "production_mode.mjs --adopt-release", args: argv, exitCode: 0,
      outputSummary: `released engine ${engineTreeHash} re-pinned ${driftedProtected.length} protected gate files after protected critical suite replay`, metadata: {episode, engineTreeHash, criticalSuite, sourceCommit: evidence.sourceCommit, pinnedBy: "agent", authority: "delegated-by-user", delegationId: doc.delegationId, affectedProtectedFiles: driftedProtected}});
    console.log(`release ${engineTreeHash} adopted; ${driftedProtected.length} protected file(s) re-pinned with active delegated attribution`);
    process.exit(0);
  } catch (error) {
    if(qualificationLockFd!==null){try{fs.closeSync(qualificationLockFd);}catch{}}
    if(qualificationLockPath){try{fs.unlinkSync(qualificationLockPath);}catch{}}
    console.error(`REFUSED: ${error.message}`);
    finishInvocation({tool: "production_mode.mjs --adopt-release", args: argv, exitCode: 1, outputSummary: `REFUSED release adoption: ${error.message}`});
    process.exit(1);
  }
}

// GATE RE-APPROVAL: the only path that re-pins the baseline after a protected gate-code change.
// User-terminal authority remains valid. During an explicitly delegated development build the
// gate-integrity module accepts PRODUCTION_AGENT=agent only while the active delegation explicitly
// grants protected-gate-repin and the caller supplies engine-tree-bound protected validation evidence.
if (argv.includes("--reapprove-gates")) {
  const reason = String(get("--reason", "")).trim();
  if (reason.length < 20) {
    console.error(`REFUSED: --reapprove-gates requires --reason "<substantive, >=20 chars, citing the defect that motivated the gate change>"`);
    process.exit(1);
  }
  const agent = String(process.env.PRODUCTION_AGENT || "").toLowerCase();
  if (agent !== "user" && agent !== "agent") {
    console.error("REFUSED: gate re-approval requires PRODUCTION_AGENT=user or an active user-delegated build authority with PRODUCTION_AGENT=agent.");
    finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 1,
      outputSummary: `REFUSED non-user gate re-approval attempt by agent-env "${agent}" — reason: ${reason}` });
    process.exit(1);
  }
  if (agent === "user" && (process.stdin.isTTY !== true || process.stdout.isTTY !== true)) {
    console.error("REFUSED: user gate re-approval requires an interactive terminal with PRODUCTION_AGENT=user.");
    finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 1,
      outputSummary: "REFUSED user gate re-approval from a non-interactive terminal" });
    process.exit(1);
  }
  const validationEvidencePath = get("--validation-evidence", "");
  let validationEvidence = null;
  if (validationEvidencePath) {
    const resolved = path.resolve(ROOT, validationEvidencePath);
    const relative = path.relative(ROOT, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      console.error("REFUSED: validation evidence must be a repository-local path");
      process.exit(1);
    }
    try { validationEvidence = JSON.parse(fs.readFileSync(resolved, "utf8")); }
    catch (error) { console.error(`REFUSED: validation evidence is unreadable: ${error.message}`); process.exit(1); }
  }
  if (agent === "agent" && !validationEvidence) {
    console.error("REFUSED: delegated gate re-pin requires --validation-evidence <repository-local JSON>");
    process.exit(1);
  }
  if (agent === "agent" && !/^EP\d{3}$/.test(episode)) {
    console.error(`REFUSED: delegated gate re-pin requires an explicit --episode EPxxx scope (got "${episode}")`);
    process.exit(1);
  }
  const doc = pinGateManifest({ reason, reapprove: true, validationEvidence, episode: episode || null });
  finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 0,
    outputSummary: `GATE BASELINE RE-PINNED by agent-env "${agent}" — reason: ${reason}` });
  console.log(`✔ gate baseline re-pinned (${Object.keys(doc.files).length} files) at ${doc.pinnedAt}`);
  console.log(`  attribution: PRODUCTION_AGENT="${agent}"${doc.authority === "delegated-by-user" ? `, authority="delegated-by-user", delegationId="${doc.delegationId}"` : ""} — logged to build/tool_invocation_log.json.`);
  process.exit(0);
}

if (argv.includes("--show") || (!mode && !argv.length)) {
  if (fs.existsSync(P)) { console.log(fs.readFileSync(P, "utf8")); process.exit(0); }
  console.error("no build/production_mode.json — normal production should establish it via: npm.cmd run autopilot -- --watch");
  console.error("diagnostic/manual declaration: npm run mode -- <claude-only|codex-only|claude+codex> --episode EPxxx");
  process.exit(1);
}
if (!mode) { console.error(`usage: production_mode.mjs <${MODES.join("|")}> --episode EPxxx [--switch --reason "..."]`); process.exit(2); }
if (!/^EP\d{3}$/.test(episode)) { console.error(`--episode EPxxx required (got "${episode}")`); process.exit(2); }

const prior = fs.existsSync(P) ? JSON.parse(fs.readFileSync(P, "utf8")) : null;
let channel;
let profile;
try {
  channel = resolvedChannel();
  profile = resolvedProfile();
} catch (error) {
  console.error(`REFUSED: could not resolve channel/profile identity: ${error.message}`);
  process.exit(1);
}
const doc = { mode, episode, channel, profile, declaredAt: new Date().toISOString(), agent: process.env.PRODUCTION_AGENT || "claude" };

if (prior && prior.episode === episode && prior.mode !== mode) {
  if (!argv.includes("--switch")) {
    console.error(`REFUSED: mode for ${episode} already declared as "${prior.mode}" — a mid-episode switch requires --switch --reason "<substantive>" (logged to the invocation ledger)`);
    process.exit(1);
  }
  const reason = String(get("--reason", "")).trim();
  const FILLER = ["ok", "test", "because", "needed", "switch", "change", "n/a", "-"];
  if (reason.length < 20 || FILLER.includes(reason.toLowerCase())) {
    console.error(`REFUSED: --reason "${reason}" is missing or not substantive (>=20 chars, explain WHY the mode must change mid-episode)`);
    process.exit(1);
  }
  doc.switchedFrom = prior.mode;
  doc.switchReason = reason;
  doc.switchedAt = doc.declaredAt;
  doc.originalDeclaredAt = prior.originalDeclaredAt || prior.declaredAt;
}
if (prior && prior.episode === episode && prior.mode === mode && typeof prior.channel === "string" && prior.channel.trim() && typeof prior.profile === "string" && prior.profile.trim()) {
  verifyGateIntegrityForMode();
  console.log(`mode already "${mode}" for ${episode} — unchanged (declaredAt ${prior.declaredAt})`);
  process.exit(0);
}
const baselineExists = verifyGateIntegrityForMode();
if (!baselineExists) pinGateManifest({ reason: `initial user baseline before ${mode} ${episode}` });
fs.mkdirSync(path.dirname(P), { recursive: true });
const temp = `${P}.${process.pid}.tmp`;
fs.writeFileSync(temp, JSON.stringify(doc, null, 2) + "\n", { flag: "wx" });
renameWithRetry(temp, P, {removeSourceOnFailure: true});
console.log("✔ gate baseline verified and preserved; mode declaration cannot re-pin it.");
console.log(`✔ production mode for ${episode}: ${mode}${doc.switchedFrom ? ` (switched from ${doc.switchedFrom}: ${doc.switchReason})` : ""}`);
if (mode === "claude-only") {
  console.log("  Compatibility note: claude-only can require an external image-generation handoff; zero-touch production should use the supervisor policy-selected mode/configuration.");
} else {
  console.log("  Automated image-generation routes remain subject to the same cutout, relevance, provenance, and verification gates.");
}
