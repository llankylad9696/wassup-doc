import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";
import {CAUSE_OPERATIONS} from "./p12_targeted_repair.mjs";

// W509 seam adapters for the P12 targeted repair loop. The loop (p12_targeted_repair.mjs) is stage-agnostic;
// this module holds the per-defect-class repair logic and the thin orchestration over the existing stage seams:
//   retrieval  -> P08 gap resolution (resolveGaps) with the shot visualPlan and the critic's failure as a protected exclusion
//   continuity -> next shortlisted candidate, chosen by the editorial group among the enumerated survivors
//   pacing / text-overflow -> deterministic retime / reframe operation (no media change, no model call)
// Nothing here edits P08/P10/P11 source; the stage work itself is injected as primitives (see createRepairSeams).

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BEAT_SCHEMA = JSON.parse(fs.readFileSync(path.resolve(HERE, "../../schemas/BeatAllocationV1.schema.json"), "utf8"));
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const text = value => typeof value === "string" && value.trim().length > 0;
const qa = (message, extra = {}) => Object.assign(new Error(message), {code: "QA_BLOCK", ...extra});

export function excludedCandidateIds(defect, history = {}) {
  return [...new Set([...(defect?.replacementConstraints?.excludeCandidateIds || []), ...(defect?.currentCandidateIds || []), ...(history?.excluded?.[defect?.beatId] || [])])];
}

/**
 * Retrieval defects: re-run P08 resolution for the one failed beat. The failed media is never eligible again
 * (the frontier's candidate checker is wrapped so excluded ids never reach the editorial options), the critic's
 * problem, the shot visualPlan and replacementConstraints ride along as a protected rejection reason, and the
 * editorial choice stays with the P08 editorial route, separate from the critic.
 */
export async function selectP08Repair({defect, shot, gap, frontier, opusClient, policy, history, resolve} = {}) {
  if (defect?.cause !== "retrieval" || !shot?.visualPlan || !gap?.originalRequirement || !frontier) throw qa("P08 repair requires a retrieval defect, the current shot plan and gap frontier");
  const excluded = new Set(excludedCandidateIds(defect, history)), baseCheck = frontier.checkCandidate || policy?.checkCandidate;
  const guarded = new Proxy(frontier, {get(target, prop) {
    if (prop !== "checkCandidate") return Reflect.get(target, prop);
    return typeof baseCheck === "function" ? async input => (excluded.has(input?.candidate?.candidateId) ? false : baseCheck(input)) : undefined;
  }});
  const repairGap = {...gap, rejectionReasons: [...(gap.rejectionReasons || []), {code: "P12_CRITIC_REJECTION",
    reason: JSON.stringify({problem: defect.problem, timestamp: defect.timestamp, excludeCandidateIds: [...excluded], visualPlan: shot.visualPlan, replacementConstraints: defect.replacementConstraints})}]};
  const resolveGaps = resolve || (await import("../p08_gap_resolution.mjs")).resolveGaps;
  const result = await resolveGaps({gaps: [repairGap], frontier: guarded, opusClient, policy});
  const resolution = result?.resolutions?.[0];
  if (result?.deferred?.length) throw Object.assign(new Error("P08 repair was deferred by a provider or editorial route"), {code: result.deferred[0].code || "TRANSPORT_FAILURE"});
  if (resolution?.terminalCode !== "RESOLVED" || !resolution.selectedCandidateId) throw qa("P08 repair did not select an eligible replacement");
  if (excluded.has(resolution.selectedCandidateId)) throw qa("P08 repair re-selected an excluded candidate");
  return {chapterId: defect.chapterId, beatId: defect.beatId, candidateId: resolution.selectedCandidateId, selectorReceipt: resolution.opusDecisionReceipt,
    resolutionRef: {gapId: resolution.gapId, terminalCode: resolution.terminalCode, decisionHash: resolution.opusDecisionReceipt?.decisionHash || null}};
}

/**
 * Continuity defects: the next shortlisted candidate. The shortlist is the already-ranked survivors from the
 * allocation; excluded ids are removed first and `editorial` (the editorial group, never the critic) picks among
 * the enumerated remainder. `editorial({defect, options})` -> {candidateId, treatmentId?, receipt}.
 */
export async function selectNextShortlisted({defect, shortlist, editorial, history} = {}) {
  if (defect?.cause !== "continuity" || !Array.isArray(shortlist) || typeof editorial !== "function") throw qa("shortlist repair requires a continuity defect, a shortlist and an editorial selector");
  const excluded = new Set(excludedCandidateIds(defect, history)), options = shortlist.filter(row => text(row?.candidateId) && !excluded.has(row.candidateId));
  if (!options.length) throw qa("shortlist is exhausted for this beat");
  const pick = await editorial({defect, options});
  const option = options.find(row => row.candidateId === pick?.candidateId);
  if (!option) throw qa("editorial selector chose outside the enumerated shortlist");
  return {chapterId: defect.chapterId, beatId: defect.beatId, candidateId: option.candidateId, treatmentId: pick.treatmentId || option.treatmentId, selectorReceipt: pick.receipt};
}

/**
 * Pacing / text-overflow defects: deterministic operation, skipping any operation already tried on this beat (reverted or accepted).
 * Without `target` the choice only names the operation. With `target({operation})` (W519) each untried operation, in CAUSE_OPERATIONS order,
 * must resolve to a concrete treatment swap ({treatmentId, ...}); an operation that resolves to none ({reason}) is skipped, and when no untried
 * operation resolves the defect is QA_BLOCK (the loop escalates it to human review).
 */
export function selectOperationRepair({defect, history, target = null} = {}) {
  const tried = new Set(history?.operations?.[defect?.beatId] || []), untried = (CAUSE_OPERATIONS[defect?.cause] || []).filter(name => !tried.has(name));
  if (!untried.length) throw qa(`no untried ${defect?.cause} operation remains for ${defect?.beatId}`);
  const base = {chapterId: defect.chapterId, beatId: defect.beatId, deterministic: true};
  const parameters = {timestamp: defect.timestamp, timestampEnd: defect.timestampEnd, constraints: defect.replacementConstraints};
  if (typeof target !== "function") return {...base, operation: untried[0], parameters};
  const reasons = [];
  for (const operation of untried) {
    const found = target({operation});
    if (text(found?.treatmentId)) return {...base, operation, parameters: {...parameters, ...found}};
    reasons.push(`${operation}: ${found?.reason || "no eligible treatment"}`);
  }
  throw qa(`no eligible ${defect.cause} operation for ${defect.beatId} (${reasons.join("; ")})`);
}

// ---- W519: registry-driven eligibility of the retime / reframe treatment swaps -----------------------------------------------------------------
// Both operations keep the beat's media and swap only its treatment, to the next entry of the row's engine fallbackChain that is eligible.
// Eligibility reads only fields the treatment registry really declares; a treatment missing the field is ineligible (fail closed):
//   reframe (text-overflow): paramsSchema.properties.safeArea is declared as an object (the safe-area / text-fit capability; its left/right/top/bottom insets
//     are fractions of the frame, so they hold at any aspect, and parameterOptions reset to the renderer defaults) AND assetClasses covers the media kind.
//     The registry has no per-aspect field; none is invented.
//   retime (pacing): the beat's word span fits a declared timing envelope: paramsSchema.properties.durationSec {minimum, maximum} (seconds), else
//     staticHold.maxHoldSeconds as the upper bound; AND assetClasses covers the media kind. The registry declares no "minimum readable dwell" field.
// Never eligible: unregistered, status other than "qualified", a `hold`, the treatment already on the beat, one already tried and reverted on it, or an
// entry that names different media than the beat's.
const MEDIA_CLASSES = Object.freeze({video: ["video", "archival-video"], image: ["image", "photo", "document", "archival-image", "reviewed-media"]});
const SAFE_AREA_SIDES = ["left", "right", "top", "bottom"];
const finite = value => typeof value === "number" && Number.isFinite(value);

/** The treatment declares a `safeArea` parameter (an object of left/right/top/bottom frame fractions; the renderer supplies the defaults). */
export function declaresSafeArea(treatment) {
  const area = treatment?.paramsSchema?.properties?.safeArea;
  if (area?.type !== "object") return false;
  const sides = area.properties;   // when the schema spells the insets out, all four must be numeric fractions
  return sides === undefined || SAFE_AREA_SIDES.every(side => sides?.[side]?.type === "number");
}
/** {minMs, maxMs} (either may be null) from the declared timing fields, or null when the registry declares none for this treatment. */
export function declaredDwellBounds(treatment) {
  const duration = treatment?.paramsSchema?.properties?.durationSec, hold = treatment?.staticHold?.maxHoldSeconds;
  const minMs = finite(duration?.minimum) ? Math.round(duration.minimum * 1000) : null;
  const maxMs = finite(duration?.maximum) ? Math.round(duration.maximum * 1000) : finite(hold) ? Math.round(hold * 1000) : null;
  return minMs === null && maxMs === null ? null : {minMs, maxMs};
}

/**
 * The treatment swap an operation would make on one allocation row, or {reason}. `registry` is the loaded treatment registry, `mediaKind` the
 * beat media's kind ("video" | "image"), `triedTreatments` the treatments already reverted on this beat,
 * `onlyTreatmentId` (apply-time re-check) restricts the plan to one named chain entry.
 */
export function planOperationTarget({operation, row, mediaKind, registry, triedTreatments = [], onlyTreatmentId = null} = {}) {
  const classes = MEDIA_CLASSES[mediaKind];
  if (!classes) return {reason: `the media kind ${JSON.stringify(mediaKind ?? null)} is unknown`};
  if (!Array.isArray(registry?.treatments)) return {reason: "the treatment registry is unavailable"};
  if (!["reframe", "retime"].includes(operation)) return {reason: `unsupported operation ${operation}`};
  const span = row?.wordEndMs - row?.wordStartMs;
  if (operation === "retime" && !(Number.isFinite(span) && span > 0)) return {reason: "the beat has no word span"};
  const byId = new Map(registry.treatments.map(item => [item.id, item])), tried = new Set(triedTreatments);
  const chain = Array.isArray(row?.fallbackChain) ? row.fallbackChain : [];
  const skipped = [];
  for (const entry of chain) {
    if (!text(entry?.treatmentId) || entry.treatmentId === row.treatmentId || (onlyTreatmentId && entry.treatmentId !== onlyTreatmentId)) continue;
    const treatment = byId.get(entry.treatmentId), no = why => { skipped.push(`${entry.treatmentId}: ${why}`); };
    if (entry.candidateId !== row.candidateId) { no("names different media"); continue; }
    if (tried.has(entry.treatmentId)) { no("already tried and reverted on this beat"); continue; }
    if (!treatment) { no("not in the registry"); continue; }
    if (treatment.status !== "qualified" || treatment.hold) { no(treatment.hold ? "on hold" : `status ${treatment.status}`); continue; }
    if (!classes.some(name => (treatment.assetClasses || []).includes(name))) { no(`does not accept ${mediaKind} media`); continue; }
    const remaining = chain.filter(item => item !== entry).map(({candidateId, treatmentId}) => ({candidateId, treatmentId}));
    if (operation === "reframe") {
      if (!declaresSafeArea(treatment)) { no("declares no safeArea capability"); continue; }
      return {treatmentId: entry.treatmentId, fromTreatmentId: row.treatmentId, mediaCandidateId: row.candidateId, basis: "safeArea", fallbackChain: remaining};
    }
    const bounds = declaredDwellBounds(treatment);
    if (!bounds) { no("declares no timing field"); continue; }
    if ((bounds.minMs !== null && span < bounds.minMs) || (bounds.maxMs !== null && span > bounds.maxMs)) { no(`span ${span} ms is outside its declared ${bounds.minMs ?? 0}-${bounds.maxMs ?? "open"} ms`); continue; }
    return {treatmentId: entry.treatmentId, fromTreatmentId: row.treatmentId, mediaCandidateId: row.candidateId, basis: "dwell", spanMs: span, fallbackChain: remaining};
  }
  const lead = skipped.length > 1 ? `${skipped[0]} (+${skipped.length - 1} more)` : skipped[0];
  return {reason: chain.length ? lead || "the fallback chain holds no other treatment" : "the beat has an empty fallback chain", skipped};
}

/**
 * Pure allocation edit used by apply/restore primitives: swap one beat row to the repaired candidate, schema-checked
 * against BeatAllocationV1, with an undo record that restores the exact prior row and allocation id.
 */
export function reallocateBeat({allocation, beatId, fromCandidateId = null, candidateId, treatmentId, rationale, opusDecisionReceipt, fallbackChain, parameterOptions} = {}) {
  const rows = (allocation?.beats || []).map((row, index) => ({row, index})).filter(item => item.row.beatId === beatId && (!fromCandidateId || item.row.candidateId === fromCandidateId));
  if (rows.length !== 1) throw qa(`beat ${beatId} does not map to exactly one allocation row`);
  const {row, index} = rows[0], next = {...row, candidateId, treatmentId: treatmentId || row.treatmentId, rationale: rationale || `P12 targeted repair of ${beatId}`,
    fallbackChain: fallbackChain || row.fallbackChain, parameterOptions: parameterOptions || row.parameterOptions, opusDecisionReceipt};
  const errors = validateJsonSchema(next, BEAT_SCHEMA, `/beats/${index}`, BEAT_SCHEMA);
  if (errors.length) throw qa(`repaired allocation row failed BeatAllocationV1: ${errors.join("; ")}`);
  const beforeHash = digest(allocation), beats = allocation.beats.map((item, at) => (at === index ? next : item));
  const revised = {...allocation, allocationId: `${allocation.allocationId}+p12-${digest({beatId, candidateId, row}).slice(0, 12)}`, beats};
  const undo = {previousAllocationId: allocation.allocationId, beatId, previousRow: row, expectedCandidateId: candidateId, beforeHash};
  return {allocation: revised, undo, beforeHash, afterHash: digest(revised)};
}

export function restoreBeat({allocation, undo} = {}) {
  const rows = (allocation?.beats || []).map((row, index) => ({row, index})).filter(item => item.row.beatId === undo?.beatId && item.row.candidateId === undo.expectedCandidateId);
  if (rows.length !== 1) throw qa(`cannot restore ${undo?.beatId}: the repaired row is not present exactly once`);
  const restored = {...allocation, allocationId: undo.previousAllocationId, beats: allocation.beats.map((item, at) => (at === rows[0].index ? undo.previousRow : item))};
  if (digest(restored) !== undo.beforeHash) throw qa(`restored allocation for ${undo.beatId} does not match its pre-repair hash`);
  return restored;
}

/**
 * Builds the {select, apply, rerender, revert} seams that runP12TargetedRepairLoop consumes. Stage work is injected:
 *   retrieval(args) / continuity(args)  -> choice (typically wrappers over selectP08Repair / selectNextShortlisted bound to the
 *                                          current P08 frontier, allocation shortlist and editorial client)
 *   applyChange({context, defect, choice, round}) -> {undoToken, beforeHash, afterHash}   (e.g. reallocateBeat over the P07/P08 allocation
 *                                          for media choices; retime/reframe parameter edit for operation choices)
 *   restoreChange({context, change})              -> restores the pre-change input (e.g. restoreBeat from change.applied.undoToken)
 *   recompile({context, chapters, changes})       -> P10 recompile of the affected chapters' inputs only
 *   renderChapters({context, chapters})           -> P11 render of exactly those chapters (per-chapter identity reuse keeps the rest) -> {chapters}
 *   operationTarget({defect, operation, round, history}) (optional, W519) -> {treatmentId, ...} | {reason}: resolves a retime/reframe operation to its treatment swap
 *   restoreAll({context, changes, chapters, round}) (optional) -> replaces the per-change restore + recompile + render sequence on revert; production restores a
 *                                          snapshot of the committed stage receipts, compat files and chapter folders atomically instead of recompiling
 * An unwired class returns QA_BLOCK from select so the loop escalates that defect instead of guessing.
 */
export function createRepairSeams({retrieval, continuity, applyChange, restoreChange, recompile, renderChapters, restoreAll = null, supportsOperations = false, operationTarget = null} = {}) {
  for (const [name, fn] of Object.entries({applyChange, restoreChange, recompile, renderChapters})) if (typeof fn !== "function") throw new TypeError(`P12 repair seam ${name} is required`);
  if (restoreAll !== null && typeof restoreAll !== "function") throw new TypeError("P12 repair seam restoreAll must be a function");
  if (operationTarget !== null && typeof operationTarget !== "function") throw new TypeError("P12 repair seam operationTarget must be a function");
  const dispatch = {retrieval, continuity};
  return {
    async select(args) {
      const {defect, history} = args;
      if (defect.cause === "retrieval" || defect.cause === "continuity") {
        if (typeof dispatch[defect.cause] !== "function") throw qa(`no ${defect.cause} repair seam is wired`);
        return dispatch[defect.cause](args);
      }
      if (!supportsOperations) throw qa(`no ${defect.cause} retime/reframe seam is wired`);
      return selectOperationRepair({defect, history, target: operationTarget ? ({operation}) => operationTarget({defect, operation, round: args.round, history}) : null});
    },
    apply: args => applyChange(args),
    async rerender({context, chapters, changes, round}) {
      await recompile({context, chapters, changes, round});
      const rendered = await renderChapters({context, chapters, round});
      return {chapters: rendered?.chapters || [], reused: rendered?.reused || []};
    },
    async revert({context, changes, chapters, round}) {
      if (restoreAll) { await restoreAll({context, changes, chapters, round}); return; }
      for (const change of changes) await restoreChange({context, change, round});
      await recompile({context, chapters, changes, round});
      await renderChapters({context, chapters, round});
    },
  };
}
