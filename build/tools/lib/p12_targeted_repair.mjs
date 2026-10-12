import crypto from "node:crypto";
import fs from "node:fs";
import {atomicJson, finalWatchthroughSheetPath, safeProjectFile, sha256File, validateFinalWatchthroughReview, FINAL_WATCHTHROUGH_REVIEW} from "./final_watchthrough.mjs";

// W509: P12 critic -> targeted repair loop. A failed final watch-through no longer only blocks the run:
// the critic's per-sample verdicts become a structured, timestamped defect map; each defect is repaired
// at its own component (media re-search / next shortlisted candidate / retime-reframe), only the affected
// chapters are re-rendered, the full watch-through is re-run once, and the repair is kept only when the
// critic score improved (otherwise it is reverted). Rounds are bounded; genuinely ambiguous defects are
// escalated to a human instead of being guessed. Every decision is persisted in a provenance ledger.
// This module owns no stage artifact: all repair side effects go through the injected seams
// (see p12_repair_seams.mjs), so upstream stage outputs are never edited here.

export const DEFAULT_MAX_REPAIR_ROUNDS = 2;
export const MAX_REPAIR_ROUNDS_CEILING = 5;
export const REPAIR_LEDGER_SCHEMA = "P12TargetedRepairsV1";
export const SEVERITY_WEIGHT = Object.freeze({critical: 3, major: 2, minor: 1});
/** cause -> the only recommended actions the critic may pair with it. */
export const CAUSE_ACTIONS = Object.freeze({
  retrieval: ["re-search"], continuity: ["next-shortlist"], pacing: ["retime"], "text-overflow": ["retime-or-reframe"], ambiguous: ["human-review"],
});
/** cause -> deterministic (non-media) operations a repair may apply. */
export const CAUSE_OPERATIONS = Object.freeze({pacing: ["retime"], "text-overflow": ["reframe", "retime"]});
const EDITORIAL_MODELS = ["claude-opus-5-5", "gpt-6-astra", "gpt-6-sol"];
const DEFER_CODES = new Set(["TRANSPORT_FAILURE", "RATE_LIMIT", "AUTH_UNAVAILABLE", "QUOTA_EXHAUSTED"]);

const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const text = value => typeof value === "string" && value.trim().length > 0;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const qa = (message, extra = {}) => Object.assign(new Error(message), {code: "QA_BLOCK", ...extra});
const isWatchthroughFailure = error => error?.code === "QA_BLOCK" && /final watch-through failed/i.test(String(error.message));

export function repairLedgerPath(context) {
  if (!/^EP\d{3}$/.test(context?.episode || "") || !text(context?.runId)) throw new TypeError("repair ledger requires current episode and run");
  return `build/runtime/pipeline/${context.episode}/runs/${context.runId}/delivery/targeted_repairs.json`;
}

/** Bound comes from explicit service config, then frozen policy, then the default of two rounds. */
export function resolveMaxRounds(context, services = context?.services?.p12?.targetedRepair) {
  const value = services?.maxRounds ?? context?.policy?.p12TargetedRepair?.maxRounds ?? DEFAULT_MAX_REPAIR_ROUNDS;
  if (!Number.isInteger(value) || value < 0 || value > MAX_REPAIR_ROUNDS_CEILING) throw new TypeError(`P12 repair rounds must be an integer from 0 to ${MAX_REPAIR_ROUNDS_CEILING}`);
  return value;
}

/**
 * Structured defect map from one failed watch-through. Uses the critic's own `defect` object when it supplied
 * one; otherwise classifies only what the existing verdict fields prove (text overflow, narration/visual
 * mismatch). Anything else stays `ambiguous` and goes to a human.
 */
export function defectMapFromWatchthrough({sheet, review} = {}) {
  if (sheet?.schemaVersion !== 1 || review?.schemaVersion !== 1 || sheet.episode !== review.episode || sheet.finalSha256 !== review.finalSha256 ||
      !Array.isArray(sheet.samples) || !Array.isArray(review.verdicts) || sheet.samples.length !== review.verdicts.length) throw qa("critic evidence is incomplete or stale");
  const byBeat = new Map(review.verdicts.map(row => [row.beat, row]));
  if (byBeat.size !== sheet.samples.length) throw qa("critic observations do not uniquely cover the final watchthrough");
  return sheet.samples.flatMap(sample => {
    const row = byBeat.get(sample.beat);
    if (!row || row.reviewInputSha256 !== review.inputHashes?.[sample.beat]) throw qa(`critic observation is unbound for ${sample.beat}`);
    if (row.verdict === "PASS" && row.narrationVisualMatch === true && row.textOverflow === false) return [];
    const inferred = row.textOverflow ? ["text-overflow", "retime-or-reframe"] : row.narrationVisualMatch === false ? ["retrieval", "re-search"] : ["ambiguous", "human-review"];
    const cause = row.defect?.cause || inferred[0], action = row.defect?.recommendedAction || (row.defect?.cause ? CAUSE_ACTIONS[cause]?.[0] : inferred[1]);
    const start = Number(sample.window?.[0]), end = Number(sample.window?.[1]);
    // W515: a critic-supplied timestamp inside the segment pins the defect to the exact moment (it already passed segment validation); otherwise the segment start stands.
    const at = Number.isFinite(row.defect?.timestamp) && row.defect.timestamp >= start && row.defect.timestamp < end ? row.defect.timestamp : start;
    const defect = {
      problem: row.defect?.problem || row.note, severity: row.defect?.severity || "major",
      timestamp: at, timestampEnd: end, beatId: sample.beat, chapterId: sample.chapterId,
      cause, recommendedAction: action, replacementConstraints: row.defect?.replacementConstraints || {},
      currentCandidateIds: String(sample.intent?.sourceCandidateId || "").split(",").map(value => value.trim()).filter(Boolean),
      sourceReviewHash: digest(row),
    };
    if (!text(defect.problem) || !Number.isFinite(defect.timestamp) || !Number.isFinite(defect.timestampEnd) || defect.timestampEnd <= defect.timestamp || !text(defect.chapterId) ||
        !Object.hasOwn(SEVERITY_WEIGHT, defect.severity) || !Object.hasOwn(CAUSE_ACTIONS, defect.cause) || !CAUSE_ACTIONS[defect.cause].includes(defect.recommendedAction) ||
        !isObject(defect.replacementConstraints)) throw qa(`critic defect is malformed for ${sample.beat}`);
    return [{defectId: digest({episode: sheet.episode, finalSha256: sheet.finalSha256, beat: sample.beat, cause}).slice(0, 16), ...defect}];
  });
}

export function readCurrentCritic(context) {
  const sheetPath = finalWatchthroughSheetPath(context.episode);
  const sheetFile = safeProjectFile(context.root, sheetPath), reviewFile = safeProjectFile(context.root, FINAL_WATCHTHROUGH_REVIEW);
  if (!fs.existsSync(sheetFile) || !fs.existsSync(reviewFile)) throw qa("failed watchthrough did not leave current critic evidence");
  const sheet = JSON.parse(fs.readFileSync(sheetFile, "utf8")), review = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
  if (sheet.episode !== context.episode || review.episode !== context.episode || review.reviewSheetSha256 !== sha256File(sheetFile)) throw qa("failed watchthrough critic is not bound to current sheet");
  const validation = validateFinalWatchthroughReview({episode: context.episode, sheet, review, expectedSheetSha256: review.reviewSheetSha256});
  if (validation.errors.some(message => !message.startsWith("final watch-through failed for beat "))) throw qa(`failed watchthrough critic is malformed: ${validation.errors.join("; ")}`);
  const finalFile = safeProjectFile(context.root, sheet.final, "assembled final");
  if (!fs.existsSync(finalFile) || sha256File(finalFile) !== sheet.finalSha256) throw qa("failed watchthrough critic does not match the current final MP4");
  return {sheet, review, defects: defectMapFromWatchthrough({sheet, review})};
}

/** Severity-weighted pass score in [0, 1]; higher is better. */
export function scoreCritic(critic) {
  const total = critic?.sheet?.samples?.length, defects = critic?.defects;
  if (!total || !Array.isArray(defects) || defects.length > total) throw qa("critic score has incomplete sample coverage");
  const weighted = defects.reduce((sum, row) => sum + SEVERITY_WEIGHT[row.severity], 0);
  return {score: 1 - weighted / (total * SEVERITY_WEIGHT.critical), failedBeats: [...new Set(defects.map(row => row.beatId))].sort(), total};
}

/**
 * Exclusions the selector must honour: critic constraints, the media now on the beat, and anything already tried and reverted.
 * W519: `operations` lists every retime/reframe a beat has had applied, kept (ACCEPTED) or undone, so a beat never gets the same operation twice across
 * rounds; `treatments` lists the treatments a reverted operation swapped to, which are never offered again on that beat.
 */
export function repairHistory(ledger) {
  const excluded = {}, operations = {}, treatments = {};
  for (const round of ledger?.rounds || []) for (const row of round.decisions || []) {
    const undone = ["REVERTED", "REVERTED_ERROR"].includes(row.status);
    if (undone && row.choice?.candidateId) (excluded[row.beatId] ||= []).push(row.choice.candidateId);
    if (row.choice?.operation && (undone || row.status === "ACCEPTED")) (operations[row.beatId] ||= []).push(row.choice.operation);
    if (undone && row.choice?.operation && text(row.choice.parameters?.treatmentId)) (treatments[row.beatId] ||= []).push(row.choice.parameters.treatmentId);
  }
  return {excluded, operations, treatments};
}

function validateChoice({defect, choice, reviewerRunId, history}) {
  if (choice?.chapterId !== defect.chapterId || choice?.beatId !== defect.beatId) throw qa("selector returned an unbound repair choice");
  if (text(choice.candidateId)) {
    if (!["retrieval", "continuity"].includes(defect.cause)) throw qa(`${defect.cause} defects are repaired by operation, not by media replacement`);
    const banned = new Set([...(defect.replacementConstraints.excludeCandidateIds || []), ...defect.currentCandidateIds, ...(history.excluded[defect.beatId] || [])]);
    if (banned.has(choice.candidateId)) throw qa(`selector re-chose an excluded candidate for ${defect.beatId}`);
    const receipt = choice.selectorReceipt;
    if (!receipt || !EDITORIAL_MODELS.includes(receipt.model) || !text(receipt.requestId) || receipt.requestId === reviewerRunId) throw qa("repair choice lacks an independent configured editorial receipt");
  } else if (!(choice.deterministic === true && (CAUSE_OPERATIONS[defect.cause] || []).includes(choice.operation) && isObject(choice.parameters))) {
    throw qa(`selector returned an unsupported repair for ${defect.cause}`);
  }
}

const annotate = (error, ledger, relative) => Object.assign(error, {repairLedger: relative, repairStatus: ledger.status,
  humanReview: ledger.escalations.length ? ledger.escalations.map(row => row.defectId) : undefined});

function loadLedger(context, relative, maxRounds) {
  const file = safeProjectFile(context.root, relative, "repair ledger");
  if (fs.existsSync(file)) {
    try {
      const prior = JSON.parse(fs.readFileSync(file, "utf8"));
      if (prior.schemaVersion === REPAIR_LEDGER_SCHEMA && prior.episodeId === context.episode && prior.runId === context.runId && Array.isArray(prior.rounds)) return {...prior, escalations: prior.escalations || [], maxRounds, status: "IN_PROGRESS"};
    } catch { /* an unreadable ledger is replaced; nothing downstream trusts it without a stage receipt */ }
  }
  return {schemaVersion: REPAIR_LEDGER_SCHEMA, episodeId: context.episode, runId: context.runId, maxRounds, rounds: [], escalations: [], status: "IN_PROGRESS"};
}

/**
 * `attempt` is the full P12 pass (chapter audit, reviews, concat, watch-through, package). It runs again after every
 * applied repair, so the critic runs exactly once per attempt and its verdict doubles as the after-score.
 * Seams (all required to repair; absent -> the original block stands and the ledger says why):
 *   select({context, defect, round, history})                  -> choice, no side effects
 *   apply({context, defect, choice, round})                    -> {undoToken, beforeHash, afterHash}, reversible
 *   rerender({context, chapters, changes, round})              -> {chapters: exactly the re-rendered ones}
 *   revert({context, changes, chapters, round})                -> restore pre-repair inputs and chapter outputs
 *   settle({context, record, status})  (optional, W515)        -> called once per round when its decisions become ACCEPTED / REVERTED / REVERTED_ERROR
 *                                                                  (production records the verdict in the channel media memory); it never blocks or fails the
 *                                                                  loop: an error is written to the ledger as record.settlement and logged.
 */
export async function runP12TargetedRepairLoop({context, attempt, observe = readCurrentCritic, select, apply, rerender, revert, settle = null, maxRounds = DEFAULT_MAX_REPAIR_ROUNDS, now = () => new Date().toISOString()} = {}) {
  if (typeof attempt !== "function" || !Number.isInteger(maxRounds) || maxRounds < 0 || maxRounds > MAX_REPAIR_ROUNDS_CEILING) throw new TypeError("bounded P12 repair loop requires an attempt and zero to five rounds");
  const relative = repairLedgerPath(context), ledger = loadLedger(context, relative, maxRounds), persist = () => atomicJson(context.root, relative, ledger);
  let used = ledger.rounds.filter(row => row.decisions?.length).length;
  let pending = [...ledger.rounds].reverse().find(row => row.status === "PROVISIONAL") || null;
  persist();

  const settleRound = async (record, status) => {
    if (typeof settle !== "function") return;
    try { record.settlement = (await settle({context, record, status})) ?? null; }
    catch (error) { record.settlement = {status: "ERROR", code: error?.code || "SETTLE_FAILURE", message: String(error?.message || error).slice(0, 300)}; console.error(`P12 repair settlement was not recorded (${record.settlement.code}): ${record.settlement.message}`); }
  };
  const undo = async (record, status) => {
    if (typeof revert !== "function") throw qa("a provisional P12 repair cannot be reverted: no revert seam");
    const changes = [...record.decisions].reverse().map(row => ({defect: row.defect, choice: row.choice, applied: row.applied}));
    try { await revert({context, changes, chapters: record.chapters, round: record.round}); }
    catch (error) { record.status = "REVERT_FAILED"; ledger.status = "REVERT_FAILED"; record.error = {code: error.code || "REVERT_FAILURE", message: String(error.message).slice(0, 300)}; persist(); throw error; }
    record.decisions.forEach(row => { row.status = status; });
    await settleRound(record, status);
  };
  const escalate = (record, defect, reason) => {
    record.escalations.push({defectId: defect.defectId, reason});
    // one escalation per beat and cause across rounds: the same unresolved problem on a new final is not a new problem
    const known = ledger.escalations.find(row => row.beatId === defect.beatId && row.cause === defect.cause);
    if (known) known.lastSeenRound = record.round;
    else ledger.escalations.push({defectId: defect.defectId, beatId: defect.beatId, chapterId: defect.chapterId, timestamp: defect.timestamp, problem: defect.problem, cause: defect.cause, reason, round: record.round, lastSeenRound: record.round});
  };

  for (;;) {
    let result;
    try { result = await attempt({round: used}); }
    catch (error) {
      if (!isWatchthroughFailure(error)) { persist(); throw error; }
      const before = await observe(context), scored = scoreCritic(before);
      if (pending) {
        pending.afterScore = scored.score; pending.afterFinalSha256 = before.review.finalSha256; pending.afterFailedBeats = scored.failedBeats;
        pending.regressions = scored.failedBeats.filter(beat => !pending.beforeFailedBeats.includes(beat));
        if (!(scored.score > pending.beforeScore) || before.review.finalSha256 === pending.finalSha256) {
          await undo(pending, "REVERTED"); pending.status = "REVERTED"; ledger.status = "NO_IMPROVEMENT"; persist(); throw annotate(error, ledger, relative);
        }
        pending.decisions.forEach(row => { row.status = "ACCEPTED"; }); pending.status = "ACCEPTED"; await settleRound(pending, "ACCEPTED"); pending = null; persist();
      }
      if (!before.defects.length) throw qa("watchthrough failed without a structured defect");
      const record = {round: used + 1, startedAt: now(), finalSha256: before.review.finalSha256, reviewerRunId: before.review.reviewerRunId, defects: before.defects,
        beforeScore: scored.score, beforeFailedBeats: scored.failedBeats, chapters: [], unchangedChapters: [], decisions: [], escalations: [], status: "PENDING"};
      ledger.rounds.push(record);
      const actionable = before.defects.filter(row => row.cause !== "ambiguous" && row.recommendedAction !== "human-review");
      for (const defect of before.defects) if (!actionable.includes(defect)) escalate(record, defect, "ambiguous defect: critic could not name a component to repair");
      const stop = status => { record.status = status; ledger.status = status; persist(); return annotate(error, ledger, relative); };
      if (used >= maxRounds) throw stop("BOUND_REACHED");
      if (!actionable.length) throw stop("HUMAN_REVIEW");
      if ([select, apply, rerender, revert].some(fn => typeof fn !== "function")) throw stop("REPAIR_SEAM_UNAVAILABLE");

      const history = repairHistory(ledger), chosen = [];
      for (const defect of actionable) {
        try {
          const choice = await select({context, defect, round: record.round, history});
          validateChoice({defect, choice, reviewerRunId: before.review.reviewerRunId, history}); chosen.push({defect, choice});
        } catch (selectError) {
          if (selectError?.code !== "QA_BLOCK") { record.status = "SELECT_DEFERRED"; persist(); throw selectError; }
          escalate(record, defect, `no eligible repair: ${String(selectError.message).slice(0, 200)}`);
        }
      }
      if (!chosen.length) throw stop("HUMAN_REVIEW");

      const affected = [...new Set(chosen.map(row => row.defect.chapterId))].sort(), applied = [];
      record.chapters = affected; record.unchangedChapters = [...new Set(before.sheet.samples.map(row => row.chapterId))].filter(id => !affected.includes(id)).sort();
      try {
        for (const {defect, choice} of chosen) {
          const change = await apply({context, defect, choice, round: record.round});
          if (!text(change?.undoToken) || !text(change?.beforeHash) || !text(change?.afterHash) || change.beforeHash === change.afterHash) throw qa("targeted repair has no reversible changed input");
          const row = {defectId: defect.defectId, beatId: defect.beatId, chapterId: defect.chapterId, cause: defect.cause, defect, choice, applied: change, status: "PROVISIONAL"};
          record.decisions.push(row); applied.push({defect, choice, applied: change}); persist();
        }
        const rendered = await rerender({context, chapters: affected, changes: applied, round: record.round});
        if (JSON.stringify([...(rendered?.chapters || [])].sort()) !== JSON.stringify(affected)) throw qa("repair renderer did not return exactly the affected chapters");
      } catch (repairError) {
        // the error is recorded before the undo so the settlement (channel memory) sees why the candidate failed
        record.error = {code: repairError.code || "REPAIR_FAILURE", message: String(repairError.message).slice(0, 300)};
        if (applied.length) await undo(record, "REVERTED_ERROR");
        record.status = "REVERTED_ERROR";
        ledger.status = DEFER_CODES.has(repairError.code) ? "REPAIR_DEFERRED" : "REPAIR_FAILED"; persist(); throw repairError;
      }
      record.status = "PROVISIONAL"; pending = record; used += 1; persist();
      continue;
    }
    if (pending) {
      pending.afterScore = 1; pending.afterFailedBeats = []; pending.regressions = [];
      pending.decisions.forEach(row => { row.status = "ACCEPTED"; }); pending.status = "ACCEPTED"; await settleRound(pending, "ACCEPTED");
    }
    ledger.status = "PASS"; persist();
    return result;
  }
}
