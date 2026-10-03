#!/usr/bin/env node
// DESIGNED SCENE ROUTER TEST (2026-08-07, Phase 2.5).
//
// WHAT THE MODULE IS FOR. 'designed-takeover' used to be one hardcoded template in gen.mjs, and the
// first full episode sent 31 of 193 beats through it -- 16% of runtime as the same gradient headline
// card, each carrying the same "two widened searches failed" rationale. The router turns "designed
// scene" into a decision with a real input. Its value therefore rests entirely on properties that
// are invisible in a rendered frame: that it fails closed on unbound data, that it is deterministic,
// and that falling back is RECORDED rather than neutral.
//
// The module is pure by design ("this module does NO file IO for episode data"), so all of that is
// directly testable, and it had no test. The config validation is exercised against synthetic
// configs; the live policy is loaded once to confirm the real file still satisfies its own rules.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dataCompleteness, fitDuration, loadSceneKinds, selectSceneKind } from "./lib/scene_router.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};

const tmpRoot = makeTestTempDir("scene-router-");
let seq = 0;
// Writes a policy into a throwaway root and returns that root, so loadSceneKinds' real path
// resolution is exercised rather than stubbed.
const rootWith = (config) => {
  const root = path.join(tmpRoot, `case-${seq++}`);
  fs.mkdirSync(path.join(root, "build", "config"), { recursive: true });
  fs.writeFileSync(path.join(root, "build", "config", "designed_scene_kinds.json"), JSON.stringify(config));
  return root;
};
const baseConfig = (over = {}) => ({
  schemaVersion: 1,
  renderers: { html: { available: true }, remotion: { available: false, blockedBy: "not wired" } },
  routing: { fallbackKind: "text-card", minDataCompleteness: 1, maxConsecutiveSameKind: 2, minSeparationSecSameKind: 45 },
  profileWeights: {},
  kinds: [
    { id: "rank-card", renderer: "html", narrativeRoles: ["rank-reveal"], durationSec: [3, 8], requires: { rank: "number", label: "string" } },
    { id: "text-card", renderer: "html", narrativeRoles: ["*"], durationSec: [2, 6], requires: { headline: "string" } },
  ],
  ...over,
});
const load = (config) => loadSceneKinds(rootWith(config));

console.log("POLICY VALIDATION");

check("a missing policy file throws", () => {
  assert.throws(() => loadSceneKinds(path.join(tmpRoot, "nothing-here")), /policy missing/);
});

check("malformed JSON throws, naming the file", () => {
  const root = path.join(tmpRoot, "bad-json");
  fs.mkdirSync(path.join(root, "build", "config"), { recursive: true });
  fs.writeFileSync(path.join(root, "build", "config", "designed_scene_kinds.json"), "{ nope");
  assert.throws(() => loadSceneKinds(root), /not valid JSON/);
});

check("a wrong schemaVersion throws rather than being read optimistically", () => {
  assert.throws(() => load(baseConfig({ schemaVersion: 2 })), /schemaVersion 1/);
});

check("duplicate kind ids are refused", () => {
  const config = baseConfig();
  config.kinds.push({ ...config.kinds[0] });
  assert.throws(() => load(config), /duplicate kind id/);
});

check("a kind naming an undeclared renderer is refused", () => {
  const config = baseConfig();
  config.kinds[0].renderer = "webgl";
  assert.throws(() => load(config), /unknown renderer/);
});

check("profileWeights naming a kind that does not exist is refused", () => {
  // The real bug this validation was written for: "relational" -- a CLASS name, not a kind id --
  // appeared in the true_crime weights, which would otherwise show up only as "never chosen".
  assert.throws(() => load(baseConfig({ profileWeights: { true_crime: { relational: 2 } } })), /unknown kind/);
});

check("an inverted or malformed durationSec range is refused", () => {
  const config = baseConfig();
  config.kinds[0].durationSec = [9, 3];
  assert.throws(() => load(config), /min <= max/);
});

check("THE GAP CLOSED: a kind with no narrativeRoles is refused", () => {
  // roleMatches reads `kind.narrativeRoles || []`, and an empty list matches no beat -- so such a
  // kind is unselectable for every beat, forever, while looking perfectly fine in the config.
  const config = baseConfig();
  delete config.kinds[0].narrativeRoles;
  assert.throws(() => load(config), /narrativeRoles/);
  const empty = baseConfig();
  empty.kinds[0].narrativeRoles = [];
  assert.throws(() => load(empty), /narrativeRoles/);
});

check("maxPerEpisode: 0 is refused -- it declares a kind that may never be used", () => {
  const config = baseConfig();
  config.kinds[0].maxPerEpisode = 0;
  assert.throws(() => load(config), /maxPerEpisode/);
});

check("maxConsecutiveSameKind: 0 is refused -- slice(-0) is the whole history", () => {
  // A genuine JavaScript trap: history.slice(-0) === history.slice(0), so a 0 would silently
  // compare against every beat routed so far instead of the intended tail.
  assert.throws(() => load(baseConfig({ routing: { fallbackKind: "text-card", maxConsecutiveSameKind: 0 } })), /maxConsecutiveSameKind/);
});

check("a fallbackKind that is not a declared kind is refused", () => {
  assert.throws(() => load(baseConfig({ routing: { fallbackKind: "does-not-exist" } })), /fallbackKind/);
});

check("THE LIVE POLICY satisfies its own rules", () => {
  const config = loadSceneKinds(process.cwd());
  assert.ok(config.kinds.length >= 2);
  for (const kind of config.kinds) assert.ok(kind.narrativeRoles?.length, `${kind.id} must declare roles`);
});

console.log("\nDATA COMPLETENESS -- ABSENCE IS NOT SATISFACTION");

const kindRequiring = (requires) => ({ id: "k", requires });

check("a fully bound kind is complete", () => {
  assert.equal(dataCompleteness(kindRequiring({ rank: "number", label: "string" }), { rank: 3, label: "Tuna" }), 1);
});

check("null, empty string, NaN and [] all read as ABSENT", () => {
  // These are what an unresolved binding looks like. Treating any as satisfied is how a designed
  // scene ends up rendering a blank.
  assert.equal(dataCompleteness(kindRequiring({ v: "number" }), { v: null }), 0);
  assert.equal(dataCompleteness(kindRequiring({ v: "string" }), { v: "" }), 0);
  assert.equal(dataCompleteness(kindRequiring({ v: "string" }), { v: "   " }), 0, "whitespace is not a label");
  assert.equal(dataCompleteness(kindRequiring({ v: "number" }), { v: Number.NaN }), 0);
  assert.equal(dataCompleteness(kindRequiring({ v: { type: "array", minLength: 1 } }), { v: [] }), 0);
  assert.equal(dataCompleteness(kindRequiring({ v: "number" }), {}), 0);
});

check("a numeric zero IS present -- it is a value, not an absence", () => {
  assert.equal(dataCompleteness(kindRequiring({ v: "number" }), { v: 0 }), 1);
});

check("optional requirements are satisfied by absence", () => {
  assert.equal(dataCompleteness(kindRequiring({ v: "string?" }), {}), 1);
  assert.equal(dataCompleteness(kindRequiring({ v: "string?" }), { v: "x" }), 1);
});

check("partial binding gives a fraction, not a pass", () => {
  assert.equal(dataCompleteness(kindRequiring({ a: "number", b: "number" }), { a: 1 }), 0.5);
});

check("array specs enforce length and element shape", () => {
  const spec = kindRequiring({ rows: { type: "array", minLength: 2, maxLength: 4, of: "string" } });
  assert.equal(dataCompleteness(spec, { rows: ["a", "b"] }), 1);
  assert.equal(dataCompleteness(spec, { rows: ["a"] }), 0, "below minLength");
  assert.equal(dataCompleteness(spec, { rows: ["a", "b", "c", "d", "e"] }), 0, "above maxLength");
  assert.equal(dataCompleteness(spec, { rows: ["a", ""] }), 0, "an empty element is an unresolved element");
  assert.equal(dataCompleteness(spec, { rows: "not an array" }), 0);
});

check("a kind requiring nothing is trivially complete", () => {
  assert.equal(dataCompleteness(kindRequiring({}), {}), 1);
  assert.equal(dataCompleteness({ id: "k" }, {}), 1);
});

console.log("\nSELECTION");

const CONFIG = load(baseConfig());
const bound = { rank: 3, label: "Tuna", headline: "Something" };

check("a config is required -- selection never guesses one", () => {
  assert.throws(() => selectSceneKind({ beat: {}, config: null }), /requires a config/);
});

check("a fully bound, role-matching beat routes to the designed kind", () => {
  const result = selectSceneKind({ beat: { narrativeRole: "rank-reveal" }, bindings: bound, config: CONFIG });
  assert.equal(result.kindId, "rank-card");
  assert.equal(result.deficit, null);
});

check("unbound data falls back, and the fallback is a RECORDED deficit", () => {
  // Falling to the text card must never be a neutral outcome -- that is what let the first full
  // episode ship 31 gradient cards without anything registering a problem.
  const result = selectSceneKind({ beat: { narrativeRole: "rank-reveal" }, bindings: { headline: "x" }, config: CONFIG });
  assert.equal(result.kindId, "text-card");
  assert.ok(result.deficit, "the fallback must carry a deficit");
  assert.match(result.deficit.nearest[0].reasons.join(" "), /data completeness/);
});

check("a role mismatch is ineligible, and the reason is recorded", () => {
  const result = selectSceneKind({ beat: { narrativeRole: "cold-open" }, bindings: bound, config: CONFIG });
  assert.equal(result.kindId, "text-card");
  assert.match(result.deficit.nearest.map((n) => n.reasons.join(" ")).join(" "), /narrativeRole/);
});

check("a beat with NO role matches nothing but the wildcard", () => {
  const result = selectSceneKind({ beat: {}, bindings: bound, config: CONFIG });
  assert.equal(result.kindId, "text-card");
});

check("an unavailable renderer blocks its kinds, and says why", () => {
  const config = load(baseConfig({
    renderers: { html: { available: true }, remotion: { available: false, blockedBy: "not wired" } },
    kinds: [
      { id: "globe", renderer: "remotion", narrativeRoles: ["cold-open"], durationSec: [3, 8], requires: {} },
      { id: "text-card", renderer: "html", narrativeRoles: ["*"], durationSec: [2, 6], requires: {} },
    ],
  }));
  const result = selectSceneKind({ beat: { narrativeRole: "cold-open" }, bindings: {}, config });
  assert.equal(result.kindId, "text-card");
  assert.match(result.deficit.nearest[0].reasons.join(" "), /not wired/,
    "'globe would have fired here if Remotion were wired' must be visible, not invisible");
});

check("maxPerEpisode is enforced from history", () => {
  const config = load(baseConfig({
    kinds: [
      { id: "rank-card", renderer: "html", narrativeRoles: ["rank-reveal"], durationSec: [3, 8], requires: {}, maxPerEpisode: 2 },
      { id: "text-card", renderer: "html", narrativeRoles: ["*"], durationSec: [2, 6], requires: {} },
    ],
  }));
  const history = [{ kindId: "rank-card", startSec: 0 }, { kindId: "rank-card", startSec: 100 }];
  const result = selectSceneKind({ beat: { narrativeRole: "rank-reveal" }, bindings: {}, history, config });
  assert.equal(result.kindId, "text-card");
  assert.match(result.deficit.nearest[0].reasons.join(" "), /maxPerEpisode/);
});

check("a profile weight of 0 disables a kind for that profile", () => {
  const config = load(baseConfig({ profileWeights: { minimal: { "rank-card": 0 } } }));
  assert.equal(selectSceneKind({ beat: { narrativeRole: "rank-reveal" }, bindings: bound, profileId: "minimal", config }).kindId, "text-card");
  assert.equal(selectSceneKind({ beat: { narrativeRole: "rank-reveal" }, bindings: bound, profileId: "other", config }).kindId, "rank-card");
});

check("DETERMINISM: identical inputs give an identical result", () => {
  // snapshot_regression.mjs flaps if this is ever untrue.
  const call = () => selectSceneKind({ beat: { narrativeRole: "rank-reveal", timelineStartSec: 12 }, bindings: bound, history: [{ kindId: "rank-card", startSec: 1 }], config: CONFIG });
  assert.deepEqual(call(), call());
});

check("ties break by declaration order, never by chance", () => {
  const config = load(baseConfig({
    kinds: [
      { id: "first", renderer: "html", narrativeRoles: ["evidence"], durationSec: [3, 8], requires: {} },
      { id: "second", renderer: "html", narrativeRoles: ["evidence"], durationSec: [3, 8], requires: {} },
      { id: "text-card", renderer: "html", narrativeRoles: ["*"], durationSec: [2, 6], requires: {} },
    ],
  }));
  for (let i = 0; i < 5; i++) {
    assert.equal(selectSceneKind({ beat: { narrativeRole: "evidence" }, bindings: {}, config }).kindId, "first");
  }
});

check("`considered` reports every kind weighed, eligible or not", () => {
  const result = selectSceneKind({ beat: { narrativeRole: "rank-reveal" }, bindings: {}, config: CONFIG });
  assert.ok(result.considered.length >= 1);
  for (const entry of result.considered) {
    if (!entry.eligible) assert.ok(entry.reasons?.length, `${entry.kindId} must say why it was excluded`);
  }
});

console.log("\nDURATION FITTING");

const kind = { id: "rank-card", durationSec: [3, 8] };

check("a duration inside the range passes through untouched", () => {
  assert.deepEqual(fitDuration(kind, 5), { durationSec: 5, conflict: null });
});

check("too short and too long both CLAMP AND REPORT", () => {
  // Reporting rather than silently stretching is the point: a rank card held for 9s and a timeline
  // crushed into 1.2s are both real defects, and the storyboard is where they get resolved.
  const short = fitDuration(kind, 1.2);
  assert.equal(short.durationSec, 3);
  assert.match(short.conflict, /needs >= 3s/);
  const long = fitDuration(kind, 9);
  assert.equal(long.durationSec, 8);
  assert.match(long.conflict, /at most 8s/);
});

check("a non-finite duration is a conflict, not a crash", () => {
  for (const value of [undefined, null, Number.NaN, "5"]) {
    const result = fitDuration(kind, value);
    assert.equal(result.durationSec, 3);
    assert.match(result.conflict, /no finite duration/);
  }
});

check("the range boundaries themselves are accepted", () => {
  assert.equal(fitDuration(kind, 3).conflict, null);
  assert.equal(fitDuration(kind, 8).conflict, null);
});

removeTempDirSafe(tmpRoot);

if (failures) {
  console.error(`\nSCENE ROUTER TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nSCENE ROUTER TEST PASS: unbound data cannot route a designed scene, a kind that could never be chosen is refused at load, falling back is always a recorded deficit, and selection is deterministic.`);
