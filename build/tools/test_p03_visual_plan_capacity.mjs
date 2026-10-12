import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {attachVisualPlans, assertVisualPlanCapacity} from "./lib/p03_visual_plan.mjs";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

// EP001 2026-10-12: the shared Opus quota ran out mid-P03 and 9 of 50 beats completed with no visual plan.
// A capacity-only failure must pause P03 (typed DEFER with nextEligibleAt); the per-beat cache keeps finished plans,
// so the resumed run calls the model only for the beats that were missing.
const root = process.cwd();
const episode = assertFixtureEpisode(`EP${String(900 + (process.pid % 100)).padStart(3, "0")}`);
const planRoot = makeTestTempDir("p03-capacity-");
try {
  fs.mkdirSync(path.join(planRoot, "build/config"), {recursive: true});
  fs.copyFileSync(path.join(root, "build/config/coverage_feedback.json"), path.join(planRoot, "build/config/coverage_feedback.json"));
  const wordText = ["Workers", "poured", "concrete", "into", "forms", "daily"];
  const alignment = {words: wordText.map((text, index) => ({wordId: `w-${String(index + 1).padStart(6, "0")}`, text, startMs: index * 100, endMs: index * 100 + 90}))};
  const ids = start => [0, 1, 2].map(offset => `w-${String(start + offset).padStart(6, "0")}`);
  const row = (opportunityId, beatId, start) => ({opportunityId, beatId, chapterId: "c1", kind: "base", purpose: "show the work", context: {entities: [], places: [], eras: [], actions: [], claims: []}, sourceSpan: {wordIds: ids(start), startMs: (start - 1) * 100}});
  const requirements = [row("r1", "b1", 1), row("r2", "b2", 4)];
  const planRow = shotId => ({shotId, visualRole: "process", idealShot: `ideal ${shotId}`, subject: "dam", place: "Black Canyon", era: {label: "1930s", fromYear: 1931, toYear: 1935}, mustShow: [], mustAvoid: [], queries: {literal: "dam literal", location: null, action: null, era: null, generic: "dam generic"}});
  const reset = "2026-10-12T17:20:00.000Z";
  let exhausted = true;
  const calls = [];
  const client = {
    getTaskSpec: () => ({model: "claude-opus-5-5", provider: "claude-local"}),
    async call(task, request) {
      const payload = JSON.parse(request.userText);
      calls.push(payload.shots[0].narration);
      if (exhausted && payload.shots[0].narration.includes("into")) {
        throw Object.assign(new Error("all configured editorial options are capacity exhausted"), {code: "QUOTA_EXHAUSTED", action: "PAUSE_CHECKPOINT", nextEligibleAt: reset});
      }
      return {text: JSON.stringify({shots: payload.shots.map(item => planRow(item.shotId))})};
    },
  };
  const attach = () => attachVisualPlans({context: {root: planRoot, episode}, requirements, alignment, client, concurrency: 1});

  const first = await attach();
  assert.equal(first.planned, 1, "the beat with capacity is planned and cached");
  assert.deepEqual(first.failedBeats.map(item => [item.beatId, item.code, item.nextEligibleAt]), [["b2", "QUOTA_EXHAUSTED", reset]]);
  assert.throws(() => assertVisualPlanCapacity(first.failedBeats), error => error.code === "QUOTA_EXHAUSTED" && error.action === "PAUSE_CHECKPOINT" &&
    error.nextEligibleAt === reset && error.beatIds.join() === "b2", "capacity loss pauses P03 instead of completing without plans");

  exhausted = false; calls.length = 0;
  const resumed = await attach();
  assert.equal(resumed.planned, 2);
  assert.equal(calls.length, 1, "the resumed run calls the model only for the missing beat (the planned beat is cached)");
  assert.doesNotThrow(() => assertVisualPlanCapacity(resumed.failedBeats));

  assert.doesNotThrow(() => assertVisualPlanCapacity([{beatId: "b9", reason: "model returned no shots", code: null}]),
    "a non-capacity planning failure keeps the existing best-effort behaviour");
  console.log("test_p03_visual_plan_capacity: passed");
} finally { removeTempDirSafe(planRoot); }
