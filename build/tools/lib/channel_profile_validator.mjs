import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {formatMenuFromProfileSource, formatMenuFromProposal, hashTreatmentRegistrySnapshot} from "./channel_profile_builder.mjs";
import {loadFreshnessPolicy, validateFreshnessPolicy} from "./channel_freshness.mjs";

const schemaV2 = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../schemas/ChannelProfileV2.schema.json", import.meta.url)), "utf8"));
const schemaV3 = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../schemas/ChannelProfileV3.schema.json", import.meta.url)), "utf8"));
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

const ANCHOR_KINDS = ["channel-name", "palette", "typography", "sonic-identity", "narrator-voice", "editorial-standard", "channel-promise"];
const menuDimensions = ["structureArchetypes", "hookTypes", "chapterOpenerFamilies", "treatmentFamilies", "musicCueFamilies", "thumbnailCompositionClasses", "titleFormulas"];

/** Derive the stable brand layer from channel-owned identity and explicitly user-selected voice inputs. */
export function deriveIdentityAnchors(identityProfile = {}, {narrationProfile = null, audioPolicyRef = null} = {}) {
  const look = identityProfile.look_hints || identityProfile.lookProfile || {};
  const editorial = identityProfile.editorial || {};
  const name = String(identityProfile.channel_name || identityProfile.channelName || identityProfile.channel_id || "").trim();
  const niche = String(identityProfile.primary_niche || identityProfile.niche_id || "").trim();
  const promise = String(identityProfile.channel_promise || identityProfile.channelPromise || identityProfile.format || niche).trim();
  const palette = look.palette || identityProfile.palette;
  const typography = look.typography || identityProfile.typography;
  if (!name || !palette || !typography || !promise) throw Object.assign(new Error("channel identity must supply name, palette, typography, and a channel promise before V3 migration"), {code: "CHANNEL_IDENTITY_INCOMPLETE"});
  const anchors = [
    {id: "channel-name", kind: "channel-name", value: name, reason: "The approved channel name remains recognizable across episode formats."},
    {id: "brand-palette", kind: "palette", value: structuredClone(palette), reason: "The approved palette carries channel recognition while visual composition can change."},
    {id: "brand-typography", kind: "typography", value: structuredClone(typography), reason: "The approved type system keeps labels and packaging identifiable across varied layouts."},
    {id: "sonic-identity", kind: "sonic-identity", value: {audioPolicyRef: audioPolicyRef ? structuredClone(audioPolicyRef) : null, musicByMood: true, fixedMusicBed: false}, reason: "Keep the approved sound mark and mood palette; music beds remain episode-selected."},
    {id: "editorial-standard", kind: "editorial-standard", value: {evidenceBurden: editorial.evidence_burden || "source-transparent", restraint: editorial.sensationalism || "restrained", noSyntheticDocumentaryEvidence: true}, reason: "Evidence, restraint, and truth standards protect trust without prescribing a repeated visual format."},
    {id: "channel-promise", kind: "channel-promise", value: promise, reason: "The promise defines the channel's audience value while each episode supplies a different angle."},
  ];
  if (narrationProfile?.voiceId && (narrationProfile.selectedBy === "user" || narrationProfile.selectionSource === "user" || narrationProfile.selectionEvidence?.selectedBy === "user")) {
    anchors.push({id: "narrator-voice", kind: "narrator-voice", value: {voiceId: narrationProfile.voiceId, selectionSource: "user", language: narrationProfile.language || "en-GB"}, reason: "Use the explicitly user-selected channel voice as a stable audio identity anchor."});
  }
  return anchors;
}

/** Refuse an AI persona presented as an expert in a sensitive advice niche at channel intake. */
export function validateChannelIntake({niche = "", presenter = {}, presentsAsExpert = false} = {}) {
  const nicheText = String(niche).toLowerCase();
  const sensitiveNiche = /\b(health|medical|medicine|legal|law|finance|financial|investment|politic|political)\b/u.test(nicheText);
  const aiPresented = ["ai", "ai-persona", "synthetic-persona", "avatar"].includes(String(presenter.mode || presenter.type || "").toLowerCase()) || presenter.aiPresented === true;
  const expertClaim = presentsAsExpert === true || presenter.presentsAsExpert === true || presenter.expertClaim === true;
  if (sensitiveNiche && aiPresented && expertClaim) return {ok: false, code: "SENSITIVE_NICHE_AI_EXPERT_REFUSED", reason: "AI-presented expert personas are not eligible for health, legal, financial, or political advice channels."};
  return {ok: true, sensitiveNiche, aiPresented, expertClaim};
}

function freshnessPolicyFor(context = {}) {
  if (context.freshnessPolicy) return context.freshnessPolicy;
  const root = context.root || process.cwd();
  const local = path.join(root, "build", "config", "channel_freshness_policy.json");
  return loadFreshnessPolicy({root: fs.existsSync(local) ? root : fileURLToPath(new URL("../../..", import.meta.url))});
}

function v3SemanticErrors(profile, context = {}) {
  const errors = [], policy = freshnessPolicyFor(context), policyCheck = validateFreshnessPolicy(policy);
  if (!policyCheck.ok) errors.push(error("/freshnessPolicy", "FRESHNESS_POLICY_INVALID", policyCheck.errors.join("; ")));
  const approval = profile.userApproval;
  if (!validApprovalDate(approval?.approvedAt)) errors.push(error("/userApproval/approvedAt", "INVALID_APPROVAL_DATE", "Approval date must be a valid calendar date"));
  if (approvalContentHash(approval?.statement, approval?.approvedAt) !== approval?.contentHash) errors.push(error("/userApproval/contentHash", "APPROVAL_HASH_MISMATCH", "Approval content hash does not match its verbatim statement and approval date"));
  if (profile.profileHash !== profileHash(profile)) errors.push(error("/profileHash", "PROFILE_HASH_MISMATCH", "Profile hash does not match its canonical contents"));
  if (profile.identityAnchors.length > 12 || new Set(profile.identityAnchors.map(row => row.id)).size !== profile.identityAnchors.length || profile.identityAnchors.some(row => !ANCHOR_KINDS.includes(row.kind))) {
    errors.push(error("/identityAnchors", "INVALID_IDENTITY_ANCHORS", "Identity anchors must be a small set of unique, reasoned channel identity rows"));
  }
  const kinds = new Set(profile.identityAnchors.map(row => row.kind));
  for (const required of ["channel-name", "palette", "typography", "editorial-standard", "channel-promise"]) if (!kinds.has(required)) errors.push(error("/identityAnchors", "MISSING_IDENTITY_ANCHOR", `Required identity anchor ${required} is missing`));
  const voice = profile.identityAnchors.find(row => row.kind === "narrator-voice");
  if (voice && (voice.value?.selectionSource !== "user" || !voice.value?.voiceId || voice.value.language !== "en-GB")) errors.push(error("/identityAnchors", "VOICE_SELECTION_INVALID", "Narrator voice anchors must preserve the explicit user choice and en-GB"));
  for (const dimension of menuDimensions) {
    const rows = profile.formatMenu?.[dimension] || [], ids = new Set();
    for (const [index, row] of rows.entries()) {
      if (ids.has(row.id)) errors.push(error(`/formatMenu/${dimension}/${index}/id`, "DUPLICATE_MENU_ENTRY", `Format menu ${dimension} contains duplicate ${row.id}`));
      ids.add(row.id);
      if (Object.hasOwn(row, "minCount") || Object.hasOwn(row, "mustUse") || Object.hasOwn(row, "preferredTreatmentIds")) errors.push(error(`/formatMenu/${dimension}/${index}`, "STATIC_FORMAT_MANDATE", "V3 format menu entries cannot require per-trigger counts or carry static preferred treatment lists"));
      if (dimension === "treatmentFamilies" && context.registrySnapshot) for (const id of row.treatmentIds || []) if (!registryRows(context.registrySnapshot)?.has(id)) errors.push(error(`/formatMenu/${dimension}/${index}/treatmentIds`, "UNKNOWN_TREATMENT", `Unknown treatment ${id}`));
    }
  }
  const avoids = profile.guardrails.avoids || [];
  const avoidedTreatments = new Set(avoids.flatMap(row => row.treatmentIds || []));
  for (const [index, avoid] of avoids.entries()) {
    if (avoid.evidenceRefs.some(ref => !profile.competitorEvidenceRefs.includes(ref))) errors.push(error(`/guardrails/avoids/${index}/evidenceRefs`, "UNKNOWN_EVIDENCE_REF", "Guardrail evidence reference is not bound by the profile"));
    for (const [menuIndex, entry] of profile.formatMenu.treatmentFamilies.entries()) if ((entry.treatmentIds || []).some(id => (avoid.treatmentIds || []).includes(id))) errors.push(error(`/formatMenu/treatmentFamilies/${menuIndex}/treatmentIds`, "GUARDRAIL_MENU_OVERLAP", `Treatment family ${entry.id} includes treatment IDs held by a channel guardrail`));
  }
  if (context.registrySnapshot && profile.registrySnapshotHash !== hashTreatmentRegistrySnapshot(context.registrySnapshot)) errors.push(error("/registrySnapshotHash", "REGISTRY_SNAPSHOT_MISMATCH", "V3 profile is not bound to the current capability snapshot"));
  if (context.proposal && (profile.proposalId !== context.proposal.proposalId || profile.channelId !== context.proposal.channelId || profile.evidencePackageId !== context.proposal.evidencePackageId)) errors.push(error("/proposalId", "PROPOSAL_MISMATCH", "V3 profile identity does not match its current proposal"));
  return errors;
}

/** Convert the approved V2 rules into optional weighted menu entries and reasoned guardrails. */
export function migrateChannelProfileV2(profile, {identityAnchors = null, identityProfile = null, narrationProfile = null, freshnessPolicy = null, root = process.cwd()} = {}) {
  if (profile?.schemaVersion !== "ChannelProfileV2") throw Object.assign(new Error("migration requires an approved ChannelProfileV2"), {code: "PROFILE_MIGRATION_INVALID"});
  const schemaErrors = validateJsonSchema(profile, schemaV2);
  if (schemaErrors.length) throw Object.assign(new Error(`ChannelProfileV2 is malformed: ${schemaErrors.join("; ")}`), {code: "PROFILE_MIGRATION_INVALID"});
  const anchors = identityAnchors || deriveIdentityAnchors(identityProfile || {channel_id: profile.channelId, channel_name: profile.channelId, primary_niche: profile.channelId, format: profile.channelId, look_hints: {palette: {brand: "source-profile"}, typography: {brand: "source-profile"}}}, {narrationProfile, audioPolicyRef: profile.audioPolicyRef || null});
  const menu = formatMenuFromProfileSource(profile);
  const forbiddenIds = new Set((profile.forbiddenRules || []).flatMap(row => row.treatmentIds || []));
  for (const row of menu.treatmentFamilies) row.treatmentIds = (row.treatmentIds || []).filter(id => !forbiddenIds.has(id));
  const {essentialRules, optionalRules, forbiddenRules, ...rest} = profile;
  const migrated = {...rest, schemaVersion: "ChannelProfileV3", version: 3, identityAnchors: structuredClone(anchors), formatMenu: menu,
    guardrails: {globalLimits: structuredClone(profile.globalLimits), avoids: (forbiddenRules || []).map(row => ({id: row.ruleId, reason: row.reason, evidenceRefs: [...row.evidenceRefs], treatmentIds: [...(row.treatmentIds || [])]})),
      editorialStandards: anchors.filter(row => row.kind === "editorial-standard").map(row => String(row.reason))}};
  migrated.profileHash = profileHash(migrated);
  const checked = validateChannelProfile(migrated, {freshnessPolicy: freshnessPolicy || freshnessPolicyFor({root})});
  if (!checked.ok) throw Object.assign(new Error(checked.errors.map(row => row.message).join("; ")), {code: checked.errors[0]?.code || "PROFILE_MIGRATION_INVALID", details: checked.errors});
  return migrated;
}

/** Channel sync calls this over every approved profile using the policy files being synchronized. */
export function validateChannelProfilesAtSync({root = process.cwd(), freshnessPolicy = null} = {}) {
  const config = JSON.parse(fs.readFileSync(path.join(root, PROFILE_CONFIG), "utf8"));
  if (config.schemaVersion !== 1 || !config.profiles || typeof config.profiles !== "object" || Array.isArray(config.profiles)) throw new Error("channel_profiles.json is malformed");
  const results = Object.entries(config.profiles).map(([profileId, profile]) => {
    if (profile?.schemaVersion !== "ChannelProfileV3") return {profileId, ok: false, errors: [error("/schemaVersion", "PROFILE_MIGRATION_REQUIRED", "Channel sync requires ChannelProfileV3; migrate this approved profile through the engine tool")]};
    const result = validateChannelProfile(profile, {root, freshnessPolicy});
    return {profileId, ...result};
  });
  const failures = results.filter(row => !row.ok);
  return {ok: failures.length === 0, results, errors: failures.flatMap(row => row.errors.map(issue => ({profileId: row.profileId, ...issue})))};
}

export function validateChannelProfile(profile, context = {}) {
  const schema = profile?.schemaVersion === "ChannelProfileV3" ? schemaV3 : schemaV2;
  const errors = validateJsonSchema(profile, schema).map(message => error(message.split(":")[0], "INVALID_PROFILE", message));
  if (errors.length) return {ok: false, errors};
  if (profile.schemaVersion === "ChannelProfileV3") {
    errors.push(...v3SemanticErrors(profile, context));
    return {ok: errors.length === 0, errors};
  }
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

export function approveChannelProfile({proposal, userApproval, registrySnapshot, root = process.cwd(), identityAnchors = null, identityProfile = null, narrationProfile = null, freshnessPolicy = null} = {}) {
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
  const menu = formatMenuFromProposal(proposal);
  const forbiddenIds = new Set((proposal.visualSignature.forbiddenRules || []).flatMap(row => row.treatmentIds || []));
  const overlap = menu.treatmentFamilies.flatMap(row => (row.treatmentIds || []).filter(id => forbiddenIds.has(id)));
  if (overlap.length) throw Object.assign(new Error(`A channel guardrail excludes an observed menu treatment: ${[...new Set(overlap)].join(", ")}`), {code: "FORBIDDEN_OVERLAP"});
  const anchors = identityAnchors || (identityProfile ? deriveIdentityAnchors(identityProfile, {narrationProfile, audioPolicyRef: proposal.audioPolicyRef || null}) : deriveIdentityAnchors({
    channel_id: proposal.channelId, channel_name: proposal.channelId, primary_niche: proposal.channelId, format: proposal.channelId,
    look_hints: {palette: {brand: proposal.channelId}, typography: {brand: proposal.channelId}},
  }, {audioPolicyRef: proposal.audioPolicyRef || null}));
  const qualifiedTreatmentIds = new Set(menu.treatmentFamilies.flatMap(row => row.treatmentIds || []).filter(id => rows.get(id)?.status === "qualified"));
  const qualificationRefs = [...new Set([...qualifiedTreatmentIds].flatMap(id => rows.get(id)?.qualificationRefs || []))].sort(lexical);
  const forbiddenRules = proposal.visualSignature.forbiddenRules || [];
  const profile = {
    schemaVersion: "ChannelProfileV3", profileId: proposal.channelId, version: 3, status: "APPROVED",
    proposalId: proposal.proposalId, channelId: proposal.channelId, evidencePackageId: proposal.evidencePackageId,
    competitorEvidenceRefs: [...proposal.evidenceRefs], userApproval: approval, profileHash: "",
    registrySnapshotHash: proposal.registrySnapshotHash, qualificationRefs,
    rightsPolicy: {default: "commercial-editorial-cleared", unknownRights: "BLOCK"},
    fallbackPolicy: {maxDepth: proposal.fallbackPolicy.maxDepth, allowCrossFamily: true, terminalAction: proposal.fallbackPolicy.terminalAction},
    globalLimits: proposal.visualSignature.globalLimits,
    treatmentStyle: {familyWeights: {}},
    identityAnchors: anchors,
    formatMenu: menu,
    guardrails: {globalLimits: structuredClone(proposal.visualSignature.globalLimits),
      avoids: forbiddenRules.map(row => ({id: row.ruleId, reason: row.reason, evidenceRefs: [...row.evidenceRefs], treatmentIds: [...(row.treatmentIds || [])]})),
      editorialStandards: anchors.filter(row => row.kind === "editorial-standard").map(row => String(row.reason))},
    ...(proposal.audioPolicyRef ? {audioPolicyRef: structuredClone(proposal.audioPolicyRef), audioPolicyHash: proposal.audioPolicyHash || `sha256:${proposal.audioPolicyRef.sha256}`} : {}),
  };
  profile.profileHash = profileHash(profile);
  const result = validateChannelProfile(profile, {proposal, registrySnapshot, root, freshnessPolicy: freshnessPolicy || freshnessPolicyFor({root})});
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
  if (!validateChannelProfile(profile, {proposal, registrySnapshot, root}).ok) throw new Error("Only a currently validated approved profile may be persisted");
  const next = {...config, profiles: {...config.profiles, [profile.profileId]: profile}};
  const temporary = `${configPath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, {flag: "wx"});
  try { fs.renameSync(temporary, configPath); }
  catch (error) { fs.rmSync(temporary, {force: true}); throw error; }
  return configPath;
}
