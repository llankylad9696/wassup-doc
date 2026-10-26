import crypto from "node:crypto";
import fs from "node:fs";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {validateChannelEvidence} from "./channel_evidence_collector.mjs";

const schema = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../schemas/ChannelProfileProposalV1.schema.json", import.meta.url)), "utf8"));
const lexical = (a, b) => String(a).localeCompare(String(b), "en");
const median = values => { if (!values.length) return null; const sorted = [...values].sort((a, b) => a - b); const middle = Math.floor(sorted.length / 2); return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2; };
const roundedUpMedian = values => { const value = median(values); return value === null ? null : Math.ceil(value); };
const uniqueSorted = values => [...new Set(values)].sort(lexical);
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort(lexical).map(key => [key, stable(value[key])])) : value;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(stable(value))).digest("hex");
const asError = (path, code, message) => ({path, code, message});

const MENU_DEFAULTS = Object.freeze({
  structureArchetypes: ["chronological-build", "investigation", "failure-autopsy", "versus", "scale-tour", "single-number-spine"],
  hookTypes: ["present-day-stake", "mystery-question", "human-story", "scale-shock", "reversal"],
  chapterOpenerFamilies: ["question", "artifact-reveal", "visual-scale", "contradiction", "source-context", "consequence"],
  musicCueFamilies: ["restrained-tension", "discovery", "scale", "reflection", "quiet-evidence"],
  thumbnailCompositionClasses: ["object-hero", "contrast-versus", "text-led-curiosity", "scale-in-context", "map-locator", "mechanism-cutaway", "source-document", "human-scale", "before-after", "single-stat", "route-perspective", "structural-silhouette"],
  titleFormulas: ["consequence-question", "scale-contrast", "hidden-system", "failure-mechanism", "single-number", "how-it-works"],
});

const menuDefaults = values => values.map(id => ({id, weight: 50, evidenceRefs: [], basis: "engine format option; available for editorial selection, not a usage mandate"}));

/** Convert observed competitor signals into weighted menu options; no trigger count becomes a requirement. */
export function formatMenuFromProfileSource(source = {}) {
  const proposalRules = source.visualSignature || {};
  const v2Rules = {essentialRules: source.essentialRules || [], optionalRules: source.optionalRules || []};
  const observedRules = [...(proposalRules.essentialRules || []), ...(proposalRules.optionalRules || []), ...(v2Rules.essentialRules || []), ...(v2Rules.optionalRules || [])];
  const treatmentGroups = new Map();
  for (const rule of observedRules) {
    const family = String(rule.treatmentFamily || "").trim();
    if (!family) continue;
    const evidenceRefs = uniqueSorted(rule.evidenceRefs || []);
    const treatmentIds = uniqueSorted([...(rule.candidateTreatmentIds || []), ...(rule.fallbackTreatmentIds || []), ...(rule.preferredTreatmentIds || [])]);
    const weight = Math.max(0, Math.min(100, Number.isFinite(rule.weight) ? rule.weight : Math.round(40 + Math.min(5, evidenceRefs.length) * 10)));
    const prior = treatmentGroups.get(family) || {id: family, weight: 0, evidenceRefs: new Set(), treatmentIds: new Set(), observations: 0};
    prior.weight += weight;
    prior.observations++;
    evidenceRefs.forEach(value => prior.evidenceRefs.add(value));
    treatmentIds.forEach(value => prior.treatmentIds.add(value));
    treatmentGroups.set(family, prior);
  }
  const treatmentFamilies = [...treatmentGroups.values()].map(row => ({id: row.id, weight: Math.round(row.weight / row.observations),
    evidenceRefs: [...row.evidenceRefs].sort(lexical), treatmentIds: [...row.treatmentIds].sort(lexical),
    basis: `weighted from ${row.evidenceRefs.size} competitor evidence reference(s); selectable guidance only`})).sort((a, b) => lexical(a.id, b.id));
  if (!treatmentFamilies.length) treatmentFamilies.push({id: "evidence-explainer", weight: 50, evidenceRefs: [], treatmentIds: [], basis: "engine fallback menu option; no competitor treatment evidence was supplied"});
  return {
    structureArchetypes: menuDefaults(MENU_DEFAULTS.structureArchetypes),
    hookTypes: menuDefaults(MENU_DEFAULTS.hookTypes),
    chapterOpenerFamilies: menuDefaults(MENU_DEFAULTS.chapterOpenerFamilies),
    treatmentFamilies,
    musicCueFamilies: menuDefaults(MENU_DEFAULTS.musicCueFamilies),
    thumbnailCompositionClasses: menuDefaults(MENU_DEFAULTS.thumbnailCompositionClasses),
    titleFormulas: menuDefaults(MENU_DEFAULTS.titleFormulas),
  };
}

export function formatMenuFromProposal(proposal) { return formatMenuFromProfileSource(proposal); }

export class ChannelProfileProposalError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = "ChannelProfileProposalError"; this.code = code; this.details = details; }
}

export function approvedTreatmentProjection(snapshot) {
  if (!snapshot || snapshot.schemaVersion !== "CapabilitySnapshotV1" || !Array.isArray(snapshot.treatments)) {
    throw new ChannelProfileProposalError("INVALID_REGISTRY", "Invalid CapabilitySnapshotV1");
  }
  // engineCommit binds this run's executable engine; approval binds the treatment and
  // qualification projection. Keeping them separate lets the approved profile remain stable
  // across engine commits while preserving every enabled/qualified/blocked disposition.
  return {
    schemaVersion: snapshot.schemaVersion,
    registryHash: snapshot.registryHash,
    profileId: snapshot.profileId,
    treatments: snapshot.treatments,
  };
}

export function hashTreatmentRegistrySnapshot(registry) { return digest(approvedTreatmentProjection(registry)); }

function registryRows(registrySnapshot) {
  const fields = ["schemaVersion", "registryHash", "engineCommit", "profileId", "treatments"];
  if (!registrySnapshot || registrySnapshot.schemaVersion !== "CapabilitySnapshotV1" || Object.keys(registrySnapshot).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(registrySnapshot, key)) ||
    !/^[a-f0-9]{64}$/u.test(registrySnapshot.registryHash || "") || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(registrySnapshot.engineCommit || "") ||
    typeof registrySnapshot.profileId !== "string" || !registrySnapshot.profileId.trim() || !Array.isArray(registrySnapshot.treatments) || !registrySnapshot.treatments.length) {
    throw new ChannelProfileProposalError("INVALID_REGISTRY", "Invalid CapabilitySnapshotV1");
  }
  const rows = new Map();
  for (const row of registrySnapshot.treatments) {
    const treatmentFields = ["id", "status", "qualificationRefs", "requiredDataKinds", "rendererDependencies", "fallbackTreatmentIds"];
    if (!row || Object.keys(row).some(key => !treatmentFields.includes(key)) || treatmentFields.some(key => !Object.hasOwn(row, key)) ||
      typeof row.id !== "string" || !row.id.trim() || rows.has(row.id) || !["enabled", "qualified", "blocked", "deprecated"].includes(row.status) ||
      !Array.isArray(row.qualificationRefs) || row.qualificationRefs.some(ref => !/^[a-f0-9]{64}$/u.test(ref)) || new Set(row.qualificationRefs).size !== row.qualificationRefs.length ||
      !(row.requiredDataKinds === null || Array.isArray(row.requiredDataKinds) && row.requiredDataKinds.every(kind => typeof kind === "string" && kind.trim()) && new Set(row.requiredDataKinds).size === row.requiredDataKinds.length) ||
      !(row.rendererDependencies === null || Array.isArray(row.rendererDependencies) && row.rendererDependencies.every(dep => dep && Object.keys(dep).length === 2 && Object.hasOwn(dep, "rendererId") && Object.hasOwn(dep, "manifestHash") && typeof dep.rendererId === "string" && dep.rendererId.trim() && /^[a-f0-9]{64}$/u.test(dep.manifestHash))) ||
      row.status === "qualified" && (!row.qualificationRefs.length || row.requiredDataKinds === null || row.rendererDependencies === null) ||
      !Array.isArray(row.fallbackTreatmentIds) || row.fallbackTreatmentIds.some(id => typeof id !== "string" || !id.trim())) {
      throw new ChannelProfileProposalError("INVALID_REGISTRY", "Invalid or duplicate capability snapshot treatment row");
    }
    rows.set(row.id, row);
  }
  return rows;
}

function assertKnownIds(ids, rows, path = "") {
  for (const id of ids) if (!rows.has(id)) throw new ChannelProfileProposalError("UNSUPPORTED_EVIDENCE", `Unknown treatment ID: ${id}`, {path, treatmentId: id});
}

function qualifiedEnabled(id, rows) {
  const row = rows.get(id);
  return row?.status === "qualified";
}

function validatePolicy(policy) {
  const fraction = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
  return policy && policy.schemaVersion === 1 && Number.isInteger(policy.essentialMinDistinctSources) && policy.essentialMinDistinctSources > 0 &&
    fraction(policy.essentialMinConfidence) && fraction(policy.essentialMinSupport) && fraction(policy.optionalMinConfidence) &&
    Number.isInteger(policy.forbiddenMinDistinctSources) && policy.forbiddenMinDistinctSources > 0 && fraction(policy.forbiddenMinConfidence) &&
    Number.isInteger(policy.defaultMinSpacingMs) && policy.defaultMinSpacingMs >= 0 &&
    Number.isInteger(policy.defaultMaxOverlayCountPerMinute) && policy.defaultMaxOverlayCountPerMinute > 0 &&
    policy.maxFallbackDepth === 2 && policy.requireQualifiedEssential === true &&
    policy.qualificationStatusField === "qualificationStatus" && policy.qualifiedValue === "QUALIFIED" &&
    policy.proposalStatus === "PROPOSED" && policy.competitorMediaImported === false;
}

function signalKey(group) { return [group.treatmentFamily, group.event, group.candidateIds.join(","), group.dataKinds.join(",")].join("|"); }

function groupSignals(evidence) {
  const groups = new Map();
  for (const observation of evidence.observations) {
    const s = observation.signal;
    const candidateIds = uniqueSorted(s.treatmentIds);
    const dataKinds = uniqueSorted(s.requiredDataKinds);
    const key = signalKey({treatmentFamily: s.treatmentFamily, event: s.trigger.event, candidateIds, dataKinds});
    if (!groups.has(key)) groups.set(key, {key, polarity: s.polarity, treatmentFamily: s.treatmentFamily, event: s.trigger.event, candidateIds, dataKinds, observations: []});
    const group = groups.get(key);
    if (group.polarity !== s.polarity) throw new ChannelProfileProposalError("UNSUPPORTED_EVIDENCE", `Conflicting signal polarity in group ${key}`);
    group.observations.push(observation);
  }
  return [...groups.values()].sort((a, b) => lexical(a.key, b.key)).map(group => {
    group.observations.sort((a, b) => lexical(a.observationId, b.observationId));
    group.fallbackIds = uniqueSorted(group.observations.flatMap(row => row.signal.fallbackTreatmentIds));
    group.evidenceRefs = uniqueSorted(group.observations.map(row => row.observationId));
    group.sourceRefs = uniqueSorted(group.observations.flatMap(row => row.sourceRefIds));
    group.confidence = median(group.observations.map(row => row.confidence));
    group.support = median(group.observations.map(row => row.signal.supportScore));
    group.trigger = {event: group.event, requiredFields: uniqueSorted(group.observations.flatMap(row => row.signal.trigger.requiredFields))};
    group.minDurationMs = roundedUpMedian(group.observations.map(row => row.signal.minDurationMs));
    group.medianSpacingMs = roundedUpMedian(group.observations.filter(row => row.signal.medianSpacingMs !== null).map(row => row.signal.medianSpacingMs));
    group.observedCount = Math.max(...group.observations.map(row => row.signal.observedCount));
    const cooldowns = uniqueSorted(group.observations.map(row => row.signal.cooldownGroup));
    if (cooldowns.length !== 1) throw new ChannelProfileProposalError("UNSUPPORTED_EVIDENCE", `Conflicting cooldown groups in signal group ${group.key}`);
    group.cooldownGroup = cooldowns[0];
    return group;
  });
}

function proposalErrors(proposal, {evidence, registrySnapshot, policy} = {}) {
  const errors = validateJsonSchema(proposal, schema).map(message => asError(message.split(":")[0], "INVALID_PROPOSAL", message));
  if (!registrySnapshot || !evidence || !policy) {
    errors.push(asError("/context", "MISSING_FIELD", "Current evidence, capability snapshot, and policy are required for proposal validation"));
    return errors;
  }
  if (!validatePolicy(policy)) errors.push(asError("/policy", "INVALID_POLICY", "Proposal policy is missing required thresholds or violates the proposal-only capability policy"));
  const evidenceValidation = validateChannelEvidence(evidence);
  if (!evidenceValidation.ok) errors.push(...evidenceValidation.errors.map(row => asError(row.path, row.code, row.message)));
  if (proposal?.channelId !== evidence?.channelId) errors.push(asError("/channelId", "INVALID_PROPOSAL", "Proposal channelId does not match evidence"));
  if (proposal?.evidencePackageId !== evidence?.evidencePackageId) errors.push(asError("/evidencePackageId", "INVALID_PROPOSAL", "Proposal evidencePackageId does not match evidence"));
  if (proposal?.registrySnapshotHash !== hashTreatmentRegistrySnapshot(registrySnapshot)) errors.push(asError("/registrySnapshotHash", "REGISTRY_SNAPSHOT_MISMATCH", "Proposal registry snapshot does not match the supplied capability snapshot"));
  const observationIds = new Set((evidence?.observations || []).map(row => row.observationId));
  for (const [index, ref] of (proposal?.evidenceRefs || []).entries()) if (!observationIds.has(ref)) errors.push(asError(`/evidenceRefs/${index}`, "INVALID_PROPOSAL", `Unknown evidence observation ${ref}`));
  let rows;
  try { rows = registryRows(registrySnapshot); }
  catch (error) { errors.push(asError("/registrySnapshot", "INVALID_REGISTRY", error.message)); return errors; }
  for (const [kind, rules] of [["essential", proposal?.visualSignature?.essentialRules || []], ["optional", proposal?.visualSignature?.optionalRules || []], ["forbidden", proposal?.visualSignature?.forbiddenRules || []]]) {
    for (const [index, rule] of rules.entries()) {
      for (const [refIndex, ref] of (rule.evidenceRefs || []).entries()) if (!observationIds.has(ref)) errors.push(asError(`/visualSignature/${kind}Rules/${index}/evidenceRefs/${refIndex}`, "INVALID_PROPOSAL", `Unknown evidence observation ${ref}`));
      const ids = kind === "forbidden" ? (rule.treatmentIds || []) : [...(rule.candidateTreatmentIds || []), ...(rule.fallbackTreatmentIds || [])];
      for (const id of ids) if (!rows.has(id)) errors.push(asError(`/visualSignature/${kind}Rules/${index}`, "UNSUPPORTED_EVIDENCE", `Unknown treatment ID ${id}`));
      if (kind === "essential") {
        const pending = ids.filter(id => rows.has(id) && !qualifiedEnabled(id, rows));
        const represented = pending.every(id => (proposal?.blockedSignals || []).some(block => block.reason === "CAPABILITY_UNAVAILABLE" && block.treatmentIds.includes(id) && block.evidenceRefs.some(ref => (rule.evidenceRefs || []).includes(ref))));
        if (!(rule.candidateTreatmentIds?.length) || !(rule.fallbackTreatmentIds?.length) || rule.fallbackTreatmentIds.length > 2 ||
            pending.length && (rule.qualificationRequired !== true || !represented)) {
          errors.push(asError(`/visualSignature/essentialRules/${index}`, "CAPABILITY_UNAVAILABLE", "An unqualified essential treatment must remain in the rule and be explicitly represented as requiring qualification"));
        }
      }
    }
  }
  for (const [index, block] of (proposal?.blockedSignals || []).entries()) {
    for (const [refIndex, ref] of (block.evidenceRefs || []).entries()) if (!observationIds.has(ref)) errors.push(asError(`/blockedSignals/${index}/evidenceRefs/${refIndex}`, "INVALID_PROPOSAL", `Unknown evidence observation ${ref}`));
    for (const id of block.treatmentIds || []) if (!rows.has(id)) errors.push(asError(`/blockedSignals/${index}/treatmentIds`, "UNSUPPORTED_EVIDENCE", `Unknown treatment ID ${id}`));
  }
  return errors;
}

export function validateChannelProfileProposal(proposal, context = {}) {
  const errors = proposalErrors(proposal, context);
  return errors.length ? {ok: false, errors} : {ok: true, value: proposal};
}

export function buildChannelProfileProposal({evidence, registrySnapshot, policy}) {
  const evidenceResult = validateChannelEvidence(evidence);
  if (!evidenceResult.ok) throw new ChannelProfileProposalError("UNSUPPORTED_EVIDENCE", "Channel evidence is invalid or unsupported", {errors: evidenceResult.errors});
  if (!validatePolicy(policy)) throw new ChannelProfileProposalError("INVALID_POLICY", "A valid channel profile proposal policy v1 is required");
  const rows = registryRows(registrySnapshot);
  const actualSnapshotHash = hashTreatmentRegistrySnapshot(registrySnapshot);
  const groups = groupSignals(evidence);
  for (const group of groups) assertKnownIds([...group.candidateIds, ...group.fallbackIds], rows, group.key);
  const essentialRules = [], optionalRules = [], forbiddenRules = [], blockedSignals = [];
  for (const group of groups) {
    const distinctSources = group.sourceRefs.length;
    if (group.polarity === "negative") {
      if (distinctSources >= policy.forbiddenMinDistinctSources && group.confidence >= policy.forbiddenMinConfidence) {
        if (!group.candidateIds.length) throw new ChannelProfileProposalError("UNSUPPORTED_EVIDENCE", `Forbidden signal ${group.key} has no treatment IDs`);
        forbiddenRules.push({ruleId: `forbidden-${digest(group.key).slice(0, 12)}`, scope: "trigger", trigger: group.trigger, treatmentFamily: group.treatmentFamily, treatmentIds: group.candidateIds, evidenceRefs: group.evidenceRefs, reason: "Repeated high-confidence negative signal"});
      }
      continue;
    }
    const essential = distinctSources >= policy.essentialMinDistinctSources && group.confidence >= policy.essentialMinConfidence && group.support >= policy.essentialMinSupport;
    const optional = !essential && group.confidence >= policy.optionalMinConfidence;
    if (!essential && !optional) continue;
    if (!group.candidateIds.length || !group.fallbackIds.length) {
      if (essential) throw new ChannelProfileProposalError("CAPABILITY_UNAVAILABLE", `Essential signal ${group.key} requires candidate and fallback treatments`);
      blockedSignals.push({signalKey: group.key, evidenceRefs: group.evidenceRefs, reason: "NO_COVERAGE", treatmentIds: group.candidateIds});
      continue;
    }
    const requestedIds = [...new Set([...group.candidateIds, ...group.fallbackIds])];
    const pendingIds = requestedIds.filter(id => !qualifiedEnabled(id, rows));
    const unsupportedCapability = pendingIds.length > 0;
    if (essential && unsupportedCapability) {
      blockedSignals.push({signalKey: group.key, evidenceRefs: group.evidenceRefs, reason: "CAPABILITY_UNAVAILABLE", treatmentIds: pendingIds});
    }
    if (optional && unsupportedCapability) {
      blockedSignals.push({signalKey: group.key, evidenceRefs: group.evidenceRefs, reason: "CAPABILITY_UNAVAILABLE", treatmentIds: requestedIds});
      continue;
    }
    const spacing = group.medianSpacingMs ?? policy.defaultMinSpacingMs;
    const rule = {ruleId: `${essential ? "essential" : "optional"}-${digest(group.key).slice(0, 12)}`, scope: group.treatmentFamily === "3d-cutaway" ? "chapter" : "trigger", trigger: group.trigger, treatmentFamily: group.treatmentFamily,
      candidateTreatmentIds: group.candidateIds, fallbackTreatmentIds: group.fallbackIds, minCount: 1, maxCount: essential ? 3 : group.observedCount,
      minSpacingMs: spacing, maxSpacingMs: null, minDurationMs: group.minDurationMs, cooldownGroup: group.cooldownGroup, requiredDataKinds: group.dataKinds,
      evidenceRefs: group.evidenceRefs, mustBeMeaningful: true, qualificationRequired: essential};
    (essential ? essentialRules : optionalRules).push(rule);
  }
  const evidenceRefs = uniqueSorted(evidence.observations.map(row => row.observationId));
  const generatedAt = evidence.collectedAt;
  const builderVersion = policy.builderVersion || "channel-profile-builder-v1";
  const proposal = {schemaVersion: "ChannelProfileProposalV1", proposalId: `cpp-${digest({channelId: evidence.channelId, evidencePackageId: evidence.evidencePackageId, registrySnapshotHash: actualSnapshotHash, generatedAt, builderVersion, evidenceRefs}).slice(0, 24)}`,
    channelId: evidence.channelId, status: "PROPOSED", builderVersion, generatedAt, registrySnapshotHash: actualSnapshotHash, evidencePackageId: evidence.evidencePackageId, evidenceRefs,
    visualSignature: {essentialRules, optionalRules, forbiddenRules, globalLimits: {maxSimultaneousTreatments: 1, maxOverlayCountPerMinute: policy.defaultMaxOverlayCountPerMinute, defaultMinSpacingMs: policy.defaultMinSpacingMs}},
    fallbackPolicy: {maxDepth: 2, allowCrossFamily: false, terminalAction: "BLOCKED"}, blockedSignals};
  const validation = validateChannelProfileProposal(proposal, {evidence, registrySnapshot, policy});
  if (!validation.ok) {
    const failure = validation.errors.find(error => error.code === "CAPABILITY_UNAVAILABLE") || validation.errors[0];
    throw new ChannelProfileProposalError(failure.code === "CAPABILITY_UNAVAILABLE" ? failure.code : "INVALID_PROPOSAL", failure.message, {errors: validation.errors});
  }
  return proposal;
}
