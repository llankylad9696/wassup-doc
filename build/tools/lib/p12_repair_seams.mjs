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

/** Pacing / text-overflow defects: deterministic operation, skipping any operation already tried and reverted on this beat. */
export function selectOperationRepair({defect, history} = {}) {
  const tried = new Set(history?.operations?.[defect?.beatId] || []), operation = (CAUSE_OPERATIONS[defect?.cause] || []).find(name => !tried.has(name));
  if (!operation) throw qa(`no untried ${defect?.cause} operation remains for ${defect?.beatId}`);
  return {chapterId: defect.chapterId, beatId: defect.beatId, operation, deterministic: true,
    parameters: {timestamp: defect.timestamp, timestampEnd: defect.timestampEnd, constraints: defect.replacementConstraints}};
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
 *   restoreAll({context, changes, chapters, round}) (optional) -> replaces the per-change restore + recompile + render sequence on revert; production restores a
 *                                          snapshot of the committed stage receipts, compat files and chapter folders atomically instead of recompiling
 * An unwired class returns QA_BLOCK from select so the loop escalates that defect instead of guessing.
 */
export function createRepairSeams({retrieval, continuity, applyChange, restoreChange, recompile, renderChapters, restoreAll = null, supportsOperations = false} = {}) {
  for (const [name, fn] of Object.entries({applyChange, restoreChange, recompile, renderChapters})) if (typeof fn !== "function") throw new TypeError(`P12 repair seam ${name} is required`);
  if (restoreAll !== null && typeof restoreAll !== "function") throw new TypeError("P12 repair seam restoreAll must be a function");
  const dispatch = {retrieval, continuity};
  return {
    async select(args) {
      const {defect, history} = args;
      if (defect.cause === "retrieval" || defect.cause === "continuity") {
        if (typeof dispatch[defect.cause] !== "function") throw qa(`no ${defect.cause} repair seam is wired`);
        return dispatch[defect.cause](args);
      }
      if (!supportsOperations) throw qa(`no ${defect.cause} retime/reframe seam is wired`);
      return selectOperationRepair({defect, history});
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
