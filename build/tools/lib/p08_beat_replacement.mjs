import crypto from "node:crypto";
import {openCheckpointStore} from "./checkpoint_store.mjs";
import {readPArtifact} from "./p_stage_runtime.mjs";
import {reallocateBeat, selectNextShortlisted, selectP08Repair} from "./p12_repair_seams.mjs";
import {beatShortlist, engineFallbackChain, rankedTreatmentIdsFor} from "./treatment_ranking.mjs";
import {adaptS16SelectedAssets, adaptS18SelectedCensus} from "./p_media_adapters.mjs";
import {parsePModelJson} from "./p_model_json.mjs";
import {buildP08Closure, buildP08FrontierKit, buildP08Gap, ladderPickEvidence, resolveGaps} from "../p08_gap_resolution.mjs";

// W515: the one implementation of "replace the media of one allocated beat" used by both
//   - the P12 targeted repair (production seams, lib/p12_repair_production.mjs), and
//   - the P08 replacement hook for media P10 flagged as un-removable overlays.
// It reuses the P08 machinery verbatim (provider frontier, fallback ladder, cached P05 pair checks, the P08 editorial route) bound to a P08-scoped
// view of the current context, and edits the allocation only through reallocateBeat (schema checked, exactly reversible). Nothing here writes a stage
// artifact; callers receive the revised allocation plus the evidence rebuild() needs to re-derive the P08 selection outputs.

const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const qa = (message, extra = {}) => Object.assign(new Error(message), {code: "QA_BLOCK", ...extra});
const MEDIA_KINDS = new Set(["video", "image"]);
const EDITORIAL_TASK = "p08-gap-resolution";

/** A P08-identity view of any later stage's context: editorial receipts and the P08 checkpoint store are stage-bound. */
export function deriveStageContext(context, stageId, {stageRunId = context.stageRunId, withCheckpointStore = false} = {}) {
  const derived = {...context, stageId, stageRunId};
  if (context.serviceCapability) derived.serviceCapability = Object.freeze({...context.serviceCapability, stageId, stageRunId});
  if (withCheckpointStore) derived.checkpointStore = openCheckpointStore({root: context.root, runId: context.runId, stageId});
  return derived;
}

/** Everything upstream of P08 that replacement needs; P08's own outputs are passed separately because P08 may not have committed yet. */
export function loadReplacementInputs(context, {readArtifact = readPArtifact} = {}) {
  const read = (stageId, role, schema) => readArtifact({context, stageId, role, schema});
  return {
    opportunities: read("P03", "opportunities", "PipelineArtifactSetV1").items,
    queryLedger: read("P05", "query-ledger", "PipelineArtifactSetV1").items,
    inventorySummary: read("P06", "inventory-summary", "InventorySummaryV1"),
    sourceMaterializations: read("P06", "source-materializations", "AssetMaterializationManifestV1"),
    candidates: read("P06", "candidates", "PipelineArtifactSetV1").items,
    checks: read("P06", "checks", "PipelineArtifactSetV1").items,
    ranking: read("P07", "treatment-ranking", "TreatmentRankingV1"),
    dataValues: () => read("P04", "data-values", "DataValueSetV1"),
  };
}

/** The one allocation row a defect points at (split beats are disambiguated by the media now on screen, then by the defect timestamp). */
export function locateBeatRow({allocation, beatId, currentCandidateIds = [], timestamp = null} = {}) {
  const rows = (allocation?.beats || []).filter(row => row.beatId === beatId);
  if (!rows.length) throw qa(`beat ${beatId} is not in the current allocation`);
  let pool = rows;
  if (pool.length > 1) { const shown = pool.filter(row => currentCandidateIds.includes(row.candidateId)); if (shown.length) pool = shown; }
  if (pool.length > 1 && Number.isFinite(timestamp)) { const ms = timestamp * 1000, at = pool.filter(row => row.wordStartMs <= ms && ms < row.wordEndMs); if (at.length === 1) pool = at; }
  if (pool.length !== 1) throw qa(`beat ${beatId} maps to ${pool.length} allocation rows; the failed shot cannot be identified`);
  return pool[0];
}

export function requirementForRow({opportunities, row} = {}) {
  const base = (opportunities || []).filter(item => (row.opportunityIds || []).includes(item.opportunityId) && item.kind === "base");
  if (base.length !== 1) throw qa(`beat ${row.beatId} does not resolve to exactly one base shot requirement`);
  if (!base[0].visualPlan) throw qa(`shot ${base[0].opportunityId} has no visual plan to search against`);
  return base[0];
}

const frontierCandidate = (frontier, candidateId) => {
  const records = frontier?.candidateRecords instanceof Map ? [...frontier.candidateRecords.values()] : Array.isArray(frontier?.candidateRecords) ? frontier.candidateRecords : [];
  return records.find(row => row?.candidateId === candidateId) || null;
};

function pickTreatment({row, usable, ranking}) {
  const options = usable?.treatmentOptions || [];
  if (options.includes(row.treatmentId)) return row.treatmentId;
  const ranked = (row.opportunityIds || []).flatMap(id => rankedTreatmentIdsFor({ranking, opportunityId: id}));
  return ranked.find(id => options.includes(id)) || null;
}

/** P07-style shortlist for one beat: the P06 usable candidates with the best supported treatment, ranked, with what P05 saw in them. */
export function buildBeatShortlist({row, requirement, inputs} = {}) {
  const byCandidate = new Map();
  for (const usable of (inputs.inventorySummary?.usable || []).filter(item => (row.opportunityIds || []).includes(item.opportunityId))) {
    const options = (usable.treatmentOptions || []).map(treatmentId => ({candidateId: usable.candidateId, treatmentId}));
    const ranked = beatShortlist({ranking: inputs.ranking, opportunityIds: row.opportunityIds, options});
    const treatmentId = options.some(item => item.treatmentId === row.treatmentId) ? row.treatmentId : ranked[0]?.treatmentId;
    if (!treatmentId || byCandidate.has(usable.candidateId)) continue;
    const check = (inputs.checks || []).find(item => item.candidateId === usable.candidateId && item.requirementId === requirement.opportunityId);
    const seen = check?.visualAssessment || {};
    byCandidate.set(usable.candidateId, {candidateId: usable.candidateId, treatmentId, treatmentRank: ranked.find(item => item.treatmentId === treatmentId)?.rank ?? 99,
      caption: seen.caption ?? null, shotScale: seen.shotScale ?? null, visualVerdict: seen.verdict ?? null, visualScore: Number.isFinite(seen.score) ? seen.score : null});
  }
  return [...byCandidate.values()].sort((a, b) => a.treatmentRank - b.treatmentRank || (b.visualScore ?? -1) - (a.visualScore ?? -1) || a.candidateId.localeCompare(b.candidateId));
}

/** The Opus editorial pick among the enumerated shortlist (P08 editorial route; the critic never chooses). Returns {candidateId, receipt}. */
async function continuityEditorial({route, defect, options, row, requirement, allocation, inputs}) {
  const captionOf = candidateId => (inputs.checks || []).find(item => item.candidateId === candidateId)?.visualAssessment?.caption ?? null;
  const at = allocation.beats.findIndex(item => item === row), around = offset => { const other = allocation.beats[at + offset]; return other ? {beatId: other.beatId, candidateId: other.candidateId, caption: captionOf(other.candidateId)} : null; };
  const systemText = ["A final watch-through of the assembled video found a continuity defect on one beat. Choose the single best replacement media for that beat from the compact enumerated shortlist.",
    "Return strict JSON {candidateId} using only a candidateId from options. Prefer the option that fits the sentence and the neighbouring shots; never invent identifiers."].join("\n");
  const payload = {beatId: row.beatId, defect: {problem: defect.problem, timestamp: defect.timestamp, severity: defect.severity}, shot: {idealShot: requirement.visualPlan.idealShot ?? null, visualRole: requirement.visualPlan.visualRole ?? null, subject: requirement.visualPlan.subject ?? null, place: requirement.visualPlan.place ?? null, era: requirement.visualPlan.era ?? null},
    current: {candidateId: row.candidateId, caption: captionOf(row.candidateId)}, neighbors: {previous: around(-1), next: around(1)}, options};
  const userText = JSON.stringify(payload), requestedOutputTokens = 2000;
  const response = await route.opusClient.complete({task: EDITORIAL_TASK, systemText, userText, jsonMode: true, requestedOutputTokens, reasoningEffort: "high", options,
    reuseProjection: {systemText, userPayload: payload, responseContract: {jsonMode: true, requestedOutputTokens}}});
  if (response?.errorClass || response?.error || (response?.transportStatus && response.transportStatus !== "complete")) throw Object.assign(new Error("P12 continuity editorial transport failed"), {code: String(response.errorClass || "AUTH_UNAVAILABLE").toUpperCase().replace(/-/g, "_")});
  const requestId = response?.requestId || response?.authoredBy?.requestId;
  if (!requestId || !response?.routeEvidence) throw qa("P12 continuity decision lacks its authentic route evidence");
  const decision = parsePModelJson(response, {taskName: EDITORIAL_TASK}).value;
  const receipt = {provider: response.provider, model: response.model, requestId, budgetReservationId: response.budgetReservationId, routeEvidence: response.routeEvidence, decisionHash: sha(decision)};
  if (typeof receipt.budgetReservationId !== "string" || !receipt.budgetReservationId) throw qa("P12 continuity decision lacks its editorial budget reservation");
  return {candidateId: decision?.candidateId, receipt};
}

/**
 * Binds replacement to one context. `deps` lets tests stub the heavy collaborators (frontier kit, gap resolution, P05 evidence, editorial pick).
 */
export function createBeatReplacementKit({context, inputs, deps = {}} = {}) {
  if (!context?.root || !inputs) throw new TypeError("beat replacement needs the active context and its upstream inputs");
  const p08Context = (deps.deriveContext || deriveStageContext)(context, "P08", {withCheckpointStore: true});
  const kits = new Map(), selected = new Map();
  const kitFor = requirement => {
    if (!kits.has(requirement.opportunityId)) kits.set(requirement.opportunityId, (deps.buildFrontierKit || buildP08FrontierKit)({context: p08Context, requirements: [requirement]}));
    return kits.get(requirement.opportunityId);
  };

  /** Retrieval defect (or P10 flag): a fresh P08 search for the failed shot with the failed media excluded. */
  async function selectRetrieval({defect, allocation, history = {}}) {
    const row = locateBeatRow({allocation, beatId: defect.beatId, currentCandidateIds: defect.currentCandidateIds, timestamp: defect.timestamp});
    const requirement = requirementForRow({opportunities: inputs.opportunities, row}), kit = await kitFor(requirement);
    const gap = (deps.buildGap || buildP08Gap)({opportunity: requirement, reason: `P12 repair request: ${defect.problem}`.slice(0, 480), code: "P12_REPAIR_REQUEST", queryLedger: inputs.queryLedger, frontier: kit.frontier});
    let captured = null;
    const resolve = async args => { captured = await (deps.resolveGaps || resolveGaps)(args); return captured; };
    const exclusions = {...defect, currentCandidateIds: [...new Set([...(defect.currentCandidateIds || []), row.candidateId])]};
    const choice = await selectP08Repair({defect: exclusions, shot: requirement, gap, frontier: kit.frontier, opusClient: kit.route.opusClient, policy: kit.policy, history, resolve});
    const candidate = captured?.ladderCandidates?.[choice.candidateId] || frontierCandidate(kit.frontier, choice.candidateId);
    if (!candidate) throw qa(`P08 selected ${choice.candidateId} but the frontier holds no record of it`);
    selected.set(choice.candidateId, {candidate, requirement, resolution: captured?.resolutions?.[0] || null, kit});
    return choice;
  }

  /** Continuity defect: the next shortlisted candidate, picked by the editorial group among the enumerated survivors. */
  async function selectContinuity({defect, allocation, history = {}}) {
    const row = locateBeatRow({allocation, beatId: defect.beatId, currentCandidateIds: defect.currentCandidateIds, timestamp: defect.timestamp});
    const requirement = requirementForRow({opportunities: inputs.opportunities, row}), kit = await kitFor(requirement);
    const shortlist = buildBeatShortlist({row, requirement, inputs});
    const editorial = deps.continuityEditorial || (args => continuityEditorial({route: kit.route, row, requirement, allocation, inputs, ...args}));
    const choice = await selectNextShortlisted({defect: {...defect, currentCandidateIds: [...new Set([...(defect.currentCandidateIds || []), row.candidateId])]}, shortlist, editorial, history});
    const candidate = (inputs.candidates || []).find(item => item.candidateId === choice.candidateId);
    if (!candidate) throw qa(`shortlisted candidate ${choice.candidateId} is not in the P06 candidate set`);
    selected.set(choice.candidateId, {candidate, requirement, resolution: null, kit});
    return choice;
  }

  /**
   * Turn a choice into the revised allocation plus the evidence it rests on. Candidates P06 already materialized and inventoried are used as they are;
   * a new one (P08 ladder find) goes through the cached P05 pair check and the same inventory builder P06 uses, or the whole replacement is refused.
   */
  async function prepare({choice, defect, allocation, sourceMaterializations, inventorySummary}) {
    const entry = selected.get(choice.candidateId);
    if (!entry) throw qa(`no selection state exists for ${choice.candidateId}; select before apply`);
    const {candidate, requirement, resolution, kit} = entry;
    const row = locateBeatRow({allocation, beatId: choice.beatId, currentCandidateIds: defect.currentCandidateIds, timestamp: defect.timestamp});
    let source = sourceMaterializations, inventory = inventorySummary;
    const inInventory = (inventory.usable || []).some(item => item.candidateId === choice.candidateId && item.opportunityId === requirement.opportunityId) && (source.assets || []).some(asset => asset.candidateId === choice.candidateId);
    if (!inInventory) {
      if (!resolution) throw qa(`candidate ${choice.candidateId} has no P06 evidence and no P08 resolution to build it from`);
      const evidence = await (deps.ladderPickEvidence || ladderPickEvidence)({context: p08Context, picks: [{...resolution, selectedCandidateId: choice.candidateId}], ladderCandidates: {[choice.candidateId]: candidate}, checkPair: kit.checkPair,
        opportunities: inputs.opportunities, dataValues: inputs.dataValues(), sourceMaterializations: source, inventorySummary: inventory});
      source = evidence.sourceMaterializations; inventory = evidence.inventorySummary;
    }
    const asset = (source.assets || []).find(item => item.candidateId === choice.candidateId);
    if (!asset || !MEDIA_KINDS.has(asset.kind)) throw qa(`replacement ${choice.candidateId} is not a video or image asset`);
    const usable = (inventory.usable || []).find(item => item.candidateId === choice.candidateId && item.opportunityId === requirement.opportunityId);
    const treatmentId = pickTreatment({row, usable, ranking: inputs.ranking});
    if (!treatmentId) throw qa(`replacement ${choice.candidateId} supports no ranked treatment for beat ${row.beatId}`);
    const options = (usable.treatmentOptions || []).map(id => ({candidateId: choice.candidateId, treatmentId: id}));
    const fallbackChain = engineFallbackChain({ranking: inputs.ranking, opportunityIds: row.opportunityIds, options, selected: {treatmentId, candidateId: choice.candidateId}});
    const edit = reallocateBeat({allocation, beatId: row.beatId, fromCandidateId: row.candidateId, candidateId: choice.candidateId, treatmentId,
      rationale: `${defect.origin || "P12 targeted repair"} (${defect.cause}, ${defect.severity}): ${defect.problem}`.slice(0, 480), opusDecisionReceipt: choice.selectorReceipt, fallbackChain,
      parameterOptions: treatmentId === row.treatmentId ? undefined : []});
    return {allocation: edit.allocation, undo: edit.undo, beforeHash: edit.beforeHash, afterHash: edit.afterHash, sourceMaterializations: source, inventorySummary: inventory,
      previous: {candidateId: row.candidateId, treatmentId: row.treatmentId}, next: {candidateId: choice.candidateId, treatmentId}, asset, candidate};
  }

  /** Re-derive the P08 selection outputs (selected assets, census, closure) for a revised allocation. */
  async function rebuild({allocation, overlays, review, sourceMaterializations}) {
    const manifest = adaptS16SelectedAssets({context: p08Context, allocation, overlays, sourceManifest: sourceMaterializations});
    const census = typeof context.services?.selectedCensus === "function" ? await context.services.selectedCensus({context: p08Context, allocation, overlays, assets: manifest}) : adaptS18SelectedCensus({context: p08Context, allocation, overlays, assets: manifest});
    return {manifest, census, closure: buildP08Closure({context: p08Context, allocation, overlays, review, manifest, census})};
  }

  return {p08Context, selectRetrieval, selectContinuity, prepare, rebuild, selected};
}

/**
 * P08 hook for media P10 flagged as an un-removable overlay: each flagged beat gets a fresh P08 search with every flagged candidate of the run excluded.
 * Fails closed (COVERAGE_BLOCK) when a flagged candidate is an overlay or no eligible replacement exists, so the run never ships the flagged media.
 */
export async function replaceFlaggedMedia({context, allocation, overlays, inputs, flaggedCandidateIds, reasons = new Map(), sourceMaterializations, inventorySummary, deps = {}} = {}) {
  const flagged = new Set(flaggedCandidateIds || []);
  if (!flagged.size) return {allocation, sourceMaterializations, inventorySummary, replaced: []};
  if ((overlays?.overlays || []).some(item => flagged.has(item.selectedCandidateId))) throw Object.assign(new Error("P10 flagged overlay media; overlay selections cannot be replaced at P08"), {code: "COVERAGE_BLOCK"});
  const rows = allocation.beats.filter(row => flagged.has(row.candidateId));
  if (!rows.length) return {allocation, sourceMaterializations, inventorySummary, replaced: []};
  const kit = createBeatReplacementKit({context, inputs, deps});
  let current = allocation, source = sourceMaterializations, inventory = inventorySummary;
  const replaced = [];
  for (const original of rows) {
    const live = current.beats.find(item => item.beatId === original.beatId && item.candidateId === original.candidateId && item.wordStartMs === original.wordStartMs);
    if (!live) continue;
    const requirement = requirementForRow({opportunities: inputs.opportunities, row: live});
    const defect = {defectId: sha({flagged: live.candidateId, beatId: live.beatId}).slice(0, 16), origin: "P08 replacement of media P10 flagged", problem: reasons.get(live.candidateId) || "P10 could not remove a persistent overlay without cutting the subject", severity: "major", timestamp: live.wordStartMs / 1000, timestampEnd: live.wordEndMs / 1000,
      beatId: live.beatId, chapterId: requirement.chapterId || "p10-flag", cause: "retrieval", recommendedAction: "re-search", replacementConstraints: {excludeCandidateIds: [...flagged]}, currentCandidateIds: [live.candidateId]};
    try {
      const choice = await kit.selectRetrieval({defect, allocation: current, history: {excluded: {[live.beatId]: [...flagged]}}});
      const prepared = await kit.prepare({choice, defect, allocation: current, sourceMaterializations: source, inventorySummary: inventory});
      current = prepared.allocation; source = prepared.sourceMaterializations; inventory = prepared.inventorySummary;
      replaced.push({beatId: live.beatId, from: prepared.previous, to: prepared.next, selectorReceipt: choice.selectorReceipt});
    } catch (error) {
      if (error?.code === "QA_BLOCK") throw Object.assign(new Error(`P10 flagged ${live.candidateId} for beat ${live.beatId} and P08 found no eligible replacement: ${error.message}`), {code: "COVERAGE_BLOCK"});
      throw error;
    }
  }
  return {allocation: current, sourceMaterializations: source, inventorySummary: inventory, replaced};
}
