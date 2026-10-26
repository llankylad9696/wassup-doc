// W512 footage-availability feedback. After P06 the engine knows, per chapter, how many base shots have an accepted
// (usable) candidate. When a chapter falls below the configured ratio it emits CoverageFeedbackV1: the weak shots plus
// what WAS found for neighbouring shots. P03's visual planner reads the sticky `replanRequests` on the next run and
// re-plans only those shots toward available material. Narration and facts are never touched; only visualPlan changes.
//
// The file is keyed by the narration's base-shot span identity, so it is run-independent (a rerun has a new runId) and
// is ignored automatically when the narration changes. Requests are sticky: once a weak shot has been re-planned and its
// coverage recovered, the request stays so a later run does not silently revert the shot to the plan that failed.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validate as validateSchema} from "./schema_check.mjs";

const schema = JSON.parse(fs.readFileSync(new URL("../../schemas/CoverageFeedbackV1.schema.json", import.meta.url), "utf8"));
const sha = value => `sha256:${crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex")}`;
const fail = (code, message) => Object.assign(new Error(message), {code});
const isBase = row => row?.kind === "base";

export const sourceSpansHash = rows => sha((rows || []).filter(isBase).map(row => [row.opportunityId, row.sourceSpan?.wordIds]));
export const validateCoverageFeedback = value => validateSchema(value, schema);

export function loadCoverageFeedbackPolicy(root) {
  let policy;
  try { policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/coverage_feedback.json"), "utf8")); }
  catch (error) { throw fail("SCHEMA_MISMATCH", `coverage feedback policy is unreadable: ${error.message}`); }
  const ratio = policy?.minimumAcceptedRatio, attempts = policy?.maxReplanAttemptsPerShot, material = policy?.maxAvailableMaterialPerShot;
  if (policy?.schemaVersion !== "CoverageFeedbackPolicyV1" || !(typeof ratio === "number" && ratio > 0 && ratio <= 1) || !Number.isInteger(attempts) || attempts < 1 || attempts > 5 || !Number.isInteger(material) || material < 1 || material > 20)
    throw fail("SCHEMA_MISMATCH", "coverage feedback policy is invalid");
  return policy;
}

export const coverageFeedbackPath = (root, episodeId, spansHash) =>
  path.join(root, "build/runtime/pipeline", episodeId, "coverage_feedback", `${String(spansHash).replace(/^sha256:/, "").slice(0, 24)}.json`);
export const optionCoveragePath = (root, episodeId, spansHash) =>
  path.join(root, "build/runtime/pipeline", episodeId, "coverage_feedback", `${String(spansHash).replace(/^sha256:/, "").slice(0, 24)}.options.json`);

export function loadOptionCoverageFeedback({root, episodeId, sourceSpansHash: spans}) {
  const file = optionCoveragePath(root, episodeId, spans);
  let value;
  try { value = JSON.parse(fs.readFileSync(file, "utf8")); } catch (error) { if (error?.code === "ENOENT") return null; throw fail("SCHEMA_MISMATCH", `option coverage ${file} is unreadable: ${error.message}`); }
  if (value?.schemaVersion !== "P04OptionCoverageV1" || value.episodeId !== episodeId || value.sourceSpansHash !== spans || !Array.isArray(value.rows)) throw fail("SCHEMA_MISMATCH", `option coverage ${file} is invalid`);
  for (const row of value.rows) if (!row?.requirementId || !Number.isInteger(row.optionRank) || row.optionRank < 1 || !["sourced", "searched-empty", "deferred", "not-searched", "not-routed"].includes(row.status) || !Number.isSafeInteger(row.candidateCount) || row.candidateCount < 0) throw fail("SCHEMA_MISMATCH", `option coverage ${file} has a malformed row`);
  return value;
}

export function emitOptionCoverageFeedback({context, opportunities, rows, planHash = null}) {
  if (!context?.root || !context?.episode || !Array.isArray(opportunities) || !Array.isArray(rows)) throw new TypeError("option coverage feedback inputs are invalid");
  const spans = sourceSpansHash(opportunities), value = {schemaVersion: "P04OptionCoverageV1", episodeId: context.episode, runId: context.runId, sourceSpansHash: spans, planHash, rows};
  const file = optionCoveragePath(context.root, context.episode, spans);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
  return {value, file};
}

/** Candidates found for the nearest other shots of the chapter (same beat first); these show what material exists. */
function foundInsteadFor(index, shots, usable, limit) {
  const order = shots.map((row, other) => ({row, other})).filter(item => item.other !== index && (usable.get(item.row.opportunityId) || []).length)
    .sort((a, b) => (Number(b.row.beatId === shots[index].beatId) - Number(a.row.beatId === shots[index].beatId)) || Math.abs(a.other - index) - Math.abs(b.other - index) || a.other - b.other);
  const found = [];
  for (const {row} of order) for (const candidate of usable.get(row.opportunityId)) {
    const plan = row.visualPlan || {};
    found.push({opportunityId: row.opportunityId, candidateId: candidate.candidateId, treatmentOptions: [...(candidate.treatmentOptions || [])], idealShot: plan.idealShot ?? null, visualRole: plan.visualRole ?? null, subject: plan.subject ?? null, place: plan.place ?? null});
    if (found.length >= limit) return found;
  }
  return found;
}

/** Pure: per-chapter report plus sticky replan requests merged over the prior feedback for the same narration. */
export function buildCoverageFeedback({episodeId, runId, opportunities, summary, policy, previous = null}) {
  if (!Array.isArray(opportunities) || !Array.isArray(summary?.usable) || !/^[a-f0-9]{64}$/.test(summary.planHash || "") || !policy || !(policy.minimumAcceptedRatio > 0 && policy.minimumAcceptedRatio <= 1))
    throw new TypeError("coverage feedback inputs are invalid");
  const spans = sourceSpansHash(opportunities), chapters = new Map();
  for (const row of opportunities.filter(isBase)) {
    if (!row.opportunityId || !row.chapterId || !row.beatId) throw new TypeError("base shot identity is incomplete");
    if (!chapters.has(row.chapterId)) chapters.set(row.chapterId, []);
    chapters.get(row.chapterId).push(row);
  }
  const usable = new Map();
  for (const row of summary.usable) { if (!usable.has(row.opportunityId)) usable.set(row.opportunityId, []); usable.get(row.opportunityId).push(row); }
  const reportRows = [], weak = [];
  for (const [chapterId, shots] of chapters) {
    const accepted = shots.filter(row => (usable.get(row.opportunityId) || []).length > 0).length, acceptedRatio = accepted / shots.length;
    const weakShots = acceptedRatio < policy.minimumAcceptedRatio
      ? shots.flatMap((row, index) => (usable.get(row.opportunityId) || []).length ? [] : [{opportunityId: row.opportunityId, beatId: row.beatId, idealShot: row.visualPlan?.idealShot || null, foundInstead: foundInsteadFor(index, shots, usable, policy.maxAvailableMaterialPerShot)}])
      : [];
    reportRows.push({chapterId, accepted, total: shots.length, acceptedRatio, weakShots});
    for (const shot of weakShots) weak.push({...shot, chapterId});
  }
  const chapterOf = new Map(opportunities.filter(isBase).map(row => [row.opportunityId, row.chapterId]));
  const prior = previous && previous.sourceSpansHash === spans ? previous.replanRequests.filter(row => chapterOf.has(row.opportunityId)) : [];
  const requests = new Map(prior.map(row => [row.opportunityId, row]));
  for (const shot of weak) {
    const existing = requests.get(shot.opportunityId);
    if (!existing) { requests.set(shot.opportunityId, {opportunityId: shot.opportunityId, beatId: shot.beatId, chapterId: shot.chapterId, idealShot: shot.idealShot, foundInstead: shot.foundInstead, attempts: 1, requestedAgainstPlanHash: summary.planHash, firstRunId: runId, runId}); continue; }
    // Same plan state (a retry of P06 without a re-plan) is not a new attempt; a changed plan that is still weak is.
    if (existing.requestedAgainstPlanHash === summary.planHash || existing.attempts >= policy.maxReplanAttemptsPerShot) continue;
    requests.set(shot.opportunityId, {...existing, idealShot: shot.idealShot, foundInstead: shot.foundInstead, attempts: existing.attempts + 1, requestedAgainstPlanHash: summary.planHash, runId});
  }
  const feedback = {schemaVersion: "CoverageFeedbackV1", episodeId, runId, sourceSpansHash: spans, inventoryPlanHash: summary.planHash, minimumAcceptedRatio: policy.minimumAcceptedRatio, chapters: reportRows, replanRequests: [...requests.values()].sort((a, b) => a.opportunityId.localeCompare(b.opportunityId))};
  const errors = validateCoverageFeedback(feedback);
  if (errors.length) throw new TypeError(`invalid coverage feedback: ${errors.join("; ")}`);
  return feedback;
}

/** Read the feedback for exactly this narration; null when none exists or the narration changed. A corrupt file is an error. */
export function loadCoverageFeedback({root, episodeId, sourceSpansHash: spans}) {
  const file = coverageFeedbackPath(root, episodeId, spans);
  let text;
  try { text = fs.readFileSync(file, "utf8"); } catch (error) { if (error?.code === "ENOENT") return null; throw error; }
  let value;
  try { value = JSON.parse(text); } catch (error) { throw fail("SCHEMA_MISMATCH", `coverage feedback ${file} is not JSON: ${error.message}`); }
  const errors = validateCoverageFeedback(value);
  if (errors.length) throw fail("SCHEMA_MISMATCH", `coverage feedback ${file} is invalid: ${errors.join("; ")}`);
  return value.sourceSpansHash === spans && value.episodeId === episodeId ? value : null;
}

/**
 * Build and atomically write the feedback after P06. Advisory: a failure here is reported loudly but never replaces the
 * stage's own gate result, so callers get null back and the P06 outcome (pass or COVERAGE_BLOCK) is unchanged.
 */
export function emitCoverageFeedback({context, opportunities, summary}) {
  try {
    const policy = loadCoverageFeedbackPolicy(context.root), spans = sourceSpansHash(opportunities);
    const previous = loadCoverageFeedback({root: context.root, episodeId: context.episode, sourceSpansHash: spans});
    const feedback = buildCoverageFeedback({episodeId: context.episode, runId: context.runId, opportunities, summary, policy, previous});
    const file = coverageFeedbackPath(context.root, context.episode, spans);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const temp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, `${JSON.stringify(feedback, null, 2)}\n`);
    fs.renameSync(temp, file);
    return {feedback, file};
  } catch (error) {
    console.error(`coverage feedback was not written (advisory, stage result unchanged): ${String(error?.message || error).slice(0, 400)}`);
    return null;
  }
}
