import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {deriveEditRhythmBudgets,materializeEditRhythmPlan,validateEditRhythmPlan,validateAllocationFitsRhythm,computeTimelineDensity,assertTimelineDensity,loadEditRhythmPolicy,RHYTHM_P10_INVARIANTS} from "./lib/edit_rhythm.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {validateCriticDefect,PACING_RUBRIC_PROMPT} from "./lib/p12_critic_defect.mjs";
import {defectMapFromWatchthrough,runP12TargetedRepairLoop} from "./lib/p12_targeted_repair.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
const strategyConfig = readJson("build/config/domain_strategies.json");
const loadedPolicy = loadEditRhythmPolicy(root);
const policy = loadedPolicy.policy;
const brief = "The channel serves curious adults who want clear explanations, useful context, and enough quiet time to absorb each idea.";
const beatRows = [
  {beatId: "beat-hook", sectionId: "opening", startMs: 0, endMs: 2_000},
  {beatId: "beat-payoff", sectionId: "opening", startMs: 2_000, endMs: 300_000},
];

function sourceHashes(standards, suffix) {
  return {
    channelStandards: {path: standards.__file, sha256: standards.__sha256},
    channelProfile: {path: `fixtures/${suffix}/channel_profile.json`, sha256: sha(`${suffix}-profile`)},
    audienceBrief: {path: `fixtures/${suffix}/AUDIENCE_STYLE.md`, sha256: sha(`${suffix}-audience`)},
    domainStrategy: {path: "build/config/domain_strategies.json", sha256: sha(fs.readFileSync(path.join(root, "build/config/domain_strategies.json")))},
    rhythmPolicy: loadedPolicy.source,
    rhythmImplementation: {path: "build/tools/lib/edit_rhythm.mjs", sha256: sha(fs.readFileSync(path.join(root, "build/tools/lib/edit_rhythm.mjs")))},
  };
}

function makeStandards(file, mutate = null) {
  const standards = readJson(file);
  if (mutate) mutate(standards);
  standards.__file = file;
  standards.__sha256 = sha(JSON.stringify(standards));
  return standards;
}

function derive(standards, strategyId, reading_speed, suffix) {
  return deriveEditRhythmBudgets({standards, strategyId, strategyRaw: strategyConfig.strategies[strategyId], audienceProfile: {reading_speed}, audienceBrief: brief,
    sections: [{sectionId: "opening", startMs: 0, endMs: 300_000, beatIds: beatRows.map(row => row.beatId)}],
    sourceHashes: sourceHashes(standards, suffix), policy, policySource: loadedPolicy.source});
}

function validPlan(bounds) {
  return materializeEditRhythmPlan({episodeId: "EP123", bounds, beats: beatRows, policy, directorReceipt: {provider: "claude-local", model: "claude-opus-5-5", requestId: "rhythm-test-request", decisionHash: sha("director decision"), budgetReservationId: null, routeEvidence: {provider: "claude-local", selectedModel: "claude-opus-5-5", requestId: "rhythm-test-request"}}, draft: {
    sections: [{sectionId: "opening", heroBeatIds: ["beat-hook"], intensityCurve: [{beatId: "beat-hook", intensity: 0.9}, {beatId: "beat-payoff", intensity: 0.2}], restWindows: [{afterBeatId: "beat-hook", beatId: "beat-payoff"}]}],
    hookPlan: {openingBeatId: "beat-hook", payoffBeatId: "beat-payoff", patternChangeBeatIds: []},
  }});
}

function allocationFor(plan, treatments = []) {
  return {schemaVersion: "StoryboardAllocationV1", episodeId: "EP123", beats: beatRows.map((row, index) => ({...row, wordStartMs: row.startMs, wordEndMs: row.endMs, opportunityIds: index === 0 ? ["signature-opportunity"] : [], candidateId: `candidate-${index}`, treatmentId: "video", parameterOptions: []}))};
}

function density({plan, allocation, overlays = [], requirements = [], renderGraph = null} = {}) {
  return computeTimelineDensity({episodeId: "EP123", rhythmPlan: plan, allocation, overlays: {schemaVersion: "OverlayResolutionV1", overlays}, requirements, renderGraph,
    treatmentCategories: {"map-route": "maps", "object-3d": "threeDimensional", "title-card": "text", "lower-third": "text"}, policy});
}

const standardsA = makeStandards("build/fixtures/video1_s06/channel_standards.json");
const standardsB = makeStandards("build/tools/fixtures/w358_real/research/channels/engineering-megaprojects/channel_standards.json", standards => {
  standards.metrics["visual.cutsPerMinute.hook_0_30s"].competitorDistribution.median = 7.5;
  standards.metrics["visual.shotLengthSec.hook_0_30s"].competitorDistribution.median = 7.5;
});
const boundsA = derive(standardsA, "engineering-megaprojects", "medium", "engineering-fixture");
const boundsB = derive(standardsB, "true-crime-investigative", "slow", "investigative-fixture");
assert.notEqual(boundsA.sections[0].graphicsBudget.overlaysPerMinute, boundsB.sections[0].graphicsBudget.overlaysPerMinute, "different channel standards must produce different graphic budgets");
assert.notEqual(boundsA.sections[0].readingTimeFloorSecPerWord, boundsB.sections[0].readingTimeFloorSecPerWord, "audience reading speed must change the read-time floor");
assert.equal(boundsA.sections[0].sources.cutsPerMinute.path, standardsA.__file);
assert.equal(boundsA.sections[0].sources.readingTimeFloorSecPerWord.path, "fixtures/engineering-fixture/channel_profile.json");

const plan = validPlan(boundsA);
const planErrors = validateEditRhythmPlan(plan, boundsA, beatRows, policy);
assert.deepEqual(planErrors, []);
const planSchema = readJson("build/schemas/EditRhythmPlanV1.schema.json");
assert.deepEqual(validateSchema(plan, planSchema), []);
const outside = structuredClone(plan);
outside.sections[0].graphicsBudget.overlaysPerMinute += 1;
assert.ok(validateEditRhythmPlan(outside, boundsA, beatRows, policy).some(error => /graphics budget changed/.test(error)));

const allocation = allocationFor(plan);
const allowedOverlay = {optionId: "hero-map", beatId: "beat-hook", treatmentId: "map-route", kind: "map", wordStartMs: 0, wordEndMs: 2_000, entityId: "ship"};
assert.deepEqual(validateAllocationFitsRhythm({allocation, overlays: {overlays: [allowedOverlay]}, rhythmPlan: plan, requirements: [{opportunityId: "signature-opportunity", beatId: "beat-hook", kind: "signature"}], treatmentCategories: {"map-route": "maps"}, policy}), []);
assert.ok(validateAllocationFitsRhythm({allocation, overlays: {overlays: [{...allowedOverlay, beatId: "beat-payoff", wordStartMs: 2_000, wordEndMs: 5_000}]}, rhythmPlan: plan, requirements: [], treatmentCategories: {"map-route": "maps"}, policy}).some(error => /outside a declared hero/.test(error)));
assert.ok(validateAllocationFitsRhythm({allocation: {...allocation, beats: allocation.beats.map(beat => beat.beatId === "beat-payoff" ? {...beat, opportunityIds: ["signature-opportunity"]} : beat)}, rhythmPlan: plan,
  requirements: [{opportunityId: "signature-opportunity", beatId: "beat-payoff", kind: "signature"}], treatmentCategories: {}, policy}).some(error => /signature treatment .* outside a declared hero/.test(error)));

assert.equal(RHYTHM_P10_INVARIANTS.length, 8);
const reportSchema = readJson("build/schemas/TimelineDensityReportV1.schema.json");
const planted = [
  ["one text graphic plus captions", density({plan, allocation: {...allocation, beats: [
    {...allocation.beats[0], treatmentId: "title-card", wordStartMs: 0, wordEndMs: 5_000, parameterOptions: [{name: "text", value: "A clear title"}, {name: "bounds", value: {x: 0.1, y: 0.1, width: 0.3, height: 0.2}}]},
    {...allocation.beats[0], treatmentId: "lower-third", wordStartMs: 0, wordEndMs: 5_000, parameterOptions: [{name: "text", value: "Captain Ada"}, {name: "entityId", value: "captain-ada"}, {name: "bounds", value: {x: 0.5, y: 0.1, width: 0.3, height: 0.2}}]},
  ]}}), "CONCURRENT_TEXT_GRAPHICS"],
  ["animated overlay count outside hero", density({plan, allocation, overlays: [
    {optionId: "anim-a", beatId: "beat-payoff", treatmentId: "animated-orbit", wordStartMs: 5_000, wordEndMs: 15_000, kind: "motion", parameterOptions: [{name: "bounds", value: {x: 0.1, y: 0.1, width: 0.2, height: 0.2}}]},
    {optionId: "anim-b", beatId: "beat-payoff", treatmentId: "animated-wipe", wordStartMs: 5_000, wordEndMs: 15_000, kind: "motion", parameterOptions: [{name: "bounds", value: {x: 0.5, y: 0.1, width: 0.2, height: 0.2}}]},
  ]}), "ANIMATED_OVERLAYS_OUTSIDE_HERO"],
  ["minimum text read time", density({plan, allocation: {...allocation, beats: [
    {...allocation.beats[0], treatmentId: "title-card", wordStartMs: 0, wordEndMs: 1_000, parameterOptions: [{name: "text", value: "one two three four five six seven eight nine ten"}, {name: "bounds", value: {x: 0.1, y: 0.1, width: 0.3, height: 0.2}}]},
  ]}}), "TEXT_READ_TIME_TOO_SHORT"],
  ["repeat introduction lower third", density({plan, allocation: {...allocation, beats: [
    {...allocation.beats[1], treatmentId: "lower-third", wordStartMs: 5_000, wordEndMs: 15_000, entityId: "captain-ada", parameterOptions: [{name: "kind", value: "lower-third"}, {name: "entityId", value: "captain-ada"}, {name: "text", value: "Captain Ada"}, {name: "bounds", value: {x: 0.1, y: 0.1, width: 0.3, height: 0.2}}]},
  ]}, requirements: [{entityId: "captain-ada", wordStartMs: 0}] }), "REPEAT_INTRODUCTION_LOWER_THIRD"],
  ["caption safe-area collision", density({plan, allocation: {...allocation, beats: [
    {...allocation.beats[0], treatmentId: "title-card", wordStartMs: 0, wordEndMs: 5_000, parameterOptions: [{name: "text", value: "Clear title"}, {name: "bounds", value: {x: 0.1, y: 0.8, width: 0.8, height: 0.15}}]},
  ]}}), "CAPTION_SAFE_AREA_COLLISION"],
  ["subject-region collision", density({plan, allocation: {...allocation, beats: [
    {...allocation.beats[0], treatmentId: "title-card", wordStartMs: 0, wordEndMs: 5_000, parameterOptions: [{name: "text", value: "Clear title"}, {name: "bounds", value: {x: 0.2, y: 0.2, width: 0.3, height: 0.2}}]},
  ]}, renderGraph: {nodes: [{kind: "visual", beatId: "beat-hook", treatmentId: "title-card", treatmentParameters: {subjectRegion: {x: 0.2, y: 0.2, width: 0.2, height: 0.1}}}]}}), "SUBJECT_REGION_COLLISION"],
  ["same treatment inside spacing", density({plan, allocation, overlays: [
    {optionId: "map-a", beatId: "beat-hook", treatmentId: "map-route", wordStartMs: 0, wordEndMs: 2_000, kind: "map", parameterOptions: [{name: "bounds", value: {x: 0.1, y: 0.1, width: 0.2, height: 0.2}}]},
    {optionId: "map-b", beatId: "beat-payoff", treatmentId: "map-route", wordStartMs: 5_000, wordEndMs: 10_000, kind: "map", parameterOptions: [{name: "bounds", value: {x: 0.5, y: 0.1, width: 0.2, height: 0.2}}]},
  ]}), "SAME_TREATMENT_INSIDE_SPACING"],
  ["heavy beat without following rest", density({plan: {...plan, sections: [{...plan.sections[0], restWindows: []}]}, allocation}), "HEAVY_BEAT_WITHOUT_REST"],
  ["hero count outside strategy band", density({plan: {...plan, heroBeatIds: [], sections: [{...plan.sections[0], heroBeatIds: []}]}, allocation}), "HERO_COUNT_OUTSIDE_STRATEGY_BAND"],
];
for (const [label, report, expectedCode] of planted) {
  assert.equal(report.status, "FAIL", `${label}: report should fail closed`);
  assert.ok(report.violations.some(row => row.code === expectedCode), `${label}: missing ${expectedCode}`);
  assert.throws(() => assertTimelineDensity(report), error => error.code === "QA_BLOCK" && error.densityReport === report, `${label}: P10 gate should block`);
}
assert.deepEqual(validateSchema(planted[0][1], reportSchema), []);

const pacingDefect = {problem: "The graphics overwhelm this section and the hero moment does not land.", modality: "image/jpeg", severity: "major", timestamp: 0, timestampEnd: 5,
  beatId: "beat-payoff", chapterId: "chapter-b", cause: "pacing", recommendedAction: "retime", replacementConstraints: {note: "Reduce graphic density and leave a clear rest."},
  pacingRubric: {sectionId: "chapter-b", overwhelming: true, underDressed: false, heroLanded: "no", breathing: false}};
assert.deepEqual(validateCriticDefect(pacingDefect, {verdict: "FAIL", sample: {beat: "beat-payoff", chapterId: "chapter-b", window: [0, 5]}}), []);
assert.match(PACING_RUBRIC_PROMPT, /overwhelming.*underDressed.*heroLanded.*breathing/s);
const sheet = {schemaVersion: 1, episode: "EP123", finalSha256: sha("final"), samples: [{beat: "beat-payoff", chapterId: "chapter-b", window: [0, 5], intent: {}}]};
const review = {schemaVersion: 1, episode: "EP123", finalSha256: sheet.finalSha256, reviewerRunId: "reviewer-2", inputHashes: {"beat-payoff": "input-hash"},
  verdicts: [{beat: "beat-payoff", verdict: "FAIL", narrationVisualMatch: true, textOverflow: false, reviewInputSha256: "input-hash", defect: pacingDefect}]};
const defects = defectMapFromWatchthrough({sheet, review});
assert.equal(defects[0].cause, "pacing");
assert.equal(defects[0].recommendedAction, "retime");
assert.equal(defects[0].chapterId, "chapter-b");
const tempRoot = path.join(root, `.w763-test-${crypto.randomUUID()}`);
assert.ok(tempRoot.startsWith(`${root}${path.sep}`));
fs.mkdirSync(tempRoot, {recursive: false});
try {
  let attempts = 0, selected = null, rerendered = null;
  const targeted = await runP12TargetedRepairLoop({context: {root: tempRoot, episode: "EP123", runId: "run-v1-" + "a".repeat(64)}, maxRounds: 1,
    attempt: async () => { attempts++; if (attempts === 1) throw Object.assign(new Error("final watch-through failed for beat beat-payoff"), {code: "QA_BLOCK"}); return {status: "PASS"}; },
    observe: async () => ({sheet, review, defects}),
    select: async ({defect}) => { selected = defect; return {chapterId: defect.chapterId, beatId: defect.beatId, deterministic: true, operation: "retime", parameters: {treatmentId: "still-motion"}}; },
    apply: async () => ({undoToken: "undo", beforeHash: sha("before"), afterHash: sha("after")}),
    rerender: async ({chapters}) => {rerendered=chapters; return {chapters};}, revert: async () => {},
  });
  assert.equal(targeted.status, "PASS");
  assert.equal(selected.cause, "pacing");
  assert.deepEqual(rerendered, ["chapter-b"]);
} finally {
  const resolved = path.resolve(tempRoot);
  assert.ok(resolved.startsWith(`${root}${path.sep}`));
  fs.rmSync(resolved, {recursive: true, force: true});
}

console.log("W763 edit rhythm tests PASS");
