#!/usr/bin/env node
// W572: a beat's visual-plan identity carries only deterministic inputs (never another beat's model answer), every beat is
// planned concurrently, and v1 plans already cached are adopted once under their v2 identity without a model call.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {attachVisualPlans, legacyVisualPlanIdentity} from "./lib/p03_visual_plan.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w572-p03-"));
const episode = "EP900";
try {
  const text = ["Crews", "poured", "concrete", "day", "and", "night", "The", "lake", "fell", "for", "years", "Turbines", "lost", "power", "slowly"];
  const alignment = {words: text.map((word, index) => ({wordId: `w-${index + 1}`, text: word}))};
  const ids = (from, count) => Array.from({length: count}, (_, offset) => `w-${from + offset}`);
  const context = {entities: [{name: "Hoover Dam"}], places: [{label: "Black Canyon"}], eras: [{label: "2026"}], actions: [], claims: []};
  const row = (opportunityId, beatId, from, count) => ({opportunityId, beatId, chapterId: "c1", kind: "base", purpose: `show ${beatId}`, context, sourceSpan: {wordIds: ids(from, count), startMs: from * 100}});
  const requirements = [row("r1", "b1", 1, 3), row("r2", "b1", 4, 3), row("r3", "b2", 7, 5), row("r4", "b3", 12, 4)];
  const planRow = (shotId, subject) => ({shotId, schemaVersion: "VisualPlanV2", visualRole: "process", idealShot: `${subject} ${shotId}`, subject, place: "Black Canyon", era: {label: subject, fromYear: 2026, toYear: 2026}, mustShow: [], mustAvoid: [], queries: {literal: `${subject} literal`, location: null, action: null, era: null, generic: "construction"}, intent: "process", options: [
    {rank: 1, sourceNeed: {role: "process", subject, era: null, searchSet: {literal: `${subject} process`, location: null, action: null, era: null, generic: null}}, treatmentIntent: "process-3d", whyBest: "Explains the physical process with a clear spatial sequence."},
    {rank: 2, sourceNeed: {role: "establishing", subject, era: null, searchSet: {literal: `${subject} construction`, location: null, action: null, era: null, generic: null}}, treatmentIntent: "footage-action", whyBest: "Shows the action in its real setting."},
  ]});
  const spec = {model: "claude-opus-5-5", provider: "claude-desktop"};
  const makeClient = (wording, {gate = null} = {}) => {
    const calls = [];
    let inFlight = 0, maxInFlight = 0;
    return {calls, get maxInFlight() { return maxInFlight; }, getTaskSpec: () => spec,
      async call(task, request) {
        const payload = JSON.parse(request.userText);
        calls.push(payload);
        inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
        try { if (gate) await gate(); return {text: JSON.stringify({shots: payload.shots.map(shot => planRow(shot.shotId, wording))})}; }
        finally { inFlight--; }
      }};
  };
  const run = client => attachVisualPlans({context: {root, episode}, requirements, alignment, client});
  const dir = path.join(root, "build/runtime/pipeline", episode, "visual_plans");

  // Concurrency: three beats of ONE chapter are all in flight together (v1 planned a chapter one beat at a time).
  let release;
  const opened = new Promise(resolve => { release = resolve; });
  const first = makeClient("modern day", {gate: () => opened});
  const pending = run(first);
  for (let i = 0; i < 50 && first.calls.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(first.calls.length, 3, "every beat of the chapter is requested before any answer returns");
  release();
  const baseline = await pending;
  assert.equal(first.maxInFlight, 3);
  assert.equal(baseline.modelCalls, 3);
  assert.equal(baseline.planned, 4);
  assert.equal(first.calls.some(payload => "previousState" in payload), false, "no model output is carried between beats");
  const b2 = first.calls.find(payload => payload.shots[0].narration.startsWith("The lake"));
  assert.deepEqual(b2.previousBeat, {purpose: "show b1", narration: "day and night", places: ["Black Canyon"], eras: ["2026"], entities: ["Hoover Dam"]}, "previousBeat is the prior beat's own narration and sourced context");
  assert.equal(first.calls.find(payload => payload.shots[0].narration.startsWith("Crews")).previousBeat, null);

  // Cascade: re-asking beat b1 with different wording leaves every later beat's identity (and cache hit) intact.
  const b1File = fs.readdirSync(dir).find(name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")).shots.length === 2);
  fs.rmSync(path.join(dir, b1File));
  const second = makeClient("modern");
  const rerun = await run(second);
  assert.equal(second.calls.length, 1, "only the uncached beat is asked again");
  assert.equal(rerun.cached, 2);
  assert.equal(rerun.requirements[2].visualPlan.subject, "modern day", "the later beat keeps its cached plan");
  assert.equal(rerun.requirements[0].visualPlan.subject, "modern");

  // v1 adoption: v1 cache entries (previousState chained from v1 answers) are recomputed and adopted with no model call.
  fs.rmSync(dir, {recursive: true, force: true});
  fs.mkdirSync(dir, {recursive: true});
  const frame = beatId => ({purpose: `show ${beatId}`, beatContext: {entities: ["Hoover Dam"], places: ["Black Canyon"], eras: ["2026"], actions: [], claims: []}});
  const v1 = [
    {beatId: "b1", shots: [{shotId: "s1", narration: "Crews poured concrete"}, {shotId: "s2", narration: "day and night"}], subject: "v1 b1"},
    {beatId: "b2", shots: [{shotId: "s1", narration: "The lake fell for years"}], subject: "v1 b2"},
    {beatId: "b3", shots: [{shotId: "s1", narration: "Turbines lost power slowly"}], subject: "v1 b3"},
  ];
  let state = null;
  for (const beat of v1) {
    const identity = legacyVisualPlanIdentity({...frame(beat.beatId), previousState: state, shots: beat.shots}, spec);
    fs.writeFileSync(path.join(dir, `${identity}.json`), JSON.stringify({schemaVersion: "VisualPlanBeatCacheV1", identity, shots: beat.shots.map(shot => planRow(shot.shotId, beat.subject))}));
    state = {subject: beat.subject, place: "Black Canyon", era: beat.subject};
  }
  const refusing = {getTaskSpec: () => spec, async call() { throw new Error("adoption must not call the model"); }};
  const adopted = await run(refusing);
  assert.equal(adopted.adoptedLegacy, 3);
  assert.equal(adopted.modelCalls, 0);
  assert.deepEqual(adopted.requirements.map(item => item.visualPlan.subject), ["v1 b1", "v1 b1", "v1 b2", "v1 b3"]);
  const v2Files = fs.readdirSync(dir).map(name => JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"))).filter(body => body.adoptedFrom === "visual-plan-v1");
  assert.equal(v2Files.length, 3, "each adoption is recorded in its v2 cache entry");
  const again = await run(refusing);
  assert.equal(again.cached, 3, "adopted plans are ordinary v2 cache hits afterwards");
  assert.equal(again.adoptedLegacy, 0);

  // A broken v1 chain adopts only the beats before the first v1 miss; the rest are planned.
  fs.rmSync(dir, {recursive: true, force: true});
  fs.mkdirSync(dir, {recursive: true});
  const identity = legacyVisualPlanIdentity({...frame("b1"), previousState: null, shots: v1[0].shots}, spec);
  fs.writeFileSync(path.join(dir, `${identity}.json`), JSON.stringify({schemaVersion: "VisualPlanBeatCacheV1", identity, shots: v1[0].shots.map(shot => planRow(shot.shotId, "v1 b1"))}));
  const partialClient = makeClient("fresh");
  const partial = await run(partialClient);
  assert.equal(partial.adoptedLegacy, 1);
  assert.equal(partial.modelCalls, 2);
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
process.stdout.write("test_p03_visual_plan_identity: PASS\n");
