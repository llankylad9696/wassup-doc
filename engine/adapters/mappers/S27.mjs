import { createHash } from "node:crypto";

import { EvidenceError } from "../evidence_context.mjs";

const FINAL_STORYBOARD = "build/storyboard/final.json";
const STORYBOARD_LOCK = "build/storyboard_lock.json";
const REVIEW_SHEET = "build/semantic_qa/EP###/review_sheet.json";
const SEMANTIC_PASS = "build/semantic_qa_pass.json";
const SHA256 = /^[a-f0-9]{64}$/i;

function prior(ctx, stageId) {
  const value = ctx.prior?.[stageId];
  if (!value || typeof value !== "object") {
    throw new EvidenceError("prior_stage_missing", [`ctx.prior.${stageId} is required for S27`]);
  }
  if (value.status !== "succeeded") {
    throw new EvidenceError("prior_stage_blocked", [`ctx.prior.${stageId} has status ${value.status ?? "missing"}`]);
  }
  return value;
}

function readJsonText(ctx, relative) {
  const text = ctx.readText(relative);
  try {
    return { text, value: JSON.parse(text) };
  } catch (error) {
    throw new EvidenceError("evidence_malformed", [`${relative}: ${error.message}`]);
  }
}

export function mapInput(ctx) {
  const route = prior(ctx, "S26");
  if (route.route !== "semantic-review" || route.nextStage !== "S27") {
    throw new EvidenceError("producer_route_mismatch", ["S27 requires the current S26 semantic-review route"]);
  }
  const assembly = prior(ctx, "S25");
  const storyboard = prior(ctx, "S21");
  if (storyboard.locked !== true || !SHA256.test(storyboard.storyboardHash ?? "")) {
    throw new EvidenceError("prior_stage_malformed", ["S21 must be a locked result with storyboardHash for S27"]);
  }

  const finalRead = readJsonText(ctx, FINAL_STORYBOARD);
  const finalStoryboard = finalRead.value;
  ctx.requireEpisode(finalStoryboard.episode, FINAL_STORYBOARD);
  if (!Array.isArray(finalStoryboard.beats) || finalStoryboard.beats.length === 0) {
    throw new EvidenceError("evidence_malformed", [`${FINAL_STORYBOARD} beats must be a non-empty array`]);
  }
  const lock = readJsonText(ctx, STORYBOARD_LOCK).value;
  ctx.requireEpisode(lock.episode, STORYBOARD_LOCK);
  const finalHash = createHash("sha256").update(finalRead.text).digest("hex");
  if (lock.finalFile !== FINAL_STORYBOARD || lock.finalSha256 !== finalHash) {
    throw new EvidenceError("evidence_inconsistent", [`${STORYBOARD_LOCK} is stale or not bound to ${FINAL_STORYBOARD}`]);
  }

  const sheetRelative = REVIEW_SHEET.replaceAll("EP###", ctx.episode);
  const sheetRead = readJsonText(ctx, sheetRelative);
  const sheet = sheetRead.value;
  ctx.requireEpisode(sheet.episode, sheetRelative);
  if (typeof sheet.producerRunId !== "string" || !sheet.producerRunId.trim() || !Array.isArray(sheet.frames) || sheet.frames.length === 0) {
    throw new EvidenceError("evidence_malformed", [`${sheetRelative} requires producerRunId and a non-empty frames array`]);
  }

  const pass = readJsonText(ctx, SEMANTIC_PASS).value;
  ctx.requireEpisode(pass.episode, SEMANTIC_PASS);
  if (typeof pass.reviewerRunId !== "string" || !pass.reviewerRunId.trim() || pass.reviewerRunId === sheet.producerRunId) {
    throw new EvidenceError("evidence_inconsistent", [`${SEMANTIC_PASS} reviewerRunId must be present and differ from producerRunId`]);
  }
  const sheetHash = createHash("sha256").update(sheetRead.text).digest("hex");
  if (pass.reviewSheetSha256 !== sheetHash || !Array.isArray(pass.verdicts)) {
    throw new EvidenceError("evidence_inconsistent", [`${SEMANTIC_PASS} is not bound to the current review sheet`]);
  }

  const frameByBeat = new Map();
  const chapters = new Map();
  for (const [index, frame] of sheet.frames.entries()) {
    if (!frame || typeof frame !== "object" || typeof frame.beat !== "string" || !frame.beat.trim() || typeof frame.chapter !== "string" || !frame.chapter.trim() || !SHA256.test(frame.frameSha256 ?? "") || !SHA256.test(frame.chapterRenderSha256 ?? "")) {
      throw new EvidenceError("evidence_malformed", [`${sheetRelative} frames[${index}] lacks beat, chapter, frameSha256, or chapterRenderSha256`]);
    }
    if (frameByBeat.has(frame.beat)) throw new EvidenceError("evidence_inconsistent", [`${sheetRelative} contains duplicate beat ${frame.beat}`]);
    const entry = { frame, index, verdict: null };
    frameByBeat.set(frame.beat, entry);
    if (!chapters.has(frame.chapter)) chapters.set(frame.chapter, []);
    chapters.get(frame.chapter).push(entry);
  }

  const ordinalFrameIndexes = new Map();
  for (const entries of chapters.values()) {
    const ordered = [...entries].sort((a, b) => Number(a.frame.midpoint) - Number(b.frame.midpoint));
    const midpoints = ordered.map((entry) => Number(entry.frame.midpoint));
    const provable = ordered.length === entries.length
      && ordered.every((entry) => Number.isFinite(Number(entry.frame.midpoint)))
      && new Set(midpoints).size === midpoints.length
      && entries.every((entry, index) => ordered[index] === entry);
    if (provable) ordered.forEach((entry, index) => ordinalFrameIndexes.set(entry.frame, index));
  }

  const verdictByBeat = new Map();
  for (const [index, verdict] of pass.verdicts.entries()) {
    if (!verdict || typeof verdict !== "object" || typeof verdict.beat !== "string" || !frameByBeat.has(verdict.beat) || !["PASS", "FAIL"].includes(verdict.verdict) || verdict.frame !== frameByBeat.get(verdict.beat).frame.frame || verdict.frameSha256 !== frameByBeat.get(verdict.beat).frame.frameSha256) {
      throw new EvidenceError("evidence_inconsistent", [`${SEMANTIC_PASS} verdicts[${index}] does not exactly bind a review-sheet frame`]);
    }
    if (verdictByBeat.has(verdict.beat)) throw new EvidenceError("evidence_inconsistent", [`${SEMANTIC_PASS} contains duplicate verdict for ${verdict.beat}`]);
    verdictByBeat.set(verdict.beat, verdict);
  }
  if (verdictByBeat.size !== frameByBeat.size) {
    throw new EvidenceError("evidence_incomplete", [`${SEMANTIC_PASS} verdict coverage ${verdictByBeat.size}/${frameByBeat.size}`]);
  }

  const renderedChapters = [];
  const reviews = [];
  for (const [chapterId, entries] of [...chapters.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const renderHash = entries[0].frame.chapterRenderSha256;
    if (entries.some((entry) => entry.frame.chapterRenderSha256 !== renderHash)) {
      throw new EvidenceError("evidence_inconsistent", [`${chapterId} frames bind different chapter render hashes`]);
    }
    const frames = entries.map((entry) => {
      let frameIndex = entry.frame.frameIndex;
      let derivedFrom;
      if (frameIndex !== undefined && (!Number.isInteger(frameIndex) || frameIndex < 0)) throw new EvidenceError("evidence_malformed", [`${sheetRelative} frameIndex must be a non-negative integer`]);
      if (frameIndex === undefined) {
        frameIndex = ordinalFrameIndexes.get(entry.frame);
        if (!Number.isInteger(frameIndex)) throw new EvidenceError("contract_producer_mismatch", [`${sheetRelative} frame ${entry.frame.beat} has no producer frameIndex and sheet order is not provably frame order`]);
        derivedFrom = `${sheetRelative}.frames ordinal (midpoint order)`;
      }
      const treatmentQa = entry.frame.intent?.treatment_qa;
      if (treatmentQa?.treatmentLineage !== undefined && !Array.isArray(treatmentQa.treatmentLineage)) throw new EvidenceError("evidence_malformed", [`${sheetRelative} frame ${entry.frame.beat} treatment_qa.treatmentLineage must be an array`]);
      return { frameIndex, sha256: entry.frame.frameSha256, ...(treatmentQa?.treatmentLineage?.length ? { treatmentLineage: structuredClone(treatmentQa.treatmentLineage) } : {}), ...(derivedFrom ? { derivedFrom } : {}) };
    });
    const verdicts = entries.map((entry) => verdictByBeat.get(entry.frame.beat));
    const failed = verdicts.filter((verdict) => verdict.verdict === "FAIL");
    if (failed.some((verdict) => typeof verdict.note !== "string" || !verdict.note.trim())) {
      throw new EvidenceError("evidence_malformed", [`${SEMANTIC_PASS} failed verdicts must include notes`]);
    }
    renderedChapters.push({ chapterId, renderHash, frames });
    reviews.push({
      chapterId,
      renderHash,
      reviewerId: pass.reviewerRunId,
      decision: failed.length === 0 ? "pass" : "fail",
      frameChecks: frames.map((frame) => frame.frameIndex),
      treatmentLineage: frames.flatMap((frame) => frame.treatmentLineage ?? []),
      findings: failed.map((verdict) => verdict.note)
    });
  }

  return { route, assembly, storyboard, producerId: sheet.producerRunId, reviewerId: pass.reviewerRunId, renderedChapters, reviews };
}
