import assert from "node:assert/strict";
import { applyLookGrade, validateGradeColorSpacePolicy } from "./lib/look_grade.mjs";
import { validateCatalogAdoptedParams } from "../treatments/catalog_adopted.mjs";

assert.deepEqual(validateGradeColorSpacePolicy({ mediaKind: "image", inputColorSpace: "srgb", outputColorSpace: "srgb" }).valid, true);
assert.deepEqual(validateGradeColorSpacePolicy({ mediaKind: "video", inputColorSpace: "bt709", outputColorSpace: "bt709" }).valid, true);
assert.equal(validateGradeColorSpacePolicy({ mediaKind: "video", inputColorSpace: "bt2020nc", outputColorSpace: "bt709" }).valid, false, "a mismatched video color space must not enter the grade LUT");
assert.equal(validateGradeColorSpacePolicy({ mediaKind: "image", inputColorSpace: "srgb", outputColorSpace: "bt709" }).valid, false, "still grading preserves the sRGB display space");
assert.equal(validateGradeColorSpacePolicy({ mediaKind: "image", outputColorSpace: "srgb" }).valid, false, "unmeasured input color space cannot qualify");
const missingColorSpace = applyLookGrade({ inputFile: "unread-source.jpg", outputFile: "unused-output.jpg", look: "neutral-documentary", mediaKind: "image" });
assert.equal(missingColorSpace.status, "skipped", "unmeasured source color space is held without writing a grade");

const goodTitle = { title: "The North Station", fontPxAt1080: 80, safeArea: { left: 0.08, right: 0.08, top: 0.08, bottom: 0.08 } };
assert.equal(validateCatalogAdoptedParams("titlecard-calm", goodTitle, { beat: { durationSec: 4 } }).valid, true);
for (const id of ["vignelli", "swiss-grid"]) assert.equal(validateCatalogAdoptedParams(id, goodTitle, { beat: { durationSec: 4 } }).valid, true, `${id} accepts a title inside the shared safe bounds`);
const lowerThird = { ...goodTitle, source: { sourceId: "fixture-title", citation: "Synthetic title-source evidence.", sha256: "d".repeat(64), dateSourceId: "fixture-date" }, place: "North site" };
for (const id of ["lt-side-rule", "lt-accent-underline"]) assert.equal(validateCatalogAdoptedParams(id, lowerThird, { beat: { durationSec: 4 } }).valid, true, `${id} accepts a source-bound lower third inside safe bounds`);
assert.equal(validateCatalogAdoptedParams("titlecard-calm", { ...goodTitle, safeArea: { ...goodTitle.safeArea, left: 0.2 } }, { beat: { durationSec: 4 } }).valid, false, "title safe bounds have a strict maximum");
assert.equal(validateCatalogAdoptedParams("titlecard-calm", { ...goodTitle, title: "A deliberately overlong chapter heading that cannot fit within a single title safe line" }, { beat: { durationSec: 4 } }).valid, false, "title copy that overflows safe bounds is rejected");

const source = { sourceId: "fixture-archive", sourceType: "archival-image", citation: "Synthetic source for color policy tests.", sha256: "a".repeat(64) };
const grade = {
  source, sameSourceId: source.sourceId, colorSpace: "srgb", label: "Source grade comparison", fontPxAt1080: 42,
  states: [
    { file: "fixtures/source-before.png", sha256: "b".repeat(64), label: "Original grade", sourceId: source.sourceId, citation: source.citation, rightsReceipt: "d".repeat(64), colorSpace: "srgb" },
    { file: "fixtures/source-after.png", sha256: "c".repeat(64), label: "Adjusted grade", sourceId: source.sourceId, citation: source.citation, rightsReceipt: "e".repeat(64), colorSpace: "srgb" },
  ],
};
assert.equal(validateCatalogAdoptedParams("grade-split-reveal", grade).valid, true);
assert.equal(validateCatalogAdoptedParams("grade-split-reveal", { ...grade, states: [grade.states[0], { ...grade.states[1], colorSpace: "bt2020nc" }] }).valid, false, "grade plates must preserve the declared sRGB profile");
assert.equal(validateCatalogAdoptedParams("grade-split-reveal", { ...grade, states: [grade.states[0], { ...grade.states[1], sourceId: "other-source" }] }).valid, false, "grade plates must bind the exact same source");

console.log("test_color_title_parameters: PASS (grade color-space policy and title-safe bounds)");
