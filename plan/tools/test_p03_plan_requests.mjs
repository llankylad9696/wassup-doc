import test from "node:test";
import assert from "node:assert/strict";
import {validateAnswer} from "./p03_plan_requests.mjs";
import {visualPlanCacheEntry} from "../../build/tools/lib/p03_visual_plan.mjs";

const payload = {purpose: "explain", beatContext: {entities: [], places: [], eras: [], actions: [], claims: []}, previousBeat: null, shots: [{shotId: "s1", narration: "the dam rose"}, {shotId: "s2", narration: "the river slowed"}]};
const entry = visualPlanCacheEntry({replan: false, payload});
const request = {schemaVersion: "P03PlanRequestV1", kind: "base", cacheName: entry.name, identity: entry.identity, cacheSchemaVersion: entry.schemaVersion, shotIds: ["s1", "s2"], systemText: "ignored", userText: JSON.stringify(payload)};
const row = shotId => ({shotId, visualRole: "archival", idealShot: "Archival view of the dam under construction", subject: "Hoover Dam", place: "Black Canyon", era: {label: "1930s", fromYear: 1931, toYear: 1935}, mustShow: [], mustAvoid: [], queries: {literal: "Hoover Dam construction", location: null, action: null, era: "Hoover Dam 1933", generic: null}});

test("a complete valid answer installs under the request's cache identity", () => {
  const out = validateAnswer(request, JSON.stringify({shots: [row("s1"), row("s2")]}));
  assert.equal(out.cacheName, entry.name);
  assert.equal(out.body.identity, entry.identity);
  assert.equal(out.body.schemaVersion, "VisualPlanBeatCacheV1");
});

test("a missing, duplicate, unrequested or invalid shot row is refused", () => {
  assert.throws(() => validateAnswer(request, JSON.stringify({shots: [row("s1")]})), /s2 needs exactly one row/);
  assert.throws(() => validateAnswer(request, JSON.stringify({shots: [row("s1"), row("s1"), row("s2")]})), /s1 needs exactly one row/);
  assert.throws(() => validateAnswer(request, JSON.stringify({shots: [row("s1"), row("s2"), row("s3")]})), /unrequested shots s3/);
  assert.throws(() => validateAnswer(request, JSON.stringify({shots: [row("s1"), {...row("s2"), visualRole: "vibes"}]})), /s2 is not a valid visual plan/);
});

test("a request whose payload does not hash to its recorded identity is refused", () => {
  assert.throws(() => validateAnswer({...request, userText: JSON.stringify({...payload, purpose: "other"})}, JSON.stringify({shots: [row("s1"), row("s2")]})), /identity does not match/);
});
