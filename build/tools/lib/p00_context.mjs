import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {profileHash as approvedProfileHash, approvalContentHash, validateChannelProfile} from "./channel_profile_validator.mjs";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {loadDeliveryProfile} from "./delivery_profiles.mjs";
import {canonicalizeForHash} from "./stage_input_fingerprint.mjs";
import {jobDirectoryForEpisode} from "./job_store.mjs";
import {hashTreatmentRegistrySnapshot} from "./channel_profile_builder.mjs";
import {validateArtifactManifest} from "./artifact_manifest.mjs";
import {computeEngineTreeHash} from "./engine_tree.mjs";
import {latestPEngineRebind} from "./p_engine_rebind_ledger.mjs";
import {stageGateContentHash} from "./stage_retry_store.mjs";
import {sha256File} from "./files.mjs";
import {resolveVisualMixTargets} from "./media_role_policy.mjs";
import {loadPlatformCompliance} from "./platform_compliance.mjs";
import {pRouteInputHashes,ROUTE_PREFIX} from "./p_route_identity.mjs";

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const retainedHashMemo = new Map();
function retainedFileHash(file) {
  const stat = fs.statSync(file);
  if (!stat.isFile()) fail("STALE_CHECKPOINT", `P00 retained input is not a file: ${file}`);
  const identity = `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
  const cached = retainedHashMemo.get(file);
  if (cached?.identity === identity) return cached.hash;
  const hash = `sha256:${sha256File(file)}`;
  retainedHashMemo.set(file, {identity, hash});
  return hash;
}
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;
export function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (isObject(value)) return `{${Object.keys(value).sort(lexical).map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
  if (typeof value === "number" && !Number.isFinite(value)) throw Object.assign(new Error("non-finite JSON number"), {code:"SCHEMA_MISMATCH"});
  return JSON.stringify(value);
}
function fail(code, message) { throw Object.assign(new Error(message), {code}); }
function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { fail(fs.existsSync(file) ? "SCHEMA_MISMATCH" : "MISSING_FIELD", `${label}: ${error.message}`); }
}
function safeFile(root, relative) {
  const base = path.resolve(root), file = path.resolve(base, ...String(relative).replaceAll("\\", "/").split("/"));
  if (!file.startsWith(`${base}${path.sep}`)) fail("SCHEMA_MISMATCH", `path escapes run root: ${relative}`);
  return file;
}
function stableHash(value) { return sha256(Buffer.from(canonicalJson(value), "utf8")); }

/** Channel targets are executable policy: the protected lock pins the complete resolved object. */
export function loadChannelTargetLock({root = process.cwd(), profile = {}} = {}) {
  const channelId = String(profile.channelId || profile.channel_id || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const mediaPolicy = readJson(path.join(root,"build/config/media_review_policy.json"),"media review policy");
  const lockFile = readJson(path.join(root,"build/config/channel_target_locks.json"),"channel target locks");
  if (lockFile.schemaVersion !== 1 || !isObject(lockFile.locks)) fail("CHANNEL_TARGETS_LOCK_MISMATCH","channel target lock record is malformed");
  const targets = resolveVisualMixTargets(mediaPolicy,profile);
  const targetHash = `sha256:${stableHash(targets)}`;
  const lock = lockFile.locks[channelId];
  if (Object.hasOwn(mediaPolicy.visualMixTargets?.byChannel || {},channelId) && (!isObject(lock) || lock.targetHash !== targetHash))
    fail("CHANNEL_TARGETS_LOCK_MISMATCH",`resolved ${channelId} visual targets differ from the protected channel lock`);
  if (lock && lock.targetHash !== targetHash) fail("CHANNEL_TARGETS_LOCK_MISMATCH",`resolved ${channelId} visual targets differ from the protected channel lock`);
  return {targets,targetHash,lock:lock || null};
}

/** Resolve the approved embedded profile selected explicitly by build/channel_project.json. */
export function resolveApprovedProfile({root = process.cwd(), profileId} = {}) {
  if (typeof profileId !== "string" || !profileId.trim()) fail("MISSING_FIELD", "an explicit profileId is required");
  const configFile = path.join(root, "build", "config", "channel_profiles.json");
  const config = readJson(configFile, "channel_profiles.json");
  const profile = config?.profiles?.[profileId];
  if (!isObject(profile)) fail("MISSING_FIELD", `approved profile ${profileId} is missing`);
  if (profile.schemaVersion === "ChannelProfileV3") {
    const checked = validateChannelProfile(profile, {root});
    if (!checked.ok) fail("SCHEMA_MISMATCH", `approved ChannelProfileV3 is invalid under the current freshness policy: ${checked.errors.map(row => `${row.path} ${row.code}: ${row.message}`).join("; ")}`);
  } else {
    const schemaFile = path.join(root, "build", "schemas", "ChannelProfileV2.schema.json");
    const errors = validateJsonSchema(profile, readJson(schemaFile, "ChannelProfileV2 schema"));
    if (errors.length) fail("SCHEMA_MISMATCH", `approved profile is malformed: ${errors.join("; ")}`);
    if (profile.schemaVersion !== "ChannelProfileV2") fail("SCHEMA_MISMATCH", "selected profile must be an approved ChannelProfileV2 or ChannelProfileV3");
  }
  if (profile.status !== "APPROVED" || profile.profileId !== profileId) fail("SCHEMA_MISMATCH", "selected profile is not the matching approved channel profile");
  if (profile.profileHash !== approvedProfileHash(profile)) fail("STALE_CHECKPOINT", "selected profile profileHash is stale");
  const approval = profile.userApproval;
  if (!isObject(approval) || typeof approval.statement !== "string" || typeof approval.approvedAt !== "string" ||
      approval.contentHash !== approvalContentHash(approval.statement, approval.approvedAt)) fail("SCHEMA_MISMATCH", "selected profile approval evidence is invalid");
  const bytes = Buffer.from(canonicalJson(profile), "utf8");
  return {profile, profileHash: profile.profileHash, profileBytesSha256: sha256(bytes)};
}

/** Keep the producer and the resume resolver on the same approved treatment binding. */
export function assertApprovedTreatmentProjection({profile, capabilitySnapshot, root = process.cwd()} = {}) {
  if (profile?.registrySnapshotHash !== hashTreatmentRegistrySnapshot(capabilitySnapshot))
    throw Object.assign(new Error("P00 approved profile registrySnapshotHash is stale against the capability snapshot; run plan/tools/refresh_profile_binding.mjs to refresh the profile snapshot binding"),
      {code:"STALE_CHECKPOINT", action:"PAUSE_CHECKPOINT", retryable:false});
  if (profile?.schemaVersion === "ChannelProfileV3") {
    const checked = validateChannelProfile(profile, {root, registrySnapshot: capabilitySnapshot});
    if (!checked.ok) throw Object.assign(new Error(`P00 approved ChannelProfileV3 is invalid: ${checked.errors.map(row => `${row.path} ${row.code}: ${row.message}`).join("; ")}`), {code:"SCHEMA_MISMATCH"});
  }
}

/** Load and revalidate the complete provider-free P00 binding for any later stage. */
export function loadBoundP00Context({root = process.cwd(), episode, runId} = {}) {
  if (typeof episode !== "string" || !/^EP\d{3}$/.test(episode)) fail("SCHEMA_MISMATCH", "episode must match EP###");
  if (typeof runId !== "string" || !runId.trim()) fail("MISSING_FIELD", "runId is required");
  const base = `build/runtime/pipeline/${episode}/runs/${runId}`;
  const load = (name, label) => readJson(safeFile(root, `${base}/${name}`), label);
  let runConfig = load("run_config.json", "P00 RunConfigV1");
  let capabilitySnapshot = load("capability_snapshot.json", "P00 CapabilitySnapshotV1");
  let policy = load("policy.json", "P00 PipelinePolicyV1");
  const retainedBoundary = load("retained_boundary.json", "P00 RetainedBoundaryV1");
  const channel = readJson(path.join(root,"build","channel_project.json"),"channel project");
  if(typeof channel.profileId!=="string"||!channel.profileId.trim())fail("MISSING_FIELD","channel project must explicitly select profileId");
  const deliveryProfile = loadDeliveryProfile(root, channel.deliveryProfileId || null);
  const inputSet = load("inputs.json", "P00 PipelineInputSetV1");
  if (runConfig.runId !== runId || runConfig.episodeId !== episode) fail("STALE_CHECKPOINT", "P00 run identity does not match requested episode and run");
  const receiptFile=safeFile(root,`build/runtime/pipeline/${episode}/receipts/P00.json`);
  const receipt=readJson(receiptFile,"P00 receipt");
  if(receipt.stageId!=="P00"||receipt.episodeId!==episode||receipt.runId!==runId||!Array.isArray(receipt.outputs))fail("STALE_CHECKPOINT","current P00 receipt identity is stale");
  for(const [role,value] of [["run-config",runConfig],["input-set",inputSet],["capability-snapshot",capabilitySnapshot],["policy",policy],["retained-boundary",retainedBoundary]]){
    const row=receipt.outputs.find(item=>item.role===role);
    if(!row||typeof row.path!=="string"||typeof row.manifestPath!=="string"||typeof row.manifestHash!=="string")fail("STALE_CHECKPOINT",`P00 receipt does not bind current ${role}`);
    const artifactFile=safeFile(root,row.path),manifestFile=safeFile(root,row.manifestPath),manifest=readJson(manifestFile,`P00 ${role} manifest`);
    if(`sha256:${sha256(fs.readFileSync(artifactFile))}`!==row.sha256||`sha256:${sha256(fs.readFileSync(manifestFile))}`!==row.manifestHash||!validateArtifactManifest(manifest).ok||manifest.contentHash!==row.sha256||manifest.payloadSchema?.name!==row.payloadSchema||canonicalJson(readJson(artifactFile,`P00 ${role}`))!==canonicalJson(value))fail("STALE_CHECKPOINT",`P00 receipt does not bind current ${role}`);
  }
  const rebind=latestPEngineRebind({root,episode,runId});
  if(rebind?.action){
    if(rebind.action==="refreeze")fail("STALE_CHECKPOINT",`explicit P00 refreeze: ${rebind.reason}`);
    if(rebind.action==="hard-failure")fail(rebind.code||"REBIND_UNVERIFIABLE",`${rebind.component}: ${rebind.reason}`);
    if(rebind.action!=="rebind"||!isObject(rebind.frozenIdentity)||!isObject(rebind.capabilitySnapshot))fail("REBIND_UNVERIFIABLE","latest engine rebind identity is incomplete");
    runConfig={...runConfig,...rebind.frozenIdentity,runId,schemaVersion:"RunConfigV1"};
    capabilitySnapshot=rebind.capabilitySnapshot;
    if(rebind.policy)policy=rebind.policy;
  }
  const selected = resolveApprovedProfile({root, profileId: channel.profileId});
  if (selected.profile.profileId !== capabilitySnapshot.profileId || selected.profile.profileId !== inputSet.profileId) fail("STALE_CHECKPOINT", "P00 profile selector differs across bound inputs");
  if (runConfig.profileHash !== `sha256:${selected.profileHash}`) fail("STALE_CHECKPOINT", "P00 approved profile hash changed");
  if(runConfig.deliveryProfileHash&&runConfig.deliveryProfileHash!==`sha256:${deliveryProfile.sha256}`)fail("STALE_CHECKPOINT","P00 delivery profile changed");
  const inputHashes = runConfig.inputHashes;
  if (!isObject(inputHashes)) fail("SCHEMA_MISMATCH", "RunConfigV1 inputHashes is malformed");
  const routeHashes=Object.keys(inputHashes).some(name=>name.startsWith(ROUTE_PREFIX))
    ? pRouteInputHashes(readJson(safeFile(root,"build/config/llm_routing.json"),"routing config")) : null;
  for (const [relative, expected] of Object.entries(inputHashes)) {
    if(relative.startsWith(ROUTE_PREFIX)){
      if(routeHashes?.[relative]!==expected)fail("STALE_CHECKPOINT",`P00 routing projection changed: ${relative}`);
      continue;
    }
    if(relative==="build/gate_manifest.json"&&Object.hasOwn(inputHashes,"build/tools/lib/p_stage_gates/P00.mjs")){
      if(stageGateContentHash(root,"P00")!==expected)fail("STALE_CHECKPOINT","P00 gate content changed");
      continue;
    }
    if(/^build\/tools\/lib\/p_stage_gates\/P(?:0[0-9]|1[0-3])\.mjs$/.test(relative)){
      if(stageGateContentHash(root,relative.slice(-7,-4))!==expected)fail("STALE_CHECKPOINT",`P00 stage gate content changed: ${relative}`);
      continue;
    }
    if (relative === "job-input-descriptor") {
      const jobDir=jobDirectoryForEpisode(root,episode,retainedBoundary.sourceJobId,{requireMatch:true});
      const job=readJson(path.join(jobDir,"job.json"),"P00 job manifest");
      const projection={jobId:job.jobId,episode,revision:job.revision??0,inputs:job.inputs||{},pipelineId:job.pipelineId||null};
      if(`sha256:${sha256(Buffer.from(canonicalizeForHash(projection),"utf8"))}`!==expected)fail("STALE_CHECKPOINT","P00 job input descriptor is stale");
      continue;
    }
    const file = safeFile(root, relative);
    if (!fs.existsSync(file) || retainedFileHash(file) !== expected) fail("STALE_CHECKPOINT", `P00 retained input changed: ${relative}`);
  }
  const hashCanonical = value => `sha256:${sha256(Buffer.from(canonicalizeForHash(value), "utf8"))}`;
  if (runConfig.profileHash !== `sha256:${selected.profileHash}`) fail("STALE_CHECKPOINT", "P00 run config does not bind the approved profile hash");
  if (runConfig.capabilitySnapshotHash !== hashCanonical(capabilitySnapshot)) fail("STALE_CHECKPOINT", "P00 capability snapshot hash is stale");
  if (runConfig.policyHash !== hashCanonical(policy)) fail("STALE_CHECKPOINT", "P00 policy hash is stale");
  loadChannelTargetLock({root,profile:selected.profile});
  for (const relative of ["build/config/media_review_policy.json","build/config/channel_target_locks.json","build/config/treatment_categories.json","build/config/platform_compliance_policy.json","build/config/platform_compliance_locks.json"])
    if (inputHashes[relative] !== retainedFileHash(path.join(root,relative))) fail(relative.includes("platform_compliance") ? "PLATFORM_COMPLIANCE_LOCK_MISMATCH" : "CHANNEL_TARGETS_LOCK_MISMATCH",`P00 ${relative.includes("platform_compliance") ? "platform compliance" : "channel target"} input is not frozen: ${relative}`);
  loadPlatformCompliance({root,profile:selected.profile});
  if((policy.audioPolicyRef===undefined)!==(policy.audioPolicyHash===undefined))fail("SCHEMA_MISMATCH","P00 audio policy reference and hash are not paired");
  if(policy.audioPolicyRef){const ref=policy.audioPolicyRef;if(selected.profile.audioPolicyRef?.path!==ref.path||selected.profile.audioPolicyRef?.sha256!==ref.sha256||selected.profile.audioPolicyHash!==policy.audioPolicyHash||inputHashes[ref.path]!==`sha256:${ref.sha256}`)fail("STALE_CHECKPOINT","P00 audio policy reference differs from approved profile or frozen input hash");}
  if (runConfig.deliveryProfileHash !== `sha256:${deliveryProfile.sha256}`) fail("STALE_CHECKPOINT", "P00 delivery profile hash is stale");
  if (capabilitySnapshot.engineCommit !== runConfig.engineCommit || capabilitySnapshot.profileId !== selected.profile.profileId) fail("STALE_CHECKPOINT", "P00 capability snapshot identity is stale");
  assertApprovedTreatmentProjection({profile:selected.profile,capabilitySnapshot,root});
  if (inputSet.episodeId !== episode || inputSet.profileId !== selected.profile.profileId || inputSet.jobId !== retainedBoundary.sourceJobId) fail("STALE_CHECKPOINT", "P00 input set identity is stale");
  let adoptedTreeHash;const adoptionFile=path.join(root,"build/runtime/engine_release_adoption.json");
  if(fs.existsSync(adoptionFile)){const adoption=readJson(adoptionFile,"engine release adoption");adoptedTreeHash=adoption.engineTreeHash;}
  else adoptedTreeHash=computeEngineTreeHash(root).hash;
  if(runConfig.adoptedEngineTreeHash!==adoptedTreeHash&&latestPEngineRebind({root,episode,runId})?.adoptedEngineTreeHash!==adoptedTreeHash)
    fail("ENGINE_REBIND_REQUIRED","P00 adopted engine tree identity changed; the supervisor must rebind the run or P00 re-freezes it");
  const context = {runConfig, profile:selected.profile, capabilitySnapshot, policy, deliveryProfile, retainedBoundary, inputHashes, profileHash:selected.profileHash};
  context.contextHash = stableHash(context);
  const contextSchema=readJson(path.join(root,"build","schemas","P00RunContextV1.schema.json"),"P00RunContextV1 schema");
  const contextErrors=validateJsonSchema(context,contextSchema);
  if(contextErrors.length)fail("SCHEMA_MISMATCH",`P00 bound context is malformed: ${contextErrors.join("; ")}`);
  return context;
}

export function assessP00Currency({root = process.cwd(), episode, runId} = {}) {
  try { return {ok:true,errors:[],context:loadBoundP00Context({root,episode,runId})}; }
  catch(error) { return {ok:false,errors:[String(error?.message||error)],code:error?.code||"SCHEMA_MISMATCH"}; }
}
