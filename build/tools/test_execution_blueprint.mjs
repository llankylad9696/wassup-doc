#!/usr/bin/env node
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, mkdtempSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import os from "node:os";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { computeStageInputFingerprint } from "./lib/stage_input_fingerprint.mjs";

const root = resolve(import.meta.dirname, "../..");
const read = (rel) => readFileSync(resolve(root, rel), "utf8");
const fail = [];
const expectationTest = spawnSync(process.execPath, [resolve(root, "build/tools/test_expectation_provenance.mjs")], {cwd: root, encoding: "utf8", windowsHide: true});
if (expectationTest.status !== 0) fail.push(`expectation provenance static checks failed: ${expectationTest.stderr || expectationTest.stdout || expectationTest.error?.message || "unknown error"}`);
else if (expectationTest.stdout) process.stdout.write(expectationTest.stdout);
const mapText = read("production/EXECUTION_MAP.json");
const map = JSON.parse(mapText);
const expectedPhases = [
  ["P1", ["S01", "S02", "S03", "S04"]], ["P2", ["S05"]], ["P3", ["S06"]],
  ["P4", ["S07", "S08", "S09"]], ["P5", ["S10", "S11", "S12", "S13", "S14"]],
  ["P6", ["S15", "S16", "S17", "S18"]], ["P7", ["S19", "S20"]],
  ["P8", ["S21", "S22"]], ["P9", ["S23", "S24", "S25", "S26"]],
  ["P10", ["S27", "S28", "S29", "S30"]],
];
const pkg = JSON.parse(read("package.json"));
const mapSha = createHash("sha256").update(mapText).digest("hex");
if (JSON.stringify((map.phases || []).map(phase => [phase.id, phase.steps])) !== JSON.stringify(expectedPhases)) fail.push("phase map must supervise the exact ordered P1-P10 step groups");
const flattenedPhaseSteps = (map.phases || []).flatMap(phase => phase.steps || []);
if (flattenedPhaseSteps.length !== map.stages.length || new Set(flattenedPhaseSteps).size !== flattenedPhaseSteps.length || map.stages.some(stage => !flattenedPhaseSteps.includes(stage.id))) fail.push("phases must cover every S01-S30 step exactly once");
for (const stage of map.stages || []) {
  const workflow = [...(stage.persistentSupervisor?.workflow || []), ...(stage.outerSupervisor?.workflow || [])];
  if (workflow.some(step => typeof step.id !== "string" || !step.id)) fail.push(`${stage.id} workflow step identities must remain explicitly declared`);
}
const audioConcurrency = map.phaseConcurrency?.afterVideo1;
const musicInputs = (map.stages.find(stage => stage.id === "S19")?.persistentSupervisor?.workflow || map.stages.find(stage => stage.id === "S19")?.outerSupervisor?.workflow || []).find(step => step.id === "author-music-plan")?.inputs || [];
const sfxInputs = (map.stages.find(stage => stage.id === "S20")?.persistentSupervisor?.workflow || map.stages.find(stage => stage.id === "S20")?.outerSupervisor?.workflow || []).find(step => step.id === "author-generated-sfx-plan-if-needed")?.inputs || [];
if (audioConcurrency?.phase !== "P7" || JSON.stringify(audioConcurrency.mayRunWith) !== JSON.stringify(["P5", "P6"]) || JSON.stringify(audioConcurrency.targetDependencies) !== JSON.stringify(["scripts/EP###/script.md", "scripts/EP###/beats.json", "videos/EP###/build/transcript/audio.json", "build/media_plan.json"]) || JSON.stringify(audioConcurrency.targetPlanArtifacts) !== JSON.stringify(["build/music_plan.json", "build/sfx_generation_plan.json"]) || JSON.stringify(audioConcurrency.currentDependenciesToDecouple) !== JSON.stringify(["build/storyboard/media_census.json", "assets/history/_review/review_attestation.json"]) || audioConcurrency.status !== "recorded-not-implemented" || !audioConcurrency.followUp?.includes("after Video 1") || !musicInputs.includes("build/storyboard/media_census.json") || !sfxInputs.includes("build/storyboard/media_census.json") || !sfxInputs.includes("assets/history/_review/review_attestation.json")) fail.push("P7 concurrency must remain a recorded, unimplemented post-Video-1 follow-up that identifies script/plan targets and the current census/review dependencies to decouple");
// Cursor contract checks use temporary fixtures only; qualification never depends on the
// currently active channel's episode cursor or production mode.
let episodeCursor = null;
const tempProjection = process.argv.includes("--temp-map-projection");
const blueprint = read("PRODUCTION_EXECUTION_BLUEPRINT.md");
const continueHere = read("CONTINUE_HERE.md");

function checkIdleCursorSchema(cursor, label) {
  if (cursor?.schemaVersion !== 2) fail.push(`${label}: idle cursor schemaVersion must be 2`);
  if (cursor?.episode !== null) fail.push(`${label}: idle cursor episode must be null`);
  const stage = cursor?.stage;
  if (!stage || stage.status !== "IDLE" || ["id", "name", "exactCommand", "nextStageId"].some((key) => stage[key] !== null)) {
    fail.push(`${label}: idle cursor stage must be the schema-v2 IDLE shape`);
  }
  const recovery = cursor?.recovery;
  if (!recovery || recovery.lastValidCompleted !== null || recovery.firstRequired !== null ||
      recovery.episodeEvidenceValid !== false || recovery.engineGateReady !== null) {
    fail.push(`${label}: idle cursor recovery must have no episode evidence or required stage`);
  }
  const items = cursor?.itemCursor;
  if (!items || items.completedItems !== 0 || items.totalItems !== 0 || items.remainingItems !== 0 ||
      items.lastCompletedItem !== null || items.failuresSoFar !== 0 || !Array.isArray(items.remainingAllocationIds) || items.remainingAllocationIds.length) {
    fail.push(`${label}: idle cursor itemCursor must be empty`);
  }
  const budget = cursor?.acquisitionBudget;
  if (!budget || budget.planIsGapFree !== false || !budget.autonomousRecovery || typeof budget.autonomousRecovery !== "object" ||
      Object.keys(budget.autonomousRecovery).length) {
    fail.push(`${label}: idle cursor acquisitionBudget must be the empty, not-gap-free shape`);
  }
  const context = cursor?.contextFiles;
  if (!context || !Array.isArray(context.startup) || context.startup.length ||
      !Array.isArray(context.requiredNow) || context.requiredNow.length) {
    fail.push(`${label}: idle cursor contextFiles arrays must be empty`);
  }
  if (Object.hasOwn(cursor || {}, "planSha256") || Object.hasOwn(cursor || {}, "executionMapSha256")) {
    fail.push(`${label}: idle cursor must not claim episode-bound plan or map hashes`);
  }
  if (typeof cursor?.generatedAt !== "string" || !Number.isFinite(Date.parse(cursor.generatedAt)) ||
      typeof cursor?.nextAction !== "string" || !cursor.nextAction.trim()) {
    fail.push(`${label}: idle cursor timestamp and nextAction are required`);
  }
}

const idleCursorFixture = {
  schemaVersion: 2,
  generatedAt: "2027-01-01T00:00:00.000Z",
  episode: null,
  stage: { id: null, name: null, status: "IDLE", exactCommand: null, nextStageId: null },
  recovery: { lastValidCompleted: null, firstRequired: null, episodeEvidenceValid: false, engineGateReady: null },
  itemCursor: { completedItems: 0, totalItems: 0, remainingItems: 0, lastCompletedItem: null, failuresSoFar: 0, remainingAllocationIds: [] },
  acquisitionBudget: { planIsGapFree: false, autonomousRecovery: {} },
  contextFiles: { startup: [], requiredNow: [] },
  nextAction: "awaiting first episode intake",
};
checkIdleCursorSchema(idleCursorFixture, "idle channel cursor fixture");

// Before S22, build/data.mjs is legitimately absent; the declared production mode remains the
// authoritative episode identity for pipeline contract checks during restart/recovery. Both the
// episode mode and cursor are fixtures so this contract remains testable with an idle channel.
const resolverFixture = mkdtempSync(resolve(os.tmpdir(), "blueprint-episode-resolver-"));
try {
  mkdirSync(resolve(resolverFixture, "build"), { recursive: true });
  const fixtureEpisode = "EP742";
  const fixtureMode = { mode: "codex-only", episode: fixtureEpisode, declaredAt: "2027-01-01T00:00:00.000Z" };
  const fixtureCursorPath = resolve(resolverFixture, "build/episode_cursor.json");
  const fixtureCursor = {
    schemaVersion: 2,
    generatedAt: "2027-01-01T00:00:00.000Z",
    episode: fixtureEpisode,
    executionMapSha256: mapSha,
    planSha256: "a".repeat(64),
    stage: { id: "S05", name: "transcription", status: "COMPLETED", exactCommand: "npm run transcribe", nextStageId: "S06" },
    recovery: { lastValidCompleted: { id: "S04", name: "intake" }, firstRequired: { id: "S05", name: "transcription" }, episodeEvidenceValid: true, engineGateReady: true },
    itemCursor: { completedItems: 0, totalItems: 0, remainingItems: 0, lastCompletedItem: null, failuresSoFar: 0, remainingAllocationIds: [] },
    acquisitionBudget: { planIsGapFree: false, autonomousRecovery: map.recovery },
    contextFiles: { startup: [], requiredNow: [] },
    nextAction: "S05 fixture",
  };
  writeFileSync(resolve(resolverFixture, "build/production_mode.json"), JSON.stringify(fixtureMode));
  writeFileSync(fixtureCursorPath, JSON.stringify(fixtureCursor));
  const fixtureModeRead = JSON.parse(readFileSync(resolve(resolverFixture, "build/production_mode.json"), "utf8"));
  episodeCursor = JSON.parse(readFileSync(fixtureCursorPath, "utf8"));
  if (fixtureCursor.schemaVersion !== 2 || fixtureModeRead.episode !== episodeCursor.episode ||
      !/^EP\d{3}$/.test(episodeCursor.episode) || !/^[a-f0-9]{64}$/.test(episodeCursor.planSha256)) {
    fail.push("temporary episode fixture must bind a schema-v2 cursor and plan to its declared episode");
  }
  if (episodeCursor.executionMapSha256 !== mapSha) {
    if (!tempProjection) fail.push("temporary episode cursor is stale against execution map");
    else {
      episodeCursor = { ...episodeCursor, executionMapSha256: mapSha };
      writeFileSync(fixtureCursorPath, JSON.stringify(episodeCursor));
      episodeCursor = JSON.parse(readFileSync(fixtureCursorPath, "utf8"));
      if (episodeCursor.executionMapSha256 !== mapSha) fail.push("temp cursor projection did not bind current execution map");
    }
  }
  const priorCwd = process.cwd();
  process.chdir(resolverFixture);
  try {
    const { STEPS } = await import(pathToFileURL(resolve(root, "build/pipeline.contract.mjs")).href);
    const failure = STEPS.find(step => step.id === "transcribe").check();
    const expected = resolve(resolverFixture, `videos/${fixtureEpisode}/build/transcript/audio.json`);
    if (!failure || !failure.includes(expected) || failure.includes("no EPISODE_ID")) {
      fail.push(`pipeline contract lost declared episode before S22: ${failure || "no failure"}`);
    }
  } finally { process.chdir(priorCwd); }
} finally { rmSync(resolverFixture, { recursive: true, force: true }); }

const ids = new Set();
for (const stage of map.stages || []) {
  if (!/^S\d{2}$/.test(stage.id || "")) fail.push(`invalid stage id: ${stage.id}`);
  if (ids.has(stage.id)) fail.push(`duplicate stage id: ${stage.id}`);
  ids.add(stage.id);
  if (!stage.name) fail.push(`${stage.id}: name missing`);
  if (!Array.isArray(stage.requires)) fail.push(`${stage.id}: requires[] missing`);
  if (!Array.isArray(stage.evidence) || !stage.evidence.length) {
    fail.push(`${stage.id}: evidence[] missing`);
  }
  if (stage.script && !pkg.scripts?.[stage.script]) {
    fail.push(`${stage.id}: npm script "${stage.script}" does not exist`);
  }
  if (stage.script && pkg.scripts?.[stage.script]) {
    const runner = pkg.scripts[stage.script].match(/stage_runner\.mjs\s+(\S+)/)?.[1];
    if (runner && runner !== (stage.stageRunnerName || stage.name)) {
      fail.push(
        `${stage.id}: stage runner is ${runner}, map declares ${stage.stageRunnerName || stage.name}`,
      );
    }
  }
  if (stage.outerSupervisor && stage.outerSupervisor.classification !== "agent-owned-outer-supervisor-stage") fail.push(`${stage.id}: outerSupervisor classification missing or unsafe`);
  if (stage.outerSupervisor && (!Array.isArray(stage.outerSupervisor.workflow) || !stage.outerSupervisor.workflow.length)) fail.push(`${stage.id}: outerSupervisor workflow missing`);
  const workflow = [...(stage.persistentSupervisor?.workflow || []), ...(stage.outerSupervisor?.workflow || [])];
  for (const step of workflow) {
    if (!step.id || !step.kind) fail.push(`${stage.id}: workflow step lacks id/kind`);
    if (step.packageScript && !pkg.scripts?.[step.packageScript]) fail.push(`${stage.id}: workflow names missing package route ${step.packageScript}`);
    if (step.packageScript && !Array.isArray(step.args)) fail.push(`${stage.id}: ${step.id} package route lacks structured args[]`);
    if ((stage.outerSupervisor?.workflow || []).includes(step) && /^author/.test(step.kind) && (!step.owner || !step.artifact)) fail.push(`${stage.id}: ${step.id} authored artifact lacks explicit owner/artifact`);
  }
}
const s06 = map.stages.find(stage => stage.id === "S06");
const s09 = map.stages.find(stage => stage.id === "S09");
const s11 = map.stages.find(stage => stage.id === "S11");
const s10 = map.stages.find(stage => stage.id === "S10");
const s12 = map.stages.find(stage => stage.id === "S12");
const s15 = map.stages.find(stage => stage.id === "S15");
const s26 = map.stages.find(stage => stage.id === "S26");
const s27 = map.stages.find(stage => stage.id === "S27");
const s28 = map.stages.find(stage => stage.id === "S28");
const s27Workflow = s27?.outerSupervisor?.workflow || [];
const s28Workflow = s28?.outerSupervisor?.workflow || [];
const s27StepIds = s27Workflow.map(step => step.id);
if (s27?.next !== "S28" || s27StepIds.indexOf("return-through-guarded-assembly") < 0 ||
    s27StepIds.indexOf("refresh-final-assembly-route") <= s27StepIds.indexOf("return-through-guarded-assembly") ||
    s27StepIds.indexOf("extract-final-watchthrough-samples") <= s27StepIds.indexOf("refresh-final-assembly-route") ||
    s27StepIds.indexOf("verify-final-watchthrough-review") <= s27StepIds.indexOf("extract-final-watchthrough-samples") ||
    s27StepIds.indexOf("verify-final-creative-qa-verdict") <= s27StepIds.indexOf("verify-final-watchthrough-review")) {
  fail.push("S27 must review per-beat frames, run guarded concat, refresh S26, review sampled assembled-final frames, and verify creative QA in that order");
}
if (s26?.transitions?.["semantic-review-required"] !== "S27" || s26?.transitions?.["fresh-final-pass"] !== "S28" ||
    s28?.requires?.[0] !== "S26:fresh-final-pass" ||
    JSON.stringify(s28Workflow.map(step => step.id)) !== JSON.stringify(["audit-final-file-and-create-upload-master", "verify-delivery-identities"]) ||
    !s28?.evidence?.includes("videos/EP###/EP###_UPLOAD_1440P.mp4") || !s28?.evidence?.includes("build/final_media_pass.json") ||
    !s28?.evidence?.includes("build/final_watchthrough_pass.json")) {
  fail.push("S26-S28 delivery route must gate S28 on the fresh S25 summary and bind final-file QA plus the 1440p upload master");
}
const deliveryProfile = JSON.parse(read("build/config/delivery_profiles.json"));
const defaultDelivery = deliveryProfile.profiles?.[deliveryProfile.defaultProfileId];
if (deliveryProfile.defaultProfileId !== "youtube-1080-sdr" || defaultDelivery?.video?.width !== 1920 || defaultDelivery?.video?.height !== 1080 ||
    defaultDelivery?.video?.frameRate !== 30 || defaultDelivery?.video?.bitRateKbps !== 16000 || defaultDelivery?.audio?.sampleRateHz !== 48000 ||
    defaultDelivery?.audio?.bitRateKbps !== 320 || defaultDelivery?.uploadMaster?.width !== 2560 || defaultDelivery?.uploadMaster?.height !== 1440 ||
    defaultDelivery?.uploadMaster?.videoBitRateKbps !== 24000) fail.push("approved delivery profile must remain 1080p/30 H.264 with the separate 1440p upload master");
const s09PlanInputs = (s09?.persistentSupervisor?.workflow || s09?.outerSupervisor?.workflow || []).find(step => step.id === "author-media-plan")?.inputs || [];
for (const input of [
  "scripts/EP###/beats.json",
  "scripts/EP###/sources.json",
  "scripts/EP###/entities.json",
  "videos/EP###/build/transcript/audio.json",
  "build/config/provider_registry.json",
  "build/config/domain_strategies.json",
  "build/intelligence/channel_profile.json",
  "build/creative_contract.json",
]) if (!s09PlanInputs.includes(input)) fail.push(`S09 media-plan author workflow is missing runtime input ${input}`);
if (s09PlanInputs.includes("scripts/EP###/script.md")) fail.push("S09 media-plan author workflow declares script.md although the producer consumes beats/sources and their resolved runtime contracts");
const s15ReviewInputs = (s15?.persistentSupervisor?.workflow || s15?.outerSupervisor?.workflow || []).find(step => step.id === "draft-independent-media-review")?.inputs || [];
for (const input of [
  "assets/history/_review/media",
  "assets/history/_review/strips",
  "assets/history/_review/previews",
]) if (!s15ReviewInputs.includes(input)) fail.push(`S15 independent media reviewer is missing materialized S14 review evidence directory ${input}`);
if (!s11?.evidence?.includes("assets/history/_review/library_review_attestation.json") || !read("build/tools/verify_library_review.mjs").includes("library_review_attestation.json")) fail.push("S11 requires an owned-library review attestation that its verifier does not produce");
if (JSON.stringify(s10?.requires) !== JSON.stringify(["S09"]) ||
    JSON.stringify(s11?.requires) !== JSON.stringify(["S10"]) ||
    JSON.stringify(s12?.requires) !== JSON.stringify(["S09", "S08:fresh"]) ||
    !blueprint.includes("independent of S10/S11")) fail.push("S10/S11 retain their owned-library chain while S12 depends only on its plan and fresh provider preflight");
{
  const fixtureRoot = mkdtempSync(resolve(os.tmpdir(), "s12-input-fingerprint-"));
  try {
    const fixtureMap = {stages: [
      {id: "S08", requires: [], evidence: ["build/media_preflight_pass.json"]},
      {id: "S09", requires: ["S08"], inputs: ["build/media_plan.json"], evidence: ["build/media_plan.json"]},
      {id: "S10", requires: ["S09"], inputs: ["build/config/media_library_roots.json"], evidence: ["assets/history/_review/library_inventory.json"]},
      {id: "S11", requires: ["S10"], evidence: ["assets/history/_review/library_review_attestation.json"]},
      {...s12},
    ], failureInputFingerprint: map.failureInputFingerprint};
    mkdirSync(resolve(fixtureRoot, "production"), {recursive: true});
    writeFileSync(resolve(fixtureRoot, "production/EXECUTION_MAP.json"), JSON.stringify(fixtureMap));
    for (const rel of ["build/media_preflight_pass.json", "build/media_plan.json", "assets/history/_review/library_inventory.json", "assets/history/_review/library_review_attestation.json"] ) {
      mkdirSync(resolve(fixtureRoot, rel, ".."), {recursive: true});
      writeFileSync(resolve(fixtureRoot, rel), "current");
    }
    for (const rel of ["build/tools/lib/media_pool_adapter.mjs", "build/tools/fetch_history_media.mjs", "build/config/provider_capabilities.json"]) {
      mkdirSync(resolve(fixtureRoot, rel, ".."), {recursive: true});
      writeFileSync(resolve(fixtureRoot, rel), read(rel));
    }
    const initial = computeStageInputFingerprint({root: fixtureRoot, episode: "EP742", stage: "S12"});
    if (initial.declaredInputPaths.includes("assets/history/_review/library_review_attestation.json") ||
        initial.declaredInputPaths.includes("assets/history/_review/library_inventory.json")) fail.push("S12 input fingerprint must not inherit S10/S11 outputs");
    writeFileSync(resolve(fixtureRoot, "assets/history/_review/library_review_attestation.json"), "changed review");
    const afterS11 = computeStageInputFingerprint({root: fixtureRoot, episode: "EP742", stage: "S12"});
    if (afterS11.sha256 !== initial.sha256) fail.push("an S11-only evidence change must not invalidate S12");
    writeFileSync(resolve(fixtureRoot, "build/media_plan.json"), "changed plan");
    const afterPlan = computeStageInputFingerprint({root: fixtureRoot, episode: "EP742", stage: "S12"});
    if (afterPlan.sha256 === initial.sha256) fail.push("an S09 plan change must invalidate S12");
  } finally { rmSync(fixtureRoot, {recursive: true, force: true}); }
}
const s06Workflow = s06?.persistentSupervisor?.workflow || [];
if (JSON.stringify(s06Workflow.map(step => step.id)) !== JSON.stringify(["author-evidence-queries", "research-evidence", "research-live-evidence", "merge-verify-research-evidence", "author-script-evidence", "bind-script-authoring-identity", "validate-script-evidence"])) fail.push("S06 research chain order disagrees with execution blueprint");
if (s06Workflow[0]?.kind !== "author" || s06Workflow[0]?.artifact !== "research/EP###/evidence_queries.json" || Object.hasOwn(s06Workflow[0] || {}, "webSearch")) fail.push("S06 query author must derive queries without live search");
if (s06Workflow[1]?.kind !== "deterministic-producer" || s06Workflow[1]?.packageScript !== "research:evidence" || JSON.stringify(s06Workflow[1]?.args) !== JSON.stringify(["--input", "research/EP###/evidence_queries.json"])) fail.push("S06 research package route disagrees with execution blueprint");
if (s06Workflow[2]?.kind !== "author" || s06Workflow[2]?.owner !== "implementation-lane" || s06Workflow[2]?.webSearch !== "live" || s06Workflow[2]?.network !== "on" || s06Workflow[2]?.artifact !== "research/EP###/candidate_ledger_delta.json" || !s06Workflow[2]?.inputs?.includes("research/EP###/evidence_queries.json")) fail.push("S06 live research must search within its bounded implementation lane and author a candidate ledger delta");
if (s06Workflow[3]?.kind !== "deterministic-validator" || s06Workflow[3]?.packageScript !== "research:evidence:merge" || JSON.stringify(s06Workflow[3]?.args) !== JSON.stringify(["--input", "research/EP###/candidate_ledger_delta.json"]) || !s06Workflow[3]?.inputs?.includes("{channelProfile.research.claimsFile}") || !s06Workflow[3]?.inputs?.includes("{channelProfile.research.sourcesFile}")) fail.push("S06 candidate evidence must be deterministically verified against the configured episode ledgers before merge");
if (!s06Workflow[4]?.inputs?.includes("research/EP###/evidence_queries.json") || !s06Workflow[4]?.inputs?.includes("research/EP###/evidence_research.json") || !s06Workflow[4]?.inputs?.includes("research/EP###/candidate_ledger_delta.json") || s06Workflow[4]?.webSearch !== undefined || !s06Workflow[4]?.artifacts?.includes("scripts/EP###/narration.txt") || !s06Workflow[4]?.artifacts?.includes("metadata/EP###/youtube.md")) fail.push("S06 source author does not consume verified channel evidence and produce the complete script package");
for (const input of ["build/contracts/s06_script_package.schema.json", "build/fixtures/s06_package_example/beats.json", "build/fixtures/s06_package_example/sources.json", "build/fixtures/s06_package_example/pronunciations.json"]) if (!s06Workflow[4]?.inputs?.includes(input)) fail.push(`S06 source author is missing package-contract input ${input}`);
if (!s06Workflow[4]?.instruction?.includes("Produce beats.json, sources.json and pronunciations.json exactly in the shape of build/contracts/s06_script_package.schema.json (see build/fixtures/s06_package_example).")) fail.push("S06 source author lacks the exact package-contract instruction");
if (s06Workflow[5]?.kind !== "deterministic-producer" || s06Workflow[5]?.packageScript !== "script:bind") fail.push("S06 binds authored inputs and outputs before deterministic validation");
if (!blueprint.includes("S06 research chain") || !mapText.includes("S06 research chain")) fail.push("S06 research chain closure wording is absent");
for (const stage of map.stages || []) {
  if (stage.next && stage.next !== "dynamic-by-classification" && !ids.has(stage.next)) fail.push(`${stage.id}: unknown next ${stage.next}`);
  // requires[] was only checked to BE an array; its contents were never resolved, so a typo'd or
  // deleted stage prerequisite (requires:["S99"]) passed the gate and the dependency graph was a
  // lie. Entries are a mixed grammar: real stage ids, optionally qualified ("S08:fresh"), plus
  // non-stage prerequisites naming an artifact or a human action ("music:validate",
  // "user-confirmation-1"). Only the S-shaped ones are resolvable here; resolve those.
  for (const required of stage.requires || []) {
    const base = String(required).split(":")[0];
    if (/^S\d{2}$/.test(base) && !ids.has(base)) fail.push(`${stage.id}: requires unknown stage ${required}`);
  }
}
for (const rel of map.resumeReadOrder || []) {
  const file = rel.split("#")[0];
  if (!existsSync(resolve(root, file))) fail.push(`resume file missing: ${file}`);
}
// Episode-bound assertions run against the temporary, hash-projected cursor above, never against
// the current channel's real episode state.
{
  const cursor = episodeCursor;
  for (const required of [
    "contextFiles",
    "acquisitionBudget",
    "itemCursor",
    "stage",
    "episode",
    "planSha256",
  ]) {
    if (cursor[required] == null) fail.push(`cursor missing ${required}`);
  }
  if (cursor.executionMapSha256 !== mapSha) fail.push("temporary episode cursor is stale against execution map");
  if (typeof cursor.acquisitionBudget?.planIsGapFree !== "boolean") fail.push("current plan gap-free projection is not boolean");
  const cursorStageNumber=Number(String(cursor.stage?.id||"").replace(/^S/,""));
  if (Number.isFinite(cursorStageNumber)&&cursorStageNumber>=19&&!cursor.acquisitionBudget.planIsGapFree) fail.push("post-census cursor does not preserve the gap-free acquisition proof");
  if (!cursor.acquisitionBudget?.autonomousRecovery) fail.push("coverage recovery policy missing");
}
if (!continueHere.includes("build/episode_cursor.json")) fail.push("front door does not require cursor");
if (!blueprint.includes("Autonomous segment-level coverage recovery")) {
  fail.push("blueprint lacks autonomous coverage recovery");
}
if (existsSync(resolve(root, "build/tools/author_stock_selections.mjs"))) {
  fail.push("metadata-only stock selection helper exists; visible review must not be fabricated");
}
const fetcher = read("build/tools/fetch_history_media.mjs");
for (const token of ["strip_progress.json", "persistStripCandidate", "shortlistSha256"]) {
  if (!fetcher.includes(token)) fail.push(`strip materializer lacks resumable checkpoint token ${token}`);
}
const providers = read("build/tools/lib/provider_clients.mjs");
if (!providers.includes("word-coordinates-service") || !providers.includes("alto[_-]?xml")) {
  fail.push("Library of Congress adapter does not reject ALTO word-coordinate pseudo-images");
}
for (const token of ["selected.mediaType !== record.mediaType", "relevanceOverride", "does not cover the full"]) {
  if (!fetcher.includes(token)) fail.push(`media apply producer lacks ${token}`);
}
// EPISODE NEUTRALITY SWEEP (2026-07-27, widened per task P3b). Every previous version of this
// check only scanned 4 named files. A hardcoded EP001 literal anywhere in build/tools/**/*.mjs or
// build/config/**/*.json is exactly the "stale episode artifact" risk the whole pipeline is
// supposed to guard against -- author_media_plan_generic.mjs:29,31,245 (transcript path AND the
// episode field stamped into every plan) and narration_profile.json's voiceId were both found
// hardcoded this way and fixed as part of this same change.
//
// A literal EP001 mention is not automatically a bug -- historical incident comments ("2026-07-19,
// EP001 timing-drift incident remediation"), usage-string examples in error/help text ("Usage: ...
// -- EP001 ..."), and dated policy-change annotations are legitimate prose describing what actually
// happened, not logic that silently narrows future runs to episode 1. Every file below was read in
// full and its EP001 mentions verified to be exactly that kind of prose before being allow-listed;
// this list is not a blanket exemption -- any NEW file with an EP001 literal must be triaged the
// same way (fix it if it's logic, allow-list it here with a reason if it's genuinely prose).
const EPISODE_LITERAL_ALLOWLIST = new Set([
  "build/tools/guard_snap.mjs", // incident-remediation comment header
  "build/pipeline.contract.mjs", // comment citing what was confirmed during EP001's own run
  "build/tools/llm_draft_storyboard.mjs", // comment citing EP001's real 194-beat scale as the motivating case for chunking
  "build/tools/audit_semantic_frames.mjs", // comment citing a specific EP001 render outcome
  "build/gen.mjs", // multiple comments explicitly warning AGAINST hardcoding to EP001, citing it only as the incident that taught the lesson
  "build/tools/audit_text.mjs", // comment citing a specific EP001-confirmed false-positive fix
  "build/tools/author_media_plan_generic_impl.mjs", // EP001 mentions are historical incident/measurement prose, while episode identity is resolved dynamically
  "build/data.mjs", // header comment noting this generated file's origin script for its current content
  "build/tools/audit_visual.mjs", // comment citing a specific EP001-confirmed defect
  "build/tools/prepare_episode.mjs", // usage-string EXAMPLE argument in help text, not a hardcoded default
  "build/tools/lib/episode_mode.mjs", // comment describing what EP001 ships, as context for a general rule
  "build/tools/render_chapter.mjs", // comment citing a specific EP001 RUN_LOG observation
  "build/tools/author_storyboard_draft.mjs", // comments citing specific EP001-measured statistics as design rationale
  "build/tools/run_episode.mjs", // usage-string EXAMPLE command in a comment
  "build/tools/snapshot_regression.mjs", // comment explicitly describing episode-neutral design, citing EP001 only as the literal it deliberately does NOT hardcode
  "build/tools/lib/llm_limits.mjs", // comment citing EP001's real 194-beat scale as the empirically-verified case
  "build/tools/storyboard.mjs", // comment citing a specific EP001-measured statistic
  "build/tools/lib/plan_binding.mjs", // incident-remediation comment header
  "build/tools/lib/transcript_cue.mjs", // incident-remediation comment header
  "build/tools/test_execution_blueprint.mjs", // this file's own check implementation
  "build/tools/storyboard_cycle.mjs", // comment citing the EP001 incident that motivated a widened rule
  "build/tools/lib/provider_clients.mjs", // comment noting a defect is masked today only because EP001 has zero of a certain case (a live-risk callout, not a hardcode)
  "build/tools/tts_ai33.mjs", // usage-string EXAMPLE argument in help text
  "build/tools/verify_media_review.mjs", // comment citing a specific EP001-shipped defect that motivated this gate
  "build/tools/verify_transcript_sync.mjs", // incident-remediation comment header
  "build/config/generated_image_profile.json", // dated policy-change annotation (channel-wide policy, not per-episode logic)
  "build/config/w260_baseline.json", // fixed W260 historical episode inventory; consumed only by the bounded baseline freezer
  // Surfaced 2026-08-06 when this sweep was widened from the single literal "EP001" to any EP###.
  // All prose about PAST episodes' incidents (EP018/EP020/EP021), reviewed one by one; none is
  // logic, and each cites the real run that motivated the rule it sits above.
  "build/tools/audit_all.mjs", // comments citing EP020/EP021 post-mortems, and a casing example for cross-channel id handling
  "build/tools/audit_layout.mjs", // usage-string EXAMPLE path plus comments citing EP018/EP020/EP021-confirmed defects
  "build/tools/audit_prose.mjs", // header naming the EP021 materializer incident this audit exists for
  "build/tools/lib/gate_integrity.mjs", // header narrating the EP021 gate-editing incident that created the tiering
  "build/tools/slice_episode.mjs", // comments citing the removed EP020 default and its post-mortem
  "build/tools/snap_timestamps.mjs", // comment citing an EP021-measured card-growth case
  "build/tools/validate_media_plan.mjs", // comments citing EP021-observed segment data as the calibration source
  "build/config/provider_docs_audit.json", // dated change-log prose citing the runs that prompted each provider rule
  "build/tools/lib/editorial_scenes.mjs", // narrow historical pacing example in a fail-closed diagnostic
  "build/tools/lib/item_structure.mjs", // read-only historical oracle and migration documentation
  "build/tools/make_fixture_episode.mjs", // synthetic fixture migration note, not a production default
  "build/tools/test_editorial_scenes.mjs", // synthetic-test scope documentation
  "build/tools/test_item_structure.mjs", // read-only historical compatibility oracle
  "build/tools/test_render_bridge.mjs", // neutral synthetic episode identity used by the in-memory bridge
  "build/tools/test_render_input.mjs", // neutral synthetic episode identity and negative portability cases
  "build/tools/test_music_plan.mjs", // pure temporary-directory fixture; validates an authored plan without providers
  "build/tools/test_recovery_resume.mjs", // pure temporary-directory fixture; exercises recovery routing without a real episode
  "build/tools/test_autopilot_supervisor.mjs", // pure temporary-directory supervisor fixture; uses explicit readable synthetic episode IDs only
  "build/tools/test_treatment_ladder_identity.mjs", // pure temporary-directory ladder identity fixture; uses one synthetic episode ID only
  "build/tools/test_stage_input_fingerprint.mjs", // temp-root failure-retry fixture; EP742 is synthetic and never a production default
  "build/tools/test_asr_timing.mjs", // in-memory NarrationAlignmentV1 timing fixture; EP742 is synthetic and never a production default
  "build/tools/test_narration_alignment.mjs", // retained-artifact fixture writes only below os.tmpdir; EP742 is synthetic
  "build/tools/test_narration_alignment_fingerprint.mjs", // pure in-memory fingerprint fixture; EP742 is synthetic and never a production default
  "build/tools/test_retention_feedback.mjs", // in-memory retained-alignment fixture; EP742 is synthetic and never a production default
  "build/tools/test_transcript_cue.mjs", // word-alignment fixtures write only under os.tmpdir; EP900 is synthetic
  "build/tools/test_youtube_packaging.mjs", // in-memory caption alignment fixture; EP742 is synthetic and never a production default
  "build/tools/test_work_orders.mjs", // pure temporary-directory durable work-order fixture; uses explicit readable synthetic episode IDs only
  "build/tools/test_review_provider_pool.mjs", // isolated provider-bound S15 fixture; EP900 appears only in a recovery-token boundary assertion
  "build/tools/test_s15_solver_continuation_identity.mjs", // isolated mkdtemp S15 recovery fixture; EP900 is a schema-valid synthetic identity, never a production default
  "build/tools/test_s15_source_deficiency_eligibility.mjs", // isolated EP900 source-successor fixture; exact incident identity is temporary and fail-closed
  "build/tools/test_zero_touch_delivery.mjs", // pure temporary-directory S26-S30 fixture; EP900 is never invoked
  "build/tools/lib/autopilot_supervisor.mjs", // persistent supervisor; exact recovery capabilities require current typed evidence
  "build/tools/test_channel_neutral_engine_invariants.mjs", // channel-neutral generic recovery/provider/provenance/review contract fixture
  "build/tools/episode_diagnosis_bridge.mjs", // bounded episode diagnosis worker bridge
  "build/tools/test_architecture_regressions.mjs", // source-level assertion for the same mandatory EP900 refusal
  "build/tools/test_wassupdoc_autonomous.mjs", // temporary-directory synthetic episode fixture plus negative EP900 no-side-effect checks
  "build/tools/wassupdoc_autonomous.mjs", // EP900 is the deliberately reserved synthetic identity this live controller must reject
  "build/config/legacy_data_contract.json", // preserved historical ownership/provenance notes
  // Generic recovery and restart fixtures use temporary roots; none supplies a production default.
  "build/tools/audit_semantic_frames_core.mjs", // historical first-episode semantic-audit incident prose only
  "build/tools/test_music_candidate_manifest.mjs", // isolated temporary-directory music checkpoint fixture
  "build/tools/test_semantic_frame_cache.mjs", // isolated semantic cache fixture
  "build/tools/test_sfx_generation_manifest.mjs", // isolated temporary-directory SFX checkpoint fixture
  "build/tools/test_maps_globe_treatments.mjs", // isolated synthetic map bundle paths; mocked tiles, no real episode state
  "build/tools/test_sfx_autoplace.mjs", // isolated synthetic transcript/plan fixture in a temporary directory
  "build/tools/test_geodata.mjs", // isolated synthetic geodata bundle in a temporary root; authored fixtures, no network
  "build/tools/test_llm_cost.mjs", // pure in-memory transmission-decision fixture ("/fixture" root); no episode state
  "build/tools/test_source_query_propagation_offline.mjs", // isolated offline source-query fixture
  "build/tools/test_catalog_adopted_treatments.mjs", // EP999 is a synthetic isolated storyboard identity, never a production default
  "build/tools/test_channel_doctor.mjs", // EP991 is a synthetic doctor fixture in a temporary project root
  "build/tools/test_job_revision.mjs", // EP991 is a synthetic active-job fixture under os.tmpdir; no channel job is read or mutated
  "build/tools/test_w82_leases.mjs", // temporary-root lease, arbitration, and restart timing fixtures
  "build/tools/test_s06_authoring.mjs", // synthetic S06 authoring fixture identities are not production defaults
  "build/tools/test_failure_policy.mjs", // EP901 is a synthetic retry-policy fixture, never a live episode
  "build/tools/test_treatment_carrythrough.mjs", // synthetic S18 outcome lineage fixture uses a temporary root and a schema-valid synthetic episode identity
  "build/tools/test_hyperframes_catalog.mjs", // EP900 is used only by the temporary catalog ranking/binding fixture
  "build/tools/test_image_treatment.mjs", // EP900 is an isolated temporary image-treatment fixture with no production episode state
  "build/tools/test_entity_manifest_drift.mjs", // isolated .tmp transcript/beats fixture for cue-drift regression; no production episode state
  "build/tools/test_supervisor_probe_candidate.mjs", // isolated .tmp candidate-release/job fixture; no production episode state
  // NOT allow-listed (2026-08-06): the scene-kind files (lib/scene_router.mjs, lib/scene_bindings.mjs,
  // build/config/designed_scene_kinds.json) were briefly added here for prose citing the measurements
  // that motivated their guards. The measurements are worth keeping; naming the episode is not. They
  // now say "the first full episode" and pass this sweep on their own, which is the outcome this
  // allow-list should be pushing every file toward -- an entry here is a concession, not a fix.
]);

function walkFiles(dir, matcher) {
  const out = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, name.name);
    if (name.isDirectory()) out.push(...walkFiles(full, matcher));
    else if (matcher(name.name)) out.push(full);
  }
  return out;
}

const sweepTargets = [
  ...walkFiles(resolve(root, "build/tools"), (name) => name.endsWith(".mjs")),
  ...walkFiles(resolve(root, "build/config"), (name) => name.endsWith(".json")),
];
for (const file of sweepTargets) {
  const rel = file.slice(root.length + 1).replaceAll("\\", "/");
  if (EPISODE_LITERAL_ALLOWLIST.has(rel)) continue;
  const text = readFileSync(file, "utf8");
  // ANY episode literal, not just EP001 (2026-08-06): the sweep matched the single literal "EP001",
  // so the moment a future episode baked in its OWN id, this gate waved it
  // through, defeating the entire point of an episode-neutrality check. The allow-list is unchanged
  // (its entries are prose citing a specific past episode) and still governs the whole class.
  const hit = text.match(/\bEP\d{3}\b/);
  if (hit) fail.push(`${rel} hardcodes ${hit[0]} (not on the documented prose allow-list -- fix the logic or add a justified allow-list entry)`);
}
for (const reusable of [
  ["CONTINUE_HERE.md", continueHere],
  ["PRODUCTION_EXECUTION_BLUEPRINT.md", blueprint],
  ["production/EXECUTION_MAP.json", mapText],
  ["build/tools/refresh_episode_cursor.mjs", read("build/tools/refresh_episode_cursor.mjs")],
]) {
  const hit = reusable[1].match(/\bEP\d{3}\b/);
  if (hit) fail.push(`${reusable[0]} hardcodes ${hit[0]}`);
}

if (fail.length) {
  console.error(`EXECUTION BLUEPRINT TEST FAIL (${fail.length})\n- ${fail.join("\n- ")}`);
  process.exit(1);
}
console.log(
  `EXECUTION BLUEPRINT TEST PASS: ${map.phases.length} supervised phases covering ${map.stages.length} ordered steps, idle cursor schema and fixture episode/map hash, ` +
    "episode-neutral entry files, acquisition budget, and recovery policy verified.",
);
