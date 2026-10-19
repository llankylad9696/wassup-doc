import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {hashTreatmentRegistrySnapshot} from "./channel_profile_builder.mjs";

const schema = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../schemas/ChannelProfileV2.schema.json", import.meta.url)), "utf8"));
const lexical = (a, b) => String(a).localeCompare(String(b), "en");
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort(lexical).map(key => [key, stable(value[key])])) : value;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
const error = (path, code, message) => ({path, code, message});
const hashPattern = /^[a-f0-9]{64}$/u;
const PROFILE_CONFIG = "build/config/channel_profiles.json";

export function profileHash(profile) {
  const {profileHash: _profileHash, ...payload} = profile || {};
  return digest(payload);
}

/** W439: fixed candidate/fallback rule lists -> preferences (one migration for the config and retained legacy copies). */
export function migrateAdaptiveTreatmentProfile(profile) {
  const migrate = rule => !Array.isArray(rule.candidateTreatmentIds) ? rule : Object.fromEntries(Object.entries(rule).flatMap(([key, value]) =>
    key === "candidateTreatmentIds" ? [["preferredTreatmentIds", [...new Set([...rule.candidateTreatmentIds, ...(rule.fallbackTreatmentIds || [])])].sort()]] :
    key === "fallbackTreatmentIds" ? [] : [[key, value]]));
  const next = {...profile, essentialRules: profile.essentialRules.map(migrate), optionalRules: profile.optionalRules.map(migrate),
    fallbackPolicy: {...profile.fallbackPolicy, allowCrossFamily: true}};
  if (next.treatmentStyle) return next;
  return Object.fromEntries(Object.entries(next).flatMap(([key, value]) => key === "globalLimits" ? [[key, value], ["treatmentStyle", {familyWeights: {}}]] : [[key, value]]));
}

export function approvalContentHash(statement, approvedAt) {
  return crypto.createHash("sha256").update(JSON.stringify({approvedAt, statement}), "utf8").digest("hex");
}

function validApprovalDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function registryRows(snapshot) {
  if (!snapshot || snapshot.schemaVersion !== "CapabilitySnapshotV1" || !Array.isArray(snapshot.treatments)) return null;
  const rows = new Map();
  for (const row of snapshot.treatments) {
    if (!row || typeof row.id !== "string" || rows.has(row.id)) return null;
    rows.set(row.id, row);
  }
  return rows;
}

function allRuleTreatments(profile) {
  const rows = [];
  for (const [group, rules] of [["essentialRules", profile.essentialRules], ["optionalRules", profile.optionalRules]]) {
    for (const [index, rule] of (rules || []).entries()) rows.push({group, index, rule, ids: [...(rule.preferredTreatmentIds || [])]});
  }
  return rows;
}

function semanticErrors(profile, context) {
  const errors = [];
  const snapshot = context.registrySnapshot;
  const proposal = context.proposal;
  if (!snapshot || !proposal) return [error("/context", "MISSING_FIELD", "Current proposal and registry snapshot are required")];
  const rows = registryRows(snapshot);
  if (!rows) return [error("/registrySnapshot", "INVALID_REGISTRY", "Capability snapshot is malformed or has duplicate treatment IDs")];
  if (profile.registrySnapshotHash !== hashTreatmentRegistrySnapshot(snapshot)) errors.push(error("/registrySnapshotHash", "REGISTRY_SNAPSHOT_MISMATCH", "Profile is not bound to the current capability snapshot"));
  if (profile.proposalId !== proposal.proposalId || profile.channelId !== proposal.channelId || profile.evidencePackageId !== proposal.evidencePackageId ||
      !Array.isArray(proposal.evidenceRefs) || JSON.stringify(profile.competitorEvidenceRefs) !== JSON.stringify(proposal.evidenceRefs)) {
    errors.push(error("/proposalId", "PROPOSAL_MISMATCH", "Profile proposal and evidence references do not match the supplied proposal"));
  }
  if (profile.userApproval && !validApprovalDate(profile.userApproval.approvedAt)) {
    errors.push(error("/userApproval/approvedAt", "INVALID_APPROVAL_DATE", "Approval date must be a valid calendar date"));
  }
  if (profile.userApproval && approvalContentHash(profile.userApproval.statement, profile.userApproval.approvedAt) !== profile.userApproval.contentHash) {
    errors.push(error("/userApproval/contentHash", "APPROVAL_HASH_MISMATCH", "Approval content hash does not match its verbatim statement and approval date"));
  }
  const usedQualifications = new Set();
  const mandatoryIds = new Set();
  for (const {group, index, rule, ids} of allRuleTreatments(profile)) {
    const base = `/${group}/${index}`;
    const isEssential = group === "essentialRules";
    if (isEssential && rule.maxCount !== null && rule.maxCount < rule.minCount) errors.push(error(`${base}/maxCount`, "UNSATISFIABLE_LIMIT", "maxCount is below minCount"));
    if (rule.maxSpacingMs !== null && rule.minSpacingMs > rule.maxSpacingMs) errors.push(error(`${base}/maxSpacingMs`, "UNSATISFIABLE_LIMIT", "minSpacingMs exceeds maxSpacingMs"));
    if (isEssential && rule.minSpacingMs > 0 && Math.floor(60000 / rule.minSpacingMs) < rule.minCount) errors.push(error(`${base}/minSpacingMs`, "UNSATISFIABLE_LIMIT", "Minimum count cannot fit within the one-minute pacing window"));
    if (isEssential && rule.minCount * rule.minDurationMs + Math.max(0, rule.minCount - 1) * rule.minSpacingMs > 60000) errors.push(error(`${base}/minDurationMs`, "UNSATISFIABLE_LIMIT", "Required duration and spacing exceed the one-minute pacing window"));
    if (isEssential && rule.minCount > profile.globalLimits.maxOverlayCountPerMinute) errors.push(error(`${base}/minCount`, "UNSATISFIABLE_LIMIT", "Essential minimum exceeds the global one-minute overlay limit"));
    for (const id of ids) {
      const row = rows.get(id);
      if (!row) { errors.push(error(base, "UNKNOWN_TREATMENT", `Unknown treatment ${id}`)); continue; }
      const explicitlyPending = rule.qualificationRequired === true && (proposal.blockedSignals || []).some(block =>
        block.reason === "CAPABILITY_UNAVAILABLE" && block.treatmentIds.includes(id) && block.evidenceRefs.some(ref => (rule.evidenceRefs || []).includes(ref)));
      if ((row.status !== "qualified" || !Array.isArray(row.qualificationRefs) || !row.qualificationRefs.length) && !explicitlyPending) {
        errors.push(error(base, "TREATMENT_UNQUALIFIED", `Treatment ${id} is not qualified in the current registry snapshot`));
      } else if (row.status === "qualified") for (const ref of row.qualificationRefs) usedQualifications.add(ref);
      if (isEssential) mandatoryIds.add(id);
    }
    if (isEssential) {
      const suppliedKinds = new Set(rule.requiredDataKinds || []);
      for (const id of ids) for (const kind of rows.get(id)?.requiredDataKinds || []) {
        if (!suppliedKinds.has(kind)) errors.push(error(`${base}/requiredDataKinds`, "UNSUPPORTED_DATA_KIND", `Essential preferred treatment ${id} requires unavailable data kind ${kind}`));
      }
      if (rule.qualificationRequired === true) {
        const forbiddenIds = new Set((profile.forbiddenRules || []).flatMap(row => row.treatmentIds || []));
        const supplied = new Set([...(rule.requiredDataKinds || []), "media-candidate"]);
        const satisfiable = [...rows.values()].some(row => row.status === "qualified" && Array.isArray(row.requiredDataKinds) && !forbiddenIds.has(row.id) && row.requiredDataKinds.every(kind => supplied.has(kind)));
        if (!satisfiable) errors.push(error(base, "ESSENTIAL_RULE_UNSATISFIABLE", "No qualified treatment in the capability snapshot can be fed by this essential rule's data kinds"));
      }
    }
  }
  const forbidden = new Set((profile.forbiddenRules || []).flatMap(rule => rule.treatmentIds || []));
  for (const id of mandatoryIds) if (forbidden.has(id)) errors.push(error("/forbiddenRules", "FORBIDDEN_OVERLAP", `Essential treatment ${id} is also forbidden`));
  const expectedQualificationRefs = [...usedQualifications].sort(lexical);
  if (JSON.stringify(profile.qualificationRefs) !== JSON.stringify(expectedQualificationRefs)) errors.push(error("/qualificationRefs", "QUALIFICATION_REF_MISMATCH", "Qualification refs must exactly cover the current qualified treatments"));
  if (profile.profileHash !== profileHash(profile)) errors.push(error("/profileHash", "PROFILE_HASH_MISMATCH", "Profile hash does not match its canonical contents"));
  if (context.scriptDurationMs !== undefined) {
    if (!Number.isInteger(context.scriptDurationMs) || context.scriptDurationMs < 0) errors.push(error("/context/scriptDurationMs", "INVALID_CONTEXT", "scriptDurationMs must be a non-negative integer"));
    else {
      const requiredMs = (profile.essentialRules || []).reduce((sum, rule) => sum + rule.minCount * rule.minDurationMs, 0);
      if (requiredMs > context.scriptDurationMs) errors.push(error("/essentialRules", "UNSATISFIABLE_PACING", "Essential minimum durations exceed the supplied script duration"));
    }
  }
  return errors;
}

export function validateChannelProfile(profile, context = {}) {
  const errors = validateJsonSchema(profile, schema).map(message => error(message.split(":")[0], "INVALID_PROFILE", message));
  if (errors.length) return {ok: false, errors};
  if (!context.registrySnapshot || !context.proposal) errors.push(error("/context", "MISSING_FIELD", "Current proposal and registry snapshot are required"));
  else errors.push(...semanticErrors(profile, context));
  return {ok: errors.length === 0, errors};
}

function approvalRecord(userApproval) {
  if (!userApproval || typeof userApproval !== "object" || typeof userApproval.statement !== "string" || !userApproval.statement.trim() ||
      !validApprovalDate(userApproval.approvedAt) ||
      typeof userApproval.contentHash !== "string" || !hashPattern.test(userApproval.contentHash)) return null;
  const observed = approvalContentHash(userApproval.statement, userApproval.approvedAt);
  if (observed !== userApproval.contentHash) return null;
  return {statement: userApproval.statement, approvedAt: userApproval.approvedAt, contentHash: observed};
}

export function approveChannelProfile({proposal, userApproval, registrySnapshot, root = process.cwd()} = {}) {
  const approval = approvalRecord(userApproval);
  if (!approval) throw Object.assign(new Error("A verifiable verbatim user approval statement is required"), {code: "MISSING_OR_INVALID_APPROVAL"});
  if (!proposal || proposal.status !== "PROPOSED" || !proposal.visualSignature || !proposal.fallbackPolicy) throw Object.assign(new Error("A valid proposed channel profile is required"), {code: "INVALID_PROPOSAL"});
  let compliancePolicy;
  try { compliancePolicy = JSON.parse(fs.readFileSync(path.join(root,"build/config/platform_compliance_policy.json"),"utf8")); }
  catch (error) { throw Object.assign(new Error(`Platform compliance policy is unavailable: ${error.message}`), {code:"PLATFORM_COMPLIANCE_MISSING"}); }
  if (!compliancePolicy?.byChannel || !Object.hasOwn(compliancePolicy.byChannel, proposal.channelId))
    throw Object.assign(new Error(`Channel ${proposal.channelId || "(missing)"} has no explicit platform compliance policy`), {code:"PLATFORM_COMPLIANCE_MISSING"});
  if (!registrySnapshot || proposal.registrySnapshotHash !== hashTreatmentRegistrySnapshot(registrySnapshot)) throw Object.assign(new Error("Proposal registry snapshot is stale"), {code: "REGISTRY_SNAPSHOT_MISMATCH"});
  const rows = registryRows(registrySnapshot);
  if (!rows) throw Object.assign(new Error("Capability snapshot is malformed"), {code: "INVALID_REGISTRY"});
  const forbiddenRules = proposal.visualSignature.forbiddenRules || [];
  const adaptRule = ({candidateTreatmentIds = [], fallbackTreatmentIds = [], ...rule}) => ({...rule, preferredTreatmentIds: [...new Set([...candidateTreatmentIds, ...fallbackTreatmentIds])].sort()});
  const essentialRules = (proposal.visualSignature.essentialRules || []).map(adaptRule);
  const optionalRules = (proposal.visualSignature.optionalRules || []).map(adaptRule);
  const qualificationRefs = [...new Set(allRuleTreatments({essentialRules, optionalRules}).flatMap(({ids}) => ids.flatMap(id => rows.get(id)?.qualificationRefs || [])))].sort(lexical);
  const profile = {
    schemaVersion: "ChannelProfileV2", profileId: proposal.channelId, version: 2, status: "APPROVED",
    proposalId: proposal.proposalId, channelId: proposal.channelId, evidencePackageId: proposal.evidencePackageId,
    competitorEvidenceRefs: [...proposal.evidenceRefs], userApproval: approval, profileHash: "",
    registrySnapshotHash: proposal.registrySnapshotHash, qualificationRefs,
    rightsPolicy: {default: "commercial-editorial-cleared", unknownRights: "BLOCK"},
    fallbackPolicy: {maxDepth: proposal.fallbackPolicy.maxDepth, allowCrossFamily: true, terminalAction: proposal.fallbackPolicy.terminalAction},
    globalLimits: proposal.visualSignature.globalLimits,
    treatmentStyle: {familyWeights: {}},
    essentialRules, optionalRules, forbiddenRules,
  };
  profile.profileHash = profileHash(profile);
  const result = validateChannelProfile(profile, {proposal, registrySnapshot});
  if (!result.ok) {
    const failure = result.errors[0];
    throw Object.assign(new Error(failure.message), {code: failure.code, details: result.errors});
  }
  return profile;
}

/** Persist an approved profile through this atomic approval writer only. */
export function writeApprovedChannelProfile({root = process.cwd(), profile, proposal, registrySnapshot} = {}) {
  const configPath = path.resolve(root, PROFILE_CONFIG);
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  if (config.schemaVersion !== 1 || !config.profiles || typeof config.profiles !== "object" || Array.isArray(config.profiles)) throw new Error("channel_profiles.json is malformed");
  if (!validateChannelProfile(profile, {proposal, registrySnapshot}).ok) throw new Error("Only a currently validated approved profile may be persisted");
  const next = {...config, profiles: {...config.profiles, [profile.profileId]: profile}};
  const temporary = `${configPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, {flag: "wx"});
  try { fs.renameSync(temporary, configPath); }
  catch (error) { fs.rmSync(temporary, {force: true}); throw error; }
  return configPath;
}
