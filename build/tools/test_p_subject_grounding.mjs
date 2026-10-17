#!/usr/bin/env node
// F21 part B: subject grounding accepts a box only when two independent models agree; never reads garbage as "absent".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {GROUNDING_TASKS, boxIou, decideGrounding, groundSubject, groundingPrompt, parseDetection, planTrackedAnchors} from "./lib/p_subject_grounding.mjs";

assert.deepEqual(parseDetection('{"boxes":[{"box_2d":[238,371,743,471],"label":"woman"}]}'), [{x: 0.371, y: 0.238, w: 0.1, h: 0.505}]);
assert.deepEqual(parseDetection("```json\n[]\n```"), [], "a fenced empty list is an explicit absent answer");
assert.throws(() => parseDetection("I cannot see it"), /not JSON/, "prose is a fault, never 'not visible'");
assert.throws(() => parseDetection('[{"box_2d":[500,500,400,600]}]'), /reversed/);
assert.throws(() => parseDetection('[{"box_2d":[0,0,1200,10]}]'), /malformed/);
assert.match(groundingPrompt("the intake tower"), /box_2d/);

const a = {x: 0.1, y: 0.1, w: 0.2, h: 0.2};
assert.ok(Math.abs(boxIou(a, a) - 1) < 1e-9);
assert.equal(boxIou(a, {x: 0.5, y: 0.5, w: 0.1, h: 0.1}), 0);
assert.deepEqual(decideGrounding({locate: [], check: []}), {status: "NOT_VISIBLE", bbox: null, iou: null});
assert.equal(decideGrounding({locate: [], check: [a]}).status, "UNCONFIRMED", "the models disagree on presence");
assert.equal(decideGrounding({locate: [a, {x: 0.6, y: 0.6, w: 0.2, h: 0.2}], check: [a]}).status, "AMBIGUOUS", "two candidate subjects: refuse rather than guess");
assert.equal(decideGrounding({locate: [a], check: [{x: 0.25, y: 0.25, w: 0.2, h: 0.2}]}).status, "UNCONFIRMED", "IoU below 0.5");
assert.equal(decideGrounding({locate: [{x: 0, y: 0, w: 1, h: 0.95}], check: [{x: 0, y: 0, w: 1, h: 0.95}]}).status, "SIZE_REJECTED", "a whole-frame box is not a trackable subject");
assert.deepEqual(decideGrounding({locate: [a], check: [{x: 0.11, y: 0.1, w: 0.2, h: 0.2}]}).status, "GROUNDED");

const root = makeTestTempDir("subject-grounding-");
try {
  const routing = {tasks: {[GROUNDING_TASKS.locate]: {model: "locator-model"}, [GROUNDING_TASKS.check]: {model: "check-model"}}};
  const bytes = Buffer.from("fixture frame"), frame = {bytes, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), timeMs: 1200};
  const calls = [];
  const transport = async request => { calls.push(request); assert.equal(request.transmissionPurpose, "editorial-check"); return {text: request.task === GROUNDING_TASKS.locate ? '{"boxes":[{"box_2d":[100,100,300,300]}]}' : '[{"box_2d":[105,100,300,300]}]', requestId: `${request.task}-1`}; };
  const first = await groundSubject({root, episode: "EP901", subject: "the tower", frame, routing, transport});
  assert.equal(first.status, "GROUNDED");
  assert.deepEqual(first.bbox, {x: 0.1, y: 0.1, w: 0.2, h: 0.2});
  assert.deepEqual(first.models, {locate: "locator-model", check: "check-model"});
  const again = await groundSubject({root, episode: "EP901", subject: "the tower", frame, routing, transport});
  assert.deepEqual(again, first);
  assert.equal(calls.length, 2, "a cached grounding makes no model call");
  await assert.rejects(groundSubject({root, episode: "EP901", subject: "the dam", frame, routing, transport: async () => ({fallback: true, errorClass: "RATE_LIMIT"})}), error => error.code === "RATE_LIMIT", "an unavailable model defers; it is never read as absent");
  await assert.rejects(groundSubject({root, episode: "EP901", subject: "x", frame, routing: {tasks: {[GROUNDING_TASKS.locate]: {model: "same"}, [GROUNDING_TASKS.check]: {model: "same"}}}, transport}), /two distinct routed models/);
  const live = JSON.parse(fs.readFileSync(path.resolve("build/config/llm_routing.json"), "utf8"));
  assert.deepEqual([live.tasks[GROUNDING_TASKS.locate].model, live.tasks[GROUNDING_TASKS.check].model, live.tasks[GROUNDING_TASKS.locate].mayAccept, live.tasks[GROUNDING_TASKS.check].mayAccept], ["gemini-robotics-er-2-preview", "gemini-3.8-flash", false, false], "the probed models, never flash-lite");
  // planTrackedAnchors: only grounded 16:9 video candidates long enough for the span get an anchor at their best moment.
  const requirement = {opportunityId: "track-1", candidateTreatmentIds: ["callout", "tracked-annotation"], timing: {durationMs: 3000}, visualPlan: {subject: "the intake tower"}, dataRefs: [], context: {entities: []}};
  const check = (candidateId, score, moments) => ({requirementId: "track-1", candidateId, decision: "ELIGIBLE_FOR_EDITORIAL_REVIEW", visualAssessment: {score}, ...(moments ? {moments} : {})});
  const checks = [check("good", 90, [{startMs: 61000}]), check("still", 85), check("square", 80), check("short", 70), check("absent", 60)];
  const assets = [{candidateId: "good", kind: "video", path: "v/good.mp4"}, {candidateId: "still", kind: "image", path: "v/still.jpg"}, {candidateId: "square", kind: "video", path: "v/sq.mp4"}, {candidateId: "short", kind: "video", path: "v/short.mp4"}, {candidateId: "absent", kind: "video", path: "v/absent.mp4"}];
  const candidates = [{candidateId: "good", technical: {width: 1920, height: 1080, durationMs: 62000}}, {candidateId: "square", technical: {width: 1080, height: 1080, durationMs: 60000}}, {candidateId: "short", technical: {width: 3840, height: 2160, durationMs: 2000}}, {candidateId: "absent", technical: {width: 1280, height: 720, durationMs: 9000}}];
  const grounded = [];
  const planned = await planTrackedAnchors({root, episode: "EP901", routing, requirements: [requirement, {...requirement, opportunityId: "plain", candidateTreatmentIds: ["push-in"]}], checks, assets, candidates, render: {width: 1920, height: 1080}, maxCandidatesPerRequirement: 5,
    extractFrame: ({timeMs}) => ({bytes: Buffer.from(`frame-${timeMs}`), sha256: crypto.createHash("sha256").update(`frame-${timeMs}`).digest("hex"), timeMs}),
    ground: async ({subject, frame}) => { grounded.push([subject, frame.timeMs]); return frame.timeMs === 59000 ? {status: "GROUNDED", bbox: {x: 0.4, y: 0.3, w: 0.1, h: 0.2}, iou: 0.9, identity: "8".repeat(64)} : {status: "NOT_VISIBLE", bbox: null, iou: null, identity: "9".repeat(64)}; }});
  assert.deepEqual(planned.report.map(row => [row.candidateId, row.status]), [["good", "GROUNDED"], ["still", "NOT_VIDEO"], ["square", "ASPECT_REJECTED"], ["short", "SOURCE_TOO_SHORT"], ["absent", "NOT_VISIBLE"]]);
  assert.deepEqual(grounded, [["the intake tower", 59000], ["the intake tower", 0]], "the best moment is clamped so the 3 s span fits the 62 s source");
  assert.deepEqual(planned.anchors.get("track-1\0good"), {media: {path: "v/good.mp4"}, transform: {sourceToRender: {cropX: 0, cropY: 0, cropW: 1, cropH: 1}, timeScale: 1, timeOffsetSec: 59}, anchor: {bbox: {x: 0.4, y: 0.3, w: 0.1, h: 0.2}, startSec: 59, endSec: 62, fps: 15}, groundingRef: "8".repeat(64)});
  assert.equal(planned.anchors.size, 1);
} finally { removeTempDirSafe(root); }
console.log("test_p_subject_grounding: PASS (two-model agreement, ambiguity and size refusals, faults never read as absent, cache)");
