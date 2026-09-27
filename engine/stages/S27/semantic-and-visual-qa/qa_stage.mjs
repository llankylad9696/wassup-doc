import { STAGE_STATUS } from "../../../contracts/stage_contract.mjs";
import { blocked, digest, result } from "../../S08/media-provider-preflight/media_common.mjs";
import { SEMANTIC_QA_SCHEMA_VERSION, validateSemanticQaInput } from "./qa_contract.mjs";

/** Deterministic QA boundary. It consumes already-rendered evidence and never renders or performs I/O. */
export function runSemanticQa(input = {}) {
  const shape = validateSemanticQaInput(input);
  if (!shape.valid) return blocked("S27", input, "invalid_input", shape.errors);

  const chapters = [...input.renderedChapters].sort((a, b) => a.chapterId.localeCompare(b.chapterId));
  const reviewsByChapter = new Map();
  for (const review of input.reviews) {
    if (reviewsByChapter.has(review.chapterId)) return blocked("S27", input, "duplicate_review", [`${review.chapterId}: more than one current review`]);
    reviewsByChapter.set(review.chapterId, review);
  }
  const chapterIds = new Set(chapters.map((chapter) => chapter.chapterId));
  const missing = chapters.filter((chapter) => !reviewsByChapter.has(chapter.chapterId)).map((chapter) => chapter.chapterId);
  const unknown = [...reviewsByChapter.keys()].filter((chapterId) => !chapterIds.has(chapterId));
  if (missing.length > 0 || unknown.length > 0) {
    return blocked("S27", input, "review_coverage_incomplete", [
      ...missing.map((id) => `${id}: current independent review is required`),
      ...unknown.map((id) => `${id}: review does not bind a rendered chapter`)
    ], { missingChapterIds: missing, unknownChapterIds: unknown });
  }
  const staleReviews = chapters.filter((chapter) => reviewsByChapter.get(chapter.chapterId).renderHash.toLowerCase() !== (chapter.renderHash ?? chapter.mediaSha256).toLowerCase());
  if (staleReviews.length > 0) {
    return blocked("S27", input, "review_render_mismatch", staleReviews.map((chapter) => `${chapter.chapterId}: review does not bind the current rendered bytes`), {
      staleChapterIds: staleReviews.map((chapter) => chapter.chapterId),
    });
  }
  const frameCoverageErrors = [];
  for (const chapter of chapters) {
    const checked = new Set(reviewsByChapter.get(chapter.chapterId).frameChecks);
    const expected = new Set(chapter.frames.map((frame) => frame.frameIndex));
    for (const frameIndex of expected) if (!checked.has(frameIndex)) frameCoverageErrors.push(`${chapter.chapterId}: rendered frame ${frameIndex} has no current review`);
    for (const frameIndex of checked) if (!expected.has(frameIndex)) frameCoverageErrors.push(`${chapter.chapterId}: review references unknown rendered frame ${frameIndex}`);
  }
  if (frameCoverageErrors.length > 0) {
    return blocked("S27", input, "review_frame_coverage_incomplete", frameCoverageErrors);
  }
  const failed = chapters.filter((chapter) => reviewsByChapter.get(chapter.chapterId).decision !== "pass");
  if (failed.length > 0) {
    return blocked("S27", input, "qa_findings", failed.map((chapter) => `${chapter.chapterId}: repair findings require a changed S25 assembly`), {
      repairRoute: "S25",
      failedChapterIds: failed.map((chapter) => chapter.chapterId),
      findings: failed.map((chapter) => ({ chapterId: chapter.chapterId, findings: reviewsByChapter.get(chapter.chapterId).findings }))
    });
  }
  const reviewSheet = {
    schemaVersion: SEMANTIC_QA_SCHEMA_VERSION,
    runIdentity: input.runIdentity,
    projectIdentity: input.projectIdentity,
    episodeIdentity: input.episodeIdentity,
    exactHead: input.actualHead.toLowerCase(),
    storyboardHash: input.storyboard.storyboardHash,
    reviewerId: input.reviewerId,
    producerId: input.producerId,
    chapters: chapters.map((chapter) => ({
      chapterId: chapter.chapterId,
      renderHash: (chapter.renderHash ?? chapter.mediaSha256).toLowerCase(),
      frameCount: chapter.frames.length,
      decision: "pass"
    }))
  };
  return result("S27", input, {
    schemaVersion: SEMANTIC_QA_SCHEMA_VERSION,
    status: STAGE_STATUS.SUCCEEDED,
    completeCoverage: true,
    zeroFails: true,
    reviewSheet,
    semanticQaHash: digest(reviewSheet),
    outputTargets: ["build/semantic_qa/EP###/review_sheet.json", "build/semantic_qa_pass.json"],
    errors: []
  });
}

export const executeSemanticQa = runSemanticQa;
