import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {DatabaseSync} from "node:sqlite";
import {intentSignature, ledgerPath} from "../build/tools/lib/media_review_ledger.mjs";
import {assessS15StoredVerdict} from "../build/tools/lib/s15_exact_review_scope.mjs";
import {temporalStoredEvidenceAdmissible} from "../build/tools/lib/s15_temporal_provenance.mjs";
import {isS15VerifierEdgeExcluded} from "../build/tools/lib/s15_verifier_exclusions.mjs";
import {geminiLiveLaneState, GEMINI_LIVE_MODEL} from "../build/tools/lib/gemini_live_client.mjs";
import {GEMINI_LIVE_TEMPORAL_CONTRACT} from "../build/tools/lib/gemini_live_temporal.mjs";

const root = process.cwd();
const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const isSha = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const rel = value => String(value || "").replaceAll("\\", "/");
// The repaired supervisor binds the live exact recovery to the successor manifest.  The older
// continuation manifest is historical and must never be used to reconstruct a provider frontier.
const manifestRel = "assets/history/_review/typed_review_gap_recovery.successor.json";
const frontierMarkerRel = "assets/history/_review/typed_frontier_review.json";
const frontierExpansionRel = "assets/history/_review/frontier_expansion.json";
const actionRecoveryRel = "assets/history/_review/action_window_recovery.json";
const candidatesRel = "assets/history/_review/candidates.json";
const selectionsRel = "assets/history/_review/selections.json";
const manifest = read(manifestRel);
const frontierMarker = read(frontierMarkerRel);
const frontierExpansion = read(frontierExpansionRel);
const actionRecovery = read(actionRecoveryRel);
const candidates = read(candidatesRel);
const selections = read(selectionsRel);
const catalog = read("build/runtime/maintenance/omniroute_catalog.json");
const temporalQualification = read("build/runtime/maintenance/gemini_flash_temporal_capabilities.json");
const imageContractSha256 = String(selections.reviewContractSha256 || "");
const temporalContract = String(temporalQualification.models?.["gemini-3.5-flash-lite"]?.contract || "s15-temporal-fallback-v1");
const mediaMetricsPath = path.join(root, "build", "analytics", "media_review_metrics.jsonl");
const latestFlashLiteMetric = (() => {
  if (!fs.existsSync(mediaMetricsPath)) return null;
  const lines = fs.readFileSync(mediaMetricsPath, "utf8").split(/\r?\n/).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const row = JSON.parse(lines[index]);
      if (row?.episode !== manifest.episode || row?.batchHash !== manifest.batchHash) continue;
      if (!Object.keys(row.providerModelDistribution || {}).some(key => /gemini\/gemini-3\.5-flash-lite$/i.test(key))) continue;
      if (Number(row.providerRequestAttempts || 0) <= 0) continue;
      return row;
    } catch { /* ignore an incomplete tail line */ }
  }
  return null;
})();
const temporalCircuitState = (() => {
  try {
    const state = read("build/runtime/provider_rate_limit_state.json");
    const key = "gemini/project-model-endpoint/*/gemini-3.5-flash-lite/s15-temporal-frame-contract";
    const observations = Array.isArray(state.observations) ? state.observations : Object.values(state.observations || {});
    return state.dispatches?.[key]
      || state.reservations?.[key]
      || observations.reverse().find(row => row?.provider === "gemini" && row?.model === "gemini-3.5-flash-lite" && row?.endpoint === "s15-temporal-frame-contract")
      || null;
  } catch { return null; }
})();
// Successful transport with zero admissible evidence is a contract-health circuit, not a quota
// cooldown. Keep the exact Flash-Lite temporal lane closed, but do not let a temporal observation
// poison the independent image-semantic capability.  The old summary keyed this off a generic
// media metric (and even gatewaySchemaAdmitted, which is necessarily zero for the direct adapter),
// thereby closing image work whenever the temporal lane produced an inadmissible result.
const flashLiteTemporalContractUnhealthy = Boolean(
  temporalCircuitState?.source === "temporal-contract-admissibility-circuit"
);
// Native Gemini Live is a separate, already-qualified temporal contract.  It may be selected
// even while Flash-Lite's exact frame contract is circuited.  This is read-only capability state:
// it never mints transmission authority and it never treats OmniRoute's unqualified Live catalog
// row as an acceptable substitute.
const liveLane = geminiLiveLaneState(root, {episode: manifest.episode, purpose: "candidate-review"});
const liveDirectQualified = Boolean(liveLane.qualified);
const routeFingerprint = ({capability, provider, model, contract, qualification = ""}) => crypto.createHash("sha256").update(JSON.stringify({schemaVersion: 1, capability, provider, model, contract, qualification})).digest("hex");
const catalogIds = new Set((catalog.models || []).map(row => typeof row === "string" ? row : row?.id).filter(Boolean));
// The successor manifest is a recovery DAG, not the provider frontier.  A failed exact
// continuation may append historical/diagnostic queues to that manifest; using those queues here
// would silently widen the next dispatch summary (observed: 8 temporal units became 15 mixed
// units).  Reconstruct only from the sealed marker plus its two exact pair sources, then use a
// matching successor row only for immutable artifact/rubric metadata.  No successor-only name may
// enter this summary.
if (frontierMarker.schemaVersion !== 1 || frontierMarker.mode !== "frontier" || frontierMarker.episode !== manifest.episode || frontierMarker.batchHash !== manifest.batchHash || frontierMarker.recoveryId !== manifest.recoveryId || frontierMarker.frontierDigest !== manifest.frontierDigest || !Array.isArray(frontierMarker.names)) {
  throw new Error("typed frontier marker is absent, foreign, or does not match the exact successor identity");
}
if (frontierExpansion.schemaVersion !== 1 || frontierExpansion.batchHash !== manifest.batchHash || !Array.isArray(frontierExpansion.pairs) || actionRecovery.schemaVersion !== 1 || actionRecovery.batchHash !== manifest.batchHash || !Array.isArray(actionRecovery.rows)) {
  throw new Error("exact S15 pair sources are absent, foreign, or malformed");
}
const exactNames = new Set(frontierMarker.names.map(String));
const manifestRowsByName = new Map(["ambiguousReview", "actionWindow"].flatMap(queue => (manifest.queues?.[queue] || []).map(row => [String(row.allocationId || row.name), {...row, queue}])));
const exactCandidateIdsByName = new Map();
const exactActionRowsByName = new Map();
const addExactCandidate = (name, candidateId) => {
  if (!exactNames.has(name) || !candidateId) return;
  const ids = exactCandidateIdsByName.get(name) || [];
  if (!ids.includes(String(candidateId))) ids.push(String(candidateId));
  exactCandidateIdsByName.set(name, ids);
};
for (const pair of frontierExpansion.pairs) addExactCandidate(String(pair?.name || ""), pair?.candidateId);
for (const row of actionRecovery.rows) {
  const name = String(row?.name || row?.allocationId || "");
  if (!exactNames.has(name)) continue;
  exactActionRowsByName.set(name, row);
  for (const candidateId of row.candidateIds || []) addExactCandidate(name, candidateId);
}
const rows = [...exactNames].sort().map(name => {
  const base = manifestRowsByName.get(name) || {};
  const action = exactActionRowsByName.get(name);
  const candidateIds = exactCandidateIdsByName.get(name) || [];
  if (!candidateIds.length) throw new Error(`sealed exact frontier has no candidate IDs for ${name}`);
  return {
    ...base,
    allocationId: name,
    name,
    candidateIds,
    actionRequired: Boolean(action?.actionRequired || base.actionRequired),
    mediaType: action?.mediaType || base.mediaType,
    artifacts: Array.isArray(base.artifacts) ? base.artifacts.filter(artifact => candidateIds.includes(String(artifact?.candidateId || ""))) : [],
    queue: action?.actionRequired ? "actionWindow" : (base.queue || "ambiguousReview"),
  };
});
const unresolvedAllocationIds = [...new Set(rows.map(row => String(row.allocationId || row.name)))].sort();
const verdicts = selections.candidateVerdicts || {};
const selectedRows = selections.assignmentState?.status === "INCOMPLETE"
  ? (selections.assignmentState?.provisionalSelections || {})
  : (selections.items || {});
const verdictByAllocationCandidate = new Map();
for (const [allocationId, list] of Object.entries(verdicts)) {
  for (const verdict of Array.isArray(list) ? list : []) {
    const key = `${allocationId}|${String(verdict?.id || "")}|${String(verdict?.contentHash || "")}`;
    verdictByAllocationCandidate.set(key, verdict);
  }
}

let db = null;
const ledgerFile = ledgerPath(root);
try { db = new DatabaseSync(ledgerFile, {readOnly: true}); } catch { db = null; }
const ledgerStmt = db ? db.prepare("SELECT authored_by_json FROM reviews WHERE content_sha256 = ? AND signature = ? AND review_eligible = 1 LIMIT 1") : null;

const unitMap = new Map();
const candidateIds = new Set();
const evidenceForUnit = (row, item, candidate, artifactHash, reviewContract) => {
  const allocationId = String(row.allocationId || row.name);
  const verifierExcluded = isS15VerifierEdgeExcluded(selections.verifierExclusions, {allocationId, candidateId: candidate?.id, artifactHash, reviewContract});
  const selectionVerdict = verdictByAllocationCandidate.get(`${allocationId}|${String(candidate?.id || "")}|${String(candidate?.reviewEvidence?.artifactSha256 || "")}`)
    || [...verdictByAllocationCandidate.entries()].find(([key, value]) => key.startsWith(`${allocationId}|${String(candidate?.id || "")}|`) && String(value?.contentHash || "") === artifactHash)?.[1];
  const sources = [];
  let validation = {admissible: false, role: null, errors: ["no hash-bound stored verdict"]};
  if (selectionVerdict && String(selectionVerdict.contentHash || "") === artifactHash) {
    const selected = selectedRows?.[allocationId]?.pick === candidate?.id;
    validation = assessS15StoredVerdict({
      verdict: selectionVerdict,
      candidate,
      item,
      artifactHash,
      selected,
      selectionOverride: selected ? selectedRows[allocationId] : null,
      reviewedCount: Array.isArray(verdicts[allocationId]) ? verdicts[allocationId].length : 0,
    });
    if (validation.admissible) sources.push("selection-candidate-verdict");
  }
  let temporalProvenanceAdmissible = !row.actionRequired;
  if (row.actionRequired && selectionVerdict && validation.admissible) {
    const temporal = temporalStoredEvidenceAdmissible({verdict: selectionVerdict, candidateId: candidate?.id, artifactHash});
    temporalProvenanceAdmissible = temporal.ok;
    if (!temporal.ok) {
      // A structurally valid scorecard is still not admissible temporal evidence. Remove the
      // provisional source marker so the unit remains in the exact provider frontier rather than
      // being counted as evidence merely because an old verdict row exists.
      sources.splice(0, sources.length, ...sources.filter(source => source !== "selection-candidate-verdict"));
      validation = {admissible: false, role: validation.role, errors: [...(validation.errors || []), temporal.reason]};
    }
  }
  if (ledgerStmt && isSha(artifactHash)) {
    const signature = intentSignature(item);
    const ledgerRow = ledgerStmt.get(artifactHash, signature);
    if (ledgerRow) {
      const ledgerTemporal = row.actionRequired
        ? temporalStoredEvidenceAdmissible({verdict: {authoredBy: (() => { try { return JSON.parse(ledgerRow.authored_by_json || "null"); } catch { return null; } })()}, candidateId: candidate?.id, artifactHash})
        : {ok: true};
      if (ledgerTemporal.ok) {
        sources.push("shared-ledger");
        if (row.actionRequired) {
          temporalProvenanceAdmissible = true;
          if (!validation.admissible) validation = {admissible: true, role: "ledger", errors: []};
        }
      }
    }
  }
  return {sources, validation, verifierExcluded, temporalProvenanceAdmissible};
};

for (const row of rows) {
  const allocationId = String(row.allocationId || row.name);
  const item = candidates.items?.[allocationId] || {};
  const artifacts = new Map((row.artifacts || []).map(artifact => [String(artifact.candidateId), artifact]));
  for (const candidateId of row.candidateIds || []) {
    const id = String(candidateId);
    const candidate = (item.candidates || []).find(value => String(value?.id || "") === id) || null;
    const artifact = artifacts.get(id) || null;
    const artifactHash = String(artifact?.sha256 || candidate?.reviewEvidence?.artifactSha256 || "");
    // The schema hash alone is not the review contract: the same candidate can be offered to
    // multiple beats with different mustShow/mustAvoid requirements.  Bind image units to the
    // exact ledger intent signature so a verdict is only reused when the candidate, artifact and
    // beat-level semantic contract are identical.  Temporal rows already carry their dedicated
    // action-window contract.
    const intent = row.actionRequired ? null : intentSignature(item);
    const contractId = row.actionRequired ? temporalContract : "s15-image-semantic-v1";
    const reviewContract = row.actionRequired ? temporalContract : `${contractId}:${intent}`;
    // The allocation is part of the sealed review identity.  The same candidate bytes may be
    // offered to two beats with different coverage/action context; merging those rows would let
    // evidence from one allocation suppress provider work for the other.
    const key = [allocationId, id, reviewContract, artifactHash].join("|");
    candidateIds.add(id);
    const prior = unitMap.get(key) || {
      candidateId: id,
      reviewContract,
      reviewContractSha256: row.actionRequired ? null : crypto.createHash("sha256").update(reviewContract).digest("hex"),
      artifactHash: isSha(artifactHash) ? artifactHash : null,
      mediaType: String(row.mediaType || item.mediaType || "unknown"),
      capability: row.actionRequired ? "temporal-video-review" : "image-semantic",
      modality: row.actionRequired ? "video" : "image",
      allocationIds: [],
      evidenceSources: [],
      artifactPaths: [],
      verifierExcludedAllocationIds: [],
    };
    if (!prior.allocationIds.includes(allocationId)) prior.allocationIds.push(allocationId);
    if (artifact?.path && !prior.artifactPaths.includes(rel(artifact.path))) prior.artifactPaths.push(rel(artifact.path));
    const evidence = evidenceForUnit(row, item, candidate, artifactHash, reviewContract);
    for (const source of evidence.sources) if (!prior.evidenceSources.includes(source)) prior.evidenceSources.push(source);
    if (evidence.validation.admissible) {
      prior.evidenceValidation = {admissible: true, role: evidence.validation.role, temporalProvenanceAdmissible: evidence.temporalProvenanceAdmissible === true, errors: []};
    } else if (!prior.evidenceValidation?.admissible) {
      prior.evidenceValidation = {admissible: false, role: evidence.validation.role, temporalProvenanceAdmissible: evidence.temporalProvenanceAdmissible === true, errors: evidence.validation.errors};
    }
    if (evidence.verifierExcluded && !prior.verifierExcludedAllocationIds.includes(allocationId)) prior.verifierExcludedAllocationIds.push(allocationId);
    prior.verifierExcluded = prior.allocationIds.length > 0 && prior.allocationIds.every(id => prior.verifierExcludedAllocationIds.includes(id));
    unitMap.set(key, prior);
  }
}
if (db) db.close();

const units = [...unitMap.values()].sort((a, b) => `${a.capability}|${a.candidateId}|${a.artifactHash}`.localeCompare(`${b.capability}|${b.candidateId}|${b.artifactHash}`));
const hasAdmissibleEvidence = unit => unit.evidenceSources.length > 0
  && unit.evidenceValidation?.admissible === true
  && (unit.capability !== "temporal-video-review" || unit.evidenceValidation?.temporalProvenanceAdmissible === true);
const withEvidence = units.filter(hasAdmissibleEvidence);
const excluded = units.filter(unit => unit.verifierExcluded === true);
const missing = units.filter(unit => !hasAdmissibleEvidence(unit) && unit.verifierExcluded !== true);
const imageRoute = {
    capability: "image-semantic",
    omniRoute: {endpoint: "http://localhost:20128/v1", combo: "gemini/gemma-4-31b-it", requestedProvider: "omniroute", requestedModel: "gemini/gemma-4-31b-it", catalogued: catalogIds.has("gemini/gemma-4-31b-it"), qualification: "not-proven-for-authoritative-S15-contract"},
    directQualifiedAdapter: {provider: "gemini", model: "gemini-3.5-flash-lite", route: "direct-qualified-gemini-adapter", adapterContractVersion: "s15-image-semantic-v1", qualificationFingerprint: routeFingerprint({capability: "image-semantic", provider: "gemini", model: "gemini-3.5-flash-lite", contract: "s15-image-semantic-v1", qualification: "direct-qualified"})},
    selected: "direct-qualified-gemini-adapter",
    requestedCapability: "image-semantic",
    requestedProvider: "gemini",
    requestedModel: "gemini-3.5-flash-lite",
    qualificationFingerprint: routeFingerprint({capability: "image-semantic", provider: "gemini", model: "gemini-3.5-flash-lite", contract: "s15-image-semantic-v1", qualification: "direct-qualified"}),
    routeUnavailableReason: null,
    bypassReason: "OmniRoute catalog contains compatible Gemma models, but no exact OmniRoute S15 image-contract qualification/identity evidence exists; use the existing qualified direct Gemini image adapter. Flash-Lite temporal-contract health is lane-local and cannot disable image work.",
  };
const temporalRoute = {
    capability: "temporal-video-review",
    omniRoute: {endpoint: "http://localhost:20128/v1", combo: "gemini/gemini-3.1-flash-live-preview", requestedProvider: "omniroute", requestedModel: "gemini/gemini-3.1-flash-live-preview", catalogued: catalogIds.has("gemini/gemini-3.1-flash-live-preview"), qualification: "not-proven-through-OmniRoute"},
    directQualifiedAdapter: liveDirectQualified
      ? {provider: "gemini", model: GEMINI_LIVE_MODEL, route: "direct-qualified-gemini-live-adapter", adapterContractVersion: GEMINI_LIVE_TEMPORAL_CONTRACT, qualificationFile: "build/runtime/maintenance/gemini_live_capabilities.json", qualificationFingerprint: String(liveLane.qualification?.probeSha256 || sha256File(path.join(root, "build/runtime/maintenance/gemini_live_capabilities.json")))}
      : {provider: "gemini", model: "gemini-3.5-flash-lite", route: "direct-qualified-flash-temporal-adapter", adapterContractVersion: temporalContract, qualificationFile: "build/runtime/maintenance/gemini_flash_temporal_capabilities.json", qualificationFingerprint: sha256File(path.join(root, "build/runtime/maintenance/gemini_flash_temporal_capabilities.json"))},
    selected: liveDirectQualified ? "direct-qualified-gemini-live-adapter" : (flashLiteTemporalContractUnhealthy ? "unavailable" : "direct-qualified-flash-temporal-adapter"),
    requestedCapability: "temporal-video-review",
    requestedProvider: liveDirectQualified || !flashLiteTemporalContractUnhealthy ? "gemini" : null,
    requestedModel: liveDirectQualified ? GEMINI_LIVE_MODEL : (flashLiteTemporalContractUnhealthy ? null : "gemini-3.5-flash-lite"),
    qualificationFingerprint: liveDirectQualified ? String(liveLane.qualification?.probeSha256 || sha256File(path.join(root, "build/runtime/maintenance/gemini_live_capabilities.json"))) : (flashLiteTemporalContractUnhealthy ? null : sha256File(path.join(root, "build/runtime/maintenance/gemini_flash_temporal_capabilities.json"))),
    routeUnavailableReason: liveDirectQualified || !flashLiteTemporalContractUnhealthy ? null : "contract-unhealthy-no-qualified-free-temporal-alternate",
    bypassReason: liveDirectQualified
      ? "OmniRoute catalogues Gemini Live but has no exact project/key-bucket provenance or S15 contract qualification; use the already-qualified direct Gemini Live adapter, whose per-project key bucket and qualification fingerprint are persisted at dispatch."
      : flashLiteTemporalContractUnhealthy
        ? "The current exact successor continuation recorded repeated malformed/inadmissible Flash-Lite temporal output; no new Flash-Lite dispatch is permitted while no qualified alternate is available."
        : "The exact qualified temporal evidence is bound to the direct Flash-Lite adapter; OmniRoute Live is catalogued but not independently qualified for this S15 contract, so direct use is the allowed faithful bypass.",
  };
const selectedRoutes = {"image-semantic": imageRoute, "temporal-video-review": temporalRoute};
const output = {
  schemaVersion: 1,
  kind: "s15-exact-dispatch-summary",
  status: "read-only-plan",
  generatedAt: new Date().toISOString(),
  episode: manifest.episode,
  stage: manifest.stage,
  batchHash: manifest.batchHash,
  recoveryId: manifest.recoveryId,
  recoveryToken: manifest.recoveryToken,
  frontierDigest: manifest.frontierDigest,
  sourceFiles: {manifest: manifestRel, frontierMarker: frontierMarkerRel, frontierExpansion: frontierExpansionRel, actionRecovery: actionRecoveryRel, candidates: candidatesRel, selections: selectionsRel, ledger: ledgerFile, omnirouteCatalog: "build/runtime/maintenance/omniroute_catalog.json", temporalQualification: "build/runtime/maintenance/gemini_flash_temporal_capabilities.json"},
  counts: {
    unresolvedAllocationRows: rows.length,
    unresolvedAllocationIds,
    uniqueCandidateIds: candidateIds.size,
    uniqueReviewUnits: units.length,
    unitsAlreadyPossessingAdmissibleHashBoundEvidence: withEvidence.length,
    unitsActuallyRequiringNewExternalInference: missing.length,
    unitsExcludedByCanonicalVerifier: excluded.length,
    unitsByCapability: Object.fromEntries([...new Set(units.map(unit => unit.capability))].map(capability => [capability, {total: units.filter(unit => unit.capability === capability).length, withEvidence: units.filter(unit => unit.capability === capability && unit.evidenceSources.length).length, requiringNewExternalInference: units.filter(unit => unit.capability === capability && !unit.evidenceSources.length && unit.verifierExcluded !== true).length, excludedByCanonicalVerifier: units.filter(unit => unit.capability === capability && unit.verifierExcluded === true).length}])),
  },
  routing: selectedRoutes,
  priorTransportAdmissibility: {model: "gemini-3.5-flash-lite", contract: temporalContract, observedSuccessfulTransportButInadmissibleCycles: 2, priorProviderRequestRows: 46, action: "circuit the unchanged exact lane after one bounded deduplicated continuation if inadmissible output recurs; do not repeat a 46-call cycle", continuationContractHealth: flashLiteTemporalContractUnhealthy ? "unhealthy" : "not-circuited", latestMetricAt: latestFlashLiteMetric?.at || null, latestMetricStatus: latestFlashLiteMetric?.status || null, temporalCircuit: temporalCircuitState ? {classification: temporalCircuitState.classification || null, source: temporalCircuitState.source || null, eligibleAt: temporalCircuitState.eligibleAt || null} : null},
  units,
};
const outputFile = path.join(root, "build", "runtime", "maintenance", "s15_exact_dispatch_summary.json");
const tempFile = `${outputFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
fs.mkdirSync(path.dirname(outputFile), {recursive: true});
fs.writeFileSync(tempFile, `${JSON.stringify(output, null, 2)}\n`);
fs.renameSync(tempFile, outputFile);
console.log(JSON.stringify({outputFile: rel(path.relative(root, outputFile)), counts: output.counts, routing: output.routing}, null, 2));
