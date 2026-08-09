#!/usr/bin/env node
// EDITORIAL-SCENES AUTHORING CONTRACT TEST (Phase 3.0 slice A).
//
// WHAT THIS PROVES. The locked storyboard's editorial layer accepts a complete, honestly authored
// global/editorial-card package, and REFUSES the specific ways that package can be wrong in a way
// that would otherwise be papered over downstream:
//   - a required global slot missing (gen.mjs dereferences those unguarded -> render crash)
//   - a DETERMINISTIC_DERIVATION field authored as prose (the failure Phase 3.0 removes)
//   - placeholder copy, wrong copy arity, unknown copy keys, duplicate slots
//   - chapter membership overlapping, so the item partition is ambiguous
//   - placement that is not a positive window inside the episode
//   - a stat with a label but no value (the number must be selected, never composed)
//
// WHY THE VALID FIXTURE IS SYNTHESIZED FROM THE CONTRACT. Hand-writing an expected payload here
// would create a second enumeration of the slot catalog that drifts from
// build/config/legacy_data_contract.json the first time a slot changes -- and a test that asserts a
// stale shape is worse than no test, because it manufactures confidence. Instead the fixture is
// GENERATED from the contract, so adding a slot to the contract automatically extends this test.
//
// NON-EP900, NON-EP001, BY CONSTRUCTION. This suite never reads or writes a real episode's
// storyboard, spends nothing, and requires no LLM: the document is built in memory. It exercises
// the authoring CONTRACT, which is exactly the part that must hold before any episode copy exists.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  loadEditorialContract, validateEditorialScenes, buildEditorialScaffold,
  checkStatTraceability, ContractError, hasSubstance,
} from "./lib/editorial_scenes.mjs";

const ROOT = process.cwd();
const POLICY = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "storyboard_intelligence.json"), "utf8")).editorialScenes;
assert.ok(POLICY, "storyboard_intelligence.json must declare an editorialScenes policy block");
const CONTRACT = loadEditorialContract(ROOT, POLICY.contractFile);
const DURATION = 900;

// The presence-is-not-correctness floor is IMPORTED, not restated: storyboard.mjs (the lock gate)
// and author_storyboard_draft.mjs (the authoring stage) inject this same function, so the test
// exercises the floor that actually runs rather than a lookalike that could drift from it.

const run = (doc, stage = "final") => validateEditorialScenes({
  doc, stage, policy: POLICY, contract: CONTRACT, durationSec: DURATION, continuity: 0.05, hasSubstance,
});

// ---------------------------------------------------------------- fixture synthesis
let cursor = 10;
const nextWindow = (keys) => {
  const start = cursor; cursor += 12;
  return keys.includes("end") ? { start, end: start + 8 } : { start, dur: 8 };
};
const copyFor = (spec) => {
  const out = {};
  for (const key of spec.copy || []) {
    if ((spec.arrayCopy || []).includes(key)) {
      out[key] = spec.rowCopy
        ? [Object.fromEntries(spec.rowCopy.map((rk) => [rk, `authored ${rk} row value`]))]
        : ["first authored chip", "second authored chip"];
    } else {
      out[key] = `authored ${key} copy for this card`;
    }
  }
  return out;
};
const globalScenes = () => Object.entries(CONTRACT.slots).map(([slot, spec]) => {
  const base = { kind: "global", slot };
  if (spec.list) return { ...base, entries: [{ copy: copyFor(spec), placement: nextWindow(spec.placement || []) }] };
  return { ...base, copy: copyFor(spec), placement: nextWindow(spec.placement || []) };
});
const itemCopy = () => {
  const out = {};
  for (const [key, row] of CONTRACT.authorableItems) {
    if (row.editorialShape === "text") out[key] = `authored ${key} line for this item card`;
    else if (row.editorialShape === "number") out[key] = 4.5;
    else if (row.editorialShape === "boolean") out[key] = false;
    else if (row.editorialShape === "stat") out[key] = { value: "62", suffix: "%", label: "of loaves tested" };
  }
  return out;
};
const validDoc = () => {
  cursor = 10;
  return {
    editorialScenes: [
      ...globalScenes(),
      { kind: "chapter", id: "ch0_intro", memberItemNumbers: [] },
      { kind: "chapter", id: "ch1_items_10_9", memberItemNumbers: [10, 9] },
      { kind: "chapter", id: "ch2_items_8_7", memberItemNumbers: [8, 7] },
      { kind: "item", itemNumber: 10, copy: itemCopy() },
      { kind: "item", itemNumber: 9, copy: { sub: "one authored subtitle line", hold: 3, needsPlate: false } },
    ],
  };
};

// A mutation helper that fails loudly if the mutation was a no-op: a "negative" test that silently
// stopped mutating anything would pass forever while testing nothing.
const mutate = (fn) => {
  const doc = validDoc();
  const before = JSON.stringify(doc);
  fn(doc, doc.editorialScenes);
  assert.notEqual(JSON.stringify(doc), before, "mutation was a no-op — the test would prove nothing");
  return doc;
};
const findScene = (scenes, pred) => {
  const hit = scenes.find(pred);
  assert.ok(hit, "fixture is missing the scene this case mutates");
  return hit;
};
const expectFail = (doc, needle, what) => {
  const errs = run(doc);
  assert.ok(errs.length, `${what}: expected a violation, got none`);
  assert.ok(errs.some((e) => e.includes(needle)),
    `${what}: no violation mentioned "${needle}".\n  got: ${errs.join("\n       ")}`);
};

const cases = [];
const test = (name, fn) => cases.push([name, fn]);

// ---------------------------------------------------------------- cases
test("a complete contract-synthesized package validates clean", () => {
  const errs = run(validDoc());
  assert.deepEqual(errs, [], `expected no violations, got:\n  ${errs.join("\n  ")}`);
});

test("every required slot in the contract is actually enforced", () => {
  const required = Object.entries(CONTRACT.slots).filter(([, s]) => s.required === true).map(([k]) => k);
  assert.ok(required.length >= 10, `contract should declare the required global slots (found ${required.length})`);
  for (const slot of required) {
    const doc = mutate((d) => { d.editorialScenes = d.editorialScenes.filter((s) => s.slot !== slot); });
    expectFail(doc, `required global slot "${slot}"`, `dropping ${slot}`);
  }
});

test("an optional slot may be omitted entirely", () => {
  const optional = Object.entries(CONTRACT.slots).find(([, s]) => s.required === false);
  assert.ok(optional, "contract should declare at least one optional slot");
  const doc = mutate((d) => { d.editorialScenes = d.editorialScenes.filter((s) => s.slot !== optional[0]); });
  assert.deepEqual(run(doc), [], `omitting optional slot ${optional[0]} must be allowed`);
});

test("a derived field cannot be authored as item-card copy", () => {
  // These are the contract's DETERMINISTIC_DERIVATION / EXISTING_UPSTREAM rows. Authoring one is
  // the precise failure Phase 3.0 removes: it turns a computed value into prose nobody derived.
  for (const key of ["announce", "img", "name", "org", "cue", "n"]) {
    assert.ok(CONTRACT.itemRows[key], `contract should classify ITEMS.${key}`);
    assert.notEqual(CONTRACT.itemRows[key].inEditorialScenes, true, `ITEMS.${key} must not be authorable`);
    const doc = mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 9).copy[key] = "42"; });
    expectFail(doc, `"${key}" is not an authorable item-card field`, `authoring ${key}`);
  }
});

test("a per-item pacing decision is required of the author, not filled in downstream", () => {
  // 2026-08-09 user decision: ITEMS[].hold is CREATIVE_AUTHORED. Read from the contract's
  // editorialRequired flag rather than named here, so this case follows the contract if it changes.
  const required = [...CONTRACT.authorableItems].filter(([, r]) => r.editorialRequired === true);
  assert.ok(required.length, "the contract should mark at least one item-card field required of every item");
  for (const [key, row] of required) {
    assert.equal(row.category, "CREATIVE_AUTHORED", `${key} must be an authored decision, never derived`);
    const doc = mutate((d, s) => { delete findScene(s, (x) => x.kind === "item" && x.itemNumber === 9).copy[key]; });
    expectFail(doc, `copy.${key} is required on every item`, `dropping ${key} from one item`);
  }
});

test("an authored pacing value is checked for technical validity only", () => {
  const constrained = [...CONTRACT.authorableItems].filter(([, r]) => r.constraintRange);
  assert.ok(constrained.length, "the contract should resolve at least one envelope pointer");
  for (const [key, row] of constrained) {
    const [min, max] = row.constraintRange;
    // The envelope is RESOLVED from the channel's own format data, never restated in the contract.
    assert.ok(row.constraintRef.includes("#"), `${key} must point at its envelope`);
    for (const bad of [min - 0.1, max + 0.1])
      expectFail(mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 9).copy[key] = bad; }),
        `is outside the ${min}-${max} envelope`, `${key}=${bad}`);
    // Everything inside it is the author's call: the gate refuses unexecutable values, not tastes.
    for (const ok of [min, (min + max) / 2, max]) {
      cursor = 10;
      const doc = validDoc();
      for (const scene of doc.editorialScenes) if (scene.kind === "item") scene.copy[key] = ok;
      assert.deepEqual(run(doc), [], `${key}=${ok} is a legitimate editorial choice`);
    }
  }
});

test("the scaffold states the pacing requirement and its envelope, and supplies no value", () => {
  const sc = buildEditorialScaffold({ contract: CONTRACT, itemNumbers: EPISODE_ITEMS });
  for (const [key, row] of [...CONTRACT.authorableItems].filter(([, r]) => r.editorialRequired === true)) {
    const field = sc.itemScenes.authorableFields.find((f) => f.key === key);
    assert.ok(field, `${key} must appear in the authoring worklist`);
    assert.equal(field.required, true, `${key} must read as a requirement, not an optional card field`);
    if (row.constraintRange) assert.deepEqual(field.mustFallWithin.range, row.constraintRange, `${key}'s envelope must be published to the author`);
    assert.equal("value" in field, false, "the scaffold states the decision and supplies nothing inside the envelope");
  }
});

test("a field absent from the contract entirely is refused", () => {
  const doc = mutate((d, s) => { findScene(s, (x) => x.kind === "item").copy.vibe = "invented field"; });
  expectFail(doc, "not in the legacy field-ownership contract at all", "unknown item field");
});

test("placeholder copy does not satisfy an authored slot", () => {
  for (const filler of ["tbd", "x", "  ", ""]) {
    const doc = mutate((d, s) => { findScene(s, (x) => x.slot === "disclaimer").copy.line = filler; });
    expectFail(doc, "placeholder copy", `filler "${filler}"`);
  }
});

test("copy arity is enforced in both directions", () => {
  const listy = Object.entries(CONTRACT.slots).find(([, s]) => (s.arrayCopy || []).length);
  assert.ok(listy, "contract should declare at least one arrayCopy slot");
  const [slot, spec] = listy, key = spec.arrayCopy[0];
  expectFail(mutate((d, s) => { findScene(s, (x) => x.slot === slot).copy[key] = "a single line"; }),
    "must be a non-empty list", "scalar where a list is declared");
  expectFail(mutate((d, s) => { findScene(s, (x) => x.slot === slot).copy[key] = []; }),
    "must be a non-empty list", "empty list");
  const scalarSlot = Object.entries(CONTRACT.slots).find(([, s]) => (s.copy || []).some((c) => !(s.arrayCopy || []).includes(c)) && !s.list);
  const scalarKey = scalarSlot[1].copy.find((c) => !(scalarSlot[1].arrayCopy || []).includes(c));
  expectFail(mutate((d, s) => { findScene(s, (x) => x.slot === scalarSlot[0]).copy[scalarKey] = ["a", "list"]; }),
    "is a single value, not a list", "list where a scalar is declared");
});

test("a copy key the slot does not declare is refused", () => {
  const doc = mutate((d, s) => { findScene(s, (x) => x.slot === "disclaimer").copy.headline = "smuggled extra card copy"; });
  expectFail(doc, "is not a declared copy key", "undeclared copy key");
});

test("a global slot cannot be authored twice", () => {
  const doc = mutate((d, s) => { s.push(JSON.parse(JSON.stringify(findScene(s, (x) => x.slot === "disclaimer")))); });
  expectFail(doc, "declared twice", "duplicate slot");
});

test("an unknown slot name is refused", () => {
  const doc = mutate((d, s) => { findScene(s, (x) => x.slot === "disclaimer").slot = "sponsorBumper"; });
  expectFail(doc, "unknown slot", "invented slot");
});

test("placement must be a positive window inside the episode", () => {
  expectFail(mutate((d, s) => { findScene(s, (x) => x.slot === "disclaimer").placement.end = DURATION + 60; }),
    "is past the episode duration", "placement past the end");
  expectFail(mutate((d, s) => { const sc = findScene(s, (x) => x.slot === "disclaimer"); sc.placement.end = sc.placement.start; }),
    "positive window", "zero-length window");
  expectFail(mutate((d, s) => { findScene(s, (x) => x.slot === "disclaimer").placement.start = -1; }),
    "non-negative number of seconds", "negative start");
  expectFail(mutate((d, s) => { delete findScene(s, (x) => x.slot === "disclaimer").placement.end; }),
    "placement.end must be", "missing placement key");
});

test("chapter membership is a partition, and the id is the slice basename", () => {
  expectFail(mutate((d, s) => { findScene(s, (x) => x.id === "ch2_items_8_7").memberItemNumbers = [10, 8]; }),
    "already claimed by chapter", "overlapping membership");
  expectFail(mutate((d, s) => { findScene(s, (x) => x.id === "ch1_items_10_9").id = "Chapter One"; }),
    "id must match", "non-slug chapter id");
  expectFail(mutate((d, s) => { delete findScene(s, (x) => x.id === "ch0_intro").memberItemNumbers; }),
    "memberItemNumbers", "omitted membership");
  expectFail(mutate((d, s) => { findScene(s, (x) => x.id === "ch1_items_10_9").memberItemNumbers = ["10"]; }),
    "not an integer item number", "string item number");
  expectFail(mutate((d) => { d.editorialScenes = d.editorialScenes.filter((s) => s.kind !== "chapter"); }),
    "no chapter editorialScene", "no chapters at all");
});

test("an item scene cannot be declared twice", () => {
  const doc = mutate((d, s) => { s.push({ kind: "item", itemNumber: 9, copy: { sub: "a second scene for the same item", hold: 3, needsPlate: false } }); });
  expectFail(doc, "duplicate item scene", "duplicate item");
});

test("a stat needs a selected value, not just a label", () => {
  const statKey = [...CONTRACT.authorableItems].find(([, r]) => r.editorialShape === "stat")?.[0];
  assert.ok(statKey, "contract should declare a stat-shaped item field");
  expectFail(mutate((d, s) => { delete findScene(s, (x) => x.kind === "item" && x.itemNumber === 10).copy[statKey].value; }),
    "must be selected from", "stat without a value");
  expectFail(mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 10).copy[statKey].label = "tbd"; }),
    "label is missing or placeholder", "stat without a real label");
  expectFail(mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 10).copy[statKey] = "62%"; }),
    "must be an object", "stat authored as a bare string");
});

test("shape violations on typed item fields are caught", () => {
  const boolKey = [...CONTRACT.authorableItems].find(([, r]) => r.editorialShape === "boolean")?.[0];
  const numKey = [...CONTRACT.authorableItems].find(([, r]) => r.editorialShape === "number")?.[0];
  if (boolKey) expectFail(mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 10).copy[boolKey] = "yes"; }),
    "must be a boolean", boolKey);
  if (numKey) expectFail(mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 10).copy[numKey] = "halfway"; }),
    "must be a number", numKey);
});

test("a list slot requires real entries", () => {
  const listSlot = Object.entries(CONTRACT.slots).find(([, s]) => s.list);
  assert.ok(listSlot, "contract should declare at least one list slot");
  const doc = mutate((d, s) => { findScene(s, (x) => x.slot === listSlot[0]).entries = []; });
  expectFail(doc, "non-empty entries[]", "empty list slot");
});

test("an unknown scene kind is refused rather than ignored", () => {
  const doc = mutate((d, s) => { s.push({ kind: "interstitial", copy: {} }); });
  expectFail(doc, "is not one of", "unknown kind");
});

test("an empty editorial layer fails at lock", () => {
  expectFail({ editorialScenes: [] }, "editorialScenes[] is missing or empty", "empty at final");
  expectFail({}, "editorialScenes[] is missing or empty", "absent at final");
  assert.deepEqual(run({}, "draft"), [], "a non-lock stage must not require the editorial layer");
});

test("the contract itself fails closed when it cannot be trusted", () => {
  assert.throws(() => loadEditorialContract(ROOT, "build/config/does_not_exist.json"), ContractError,
    "a missing contract must raise ContractError, never validate vacuously");
  assert.throws(() => loadEditorialContract(ROOT, ""), ContractError,
    "an undeclared contractFile must raise ContractError");
});

test("every authorable item field declares a shape the validator understands", () => {
  for (const [key, row] of CONTRACT.authorableItems)
    assert.ok(["text", "number", "boolean", "stat"].includes(row.editorialShape),
      `ITEMS.${key} declares editorialShape "${row.editorialShape}", which the validator cannot act on`);
});

// ---------------------------------------------------------------- slice B: authoring contract
// The three states stay separate and are tested as three things:
//     authoring scaffold  ->  authored payload  ->  locked valid storyboard
// The scaffold is prompt/worklist input and is never a storyboard. The authored payload is a
// COMPLETE creative response, injected here as a deterministic stub -- no model is called, so this
// proves the contract without manufacturing episode editorial truth or spending anything.
const EPISODE_ITEMS = [10, 9, 8, 7, 101];

test("the scaffold derives its requirements from the contract, not from hardcoded names", () => {
  const sc = buildEditorialScaffold({ contract: CONTRACT, itemNumbers: EPISODE_ITEMS });
  assert.equal(sc.kind, "editorial-authoring-scaffold", "the scaffold must not be shaped like a storyboard");
  assert.equal(sc.generatedFrom, CONTRACT.rel);
  assert.deepEqual(sc.globalSlots.map((s) => s.slot).sort(), Object.keys(CONTRACT.slots).sort(),
    "every contract slot, and only those, must appear in the scaffold");
  for (const [slot, spec] of Object.entries(CONTRACT.slots)) {
    const row = sc.globalSlots.find((s) => s.slot === slot);
    assert.equal(row.required, spec.required === true, `${slot}: required status must come from the contract`);
    assert.deepEqual(row.copy, spec.copy || [], `${slot}: copy keys must come from the contract`);
    assert.deepEqual(row.placement, spec.placement || [], `${slot}: placement keys must come from the contract`);
  }
  assert.deepEqual(sc.itemScenes.authorableFields.map((f) => f.key).sort(), [...CONTRACT.authorableItems.keys()].sort());
  for (const f of sc.itemScenes.authorableFields)
    assert.ok(["text", "number", "boolean", "stat"].includes(f.shape), `${f.key}: shape must be declared`);
});

test("no tool duplicates the slot catalog by hand", () => {
  // The failure this pins: a second enumeration of the slot names inside a tool, which drifts from
  // the contract the first time a slot changes and silently stops enforcing the new one.
  const slotNames = Object.keys(CONTRACT.slots).filter((s) => s !== "recapWindow");
  for (const rel of ["build/tools/lib/editorial_scenes.mjs", "build/tools/author_storyboard_draft.mjs", "build/tools/storyboard.mjs"]) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const code = src.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
    const found = slotNames.filter((s) => code.includes(`"${s}"`) || code.includes(`'${s}'`));
    assert.deepEqual(found, [], `${rel} names slot(s) ${found.join(", ")} literally — read them from the contract instead`);
  }
});

test("the scaffold publishes the real item numbers and refuses to group them", () => {
  const sc = buildEditorialScaffold({ contract: CONTRACT, itemNumbers: EPISODE_ITEMS });
  assert.deepEqual(sc.itemScenes.itemNumbers, [101, 10, 9, 8, 7], "item numbers come from the episode's beats, sorted");
  assert.equal(sc.chapters.supplied, false, "the scaffold must not supply chapter grouping");
  assert.equal(sc.chapters.decisionOwner, "creative authoring");
  assert.ok(!("memberItemNumbers" in sc.chapters), "the scaffold must not pre-create membership");
  assert.equal(JSON.stringify(sc).includes("\"kind\":\"chapter\""), false, "the scaffold must contain no chapter scenes at all");
  const empty = buildEditorialScaffold({ contract: CONTRACT, itemNumbers: [] });
  assert.deepEqual(empty.itemScenes.itemNumbers, [], "no items in, no items invented out");
});

test("the scaffold names what may NOT be authored", () => {
  const sc = buildEditorialScaffold({ contract: CONTRACT, itemNumbers: EPISODE_ITEMS });
  const forbidden = new Map(sc.forbiddenFields.map((f) => [f.key, f.category]));
  for (const key of ["org", "name", "announce", "img", "cue", "n"])
    assert.ok(forbidden.has(key), `${key} must be listed as unauthorable so the author is told, not just refused later`);
  assert.equal(forbidden.get("org"), "EXISTING_UPSTREAM",
    "ITEMS.org is a sourced fact -- scene_bindings builds the brand->parent graph from it, so authoring one would fabricate a claim");
  for (const key of forbidden.keys())
    assert.notEqual(CONTRACT.authorableItems.has(key), true, `${key} cannot be both authorable and forbidden`);
});

// A complete, deterministic stub of what a real creative authoring stage returns.
const authoredPayload = () => ({
  editorialScenes: [
    ...globalScenes(),
    { kind: "chapter", id: "ch0_intro", memberItemNumbers: [] },
    { kind: "chapter", id: "ch1_items_10_9", memberItemNumbers: [10, 9] },
    { kind: "chapter", id: "ch2_items_8_7", memberItemNumbers: [8, 7] },
    { kind: "chapter", id: "ch3_safe_pick", memberItemNumbers: [101] },
    ...EPISODE_ITEMS.map((n) => ({ kind: "item", itemNumber: n, copy: itemCopy() })),
  ],
});
const runCovered = (doc) => validateEditorialScenes({
  doc, stage: "final", policy: POLICY, contract: CONTRACT, durationSec: DURATION,
  continuity: 0.05, hasSubstance, expectedItemNumbers: EPISODE_ITEMS,
});
const mutateAuthored = (fn) => {
  cursor = 10;
  const doc = authoredPayload();
  const before = JSON.stringify(doc);
  fn(doc, doc.editorialScenes);
  assert.notEqual(JSON.stringify(doc), before, "mutation was a no-op — the test would prove nothing");
  return doc;
};
const expectCoveredFail = (doc, needle, what) => {
  const errs = runCovered(doc);
  assert.ok(errs.length, `${what}: expected a violation, got none`);
  assert.ok(errs.some((e) => e.includes(needle)), `${what}: no violation mentioned "${needle}".\n  got: ${errs.join("\n       ")}`);
};

test("a complete authored payload passes the strict lock validation", () => {
  cursor = 10;
  const errs = runCovered(authoredPayload());
  assert.deepEqual(errs, [], `a complete creative response must lock cleanly, got:\n  ${errs.join("\n  ")}`);
});

test("chapter grouping comes from the authored payload, and every item must land in one", () => {
  expectCoveredFail(mutateAuthored((d, s) => { const c = s.find((x) => x.id === "ch3_safe_pick"); c.memberItemNumbers = []; }),
    "item 101 belongs to no chapter", "an item grouped nowhere");
  // Grouping is the author's call: a completely different, equally valid partition must also pass.
  cursor = 10;
  const regrouped = authoredPayload();
  regrouped.editorialScenes = regrouped.editorialScenes.filter((s) => s.kind !== "chapter").concat([
    { kind: "chapter", id: "ch0_open", memberItemNumbers: [] },
    { kind: "chapter", id: "ch1_countdown", memberItemNumbers: [10, 9, 8] },
    { kind: "chapter", id: "ch2_finish", memberItemNumbers: [7, 101] },
  ]);
  assert.deepEqual(runCovered(regrouped), [], "a different but valid grouping must be equally acceptable");
});

test("a missing item scene fails closed", () => {
  expectCoveredFail(mutateAuthored((d) => { d.editorialScenes = d.editorialScenes.filter((s) => !(s.kind === "item" && s.itemNumber === 8)); }),
    "item 8 exists in this episode but has no item editorialScene", "dropped item scene");
  expectCoveredFail(mutateAuthored((d, s) => { s.push({ kind: "item", itemNumber: 42, copy: { sub: "a scene for an item that does not exist" } }); }),
    "does not correspond to any item", "invented item scene");
});

test("a missing required global slot fails closed in the authored payload too", () => {
  expectCoveredFail(mutateAuthored((d) => { d.editorialScenes = d.editorialScenes.filter((s) => s.slot !== "outro"); }),
    "required global slot", "dropped required slot");
});

test("a stat value must be traceable to the script or transcript", () => {
  const corpus = "Independent testing found 62% of loaves carried the additive, across 1200 samples.";
  cursor = 10;
  const ok = authoredPayload();
  assert.deepEqual(checkStatTraceability({ doc: ok, contract: CONTRACT, corpus }), [],
    "a value that appears in the evidence must pass");
  const statKey = [...CONTRACT.authorableItems].find(([, r]) => r.editorialShape === "stat")[0];
  const invented = mutateAuthored((d, s) => { s.find((x) => x.kind === "item" && x.itemNumber === 10).copy[statKey].value = "97"; });
  const errs = checkStatTraceability({ doc: invented, contract: CONTRACT, corpus });
  assert.ok(errs.some((e) => e.includes("not traceable")), `an invented number must fail traceability, got: ${errs.join(" | ")}`);
  // Fails closed: no corpus cannot mean "nothing to check".
  assert.ok(checkStatTraceability({ doc: ok, contract: CONTRACT, corpus: "" }).length,
    "an empty corpus must report every stat, never pass them all");
});

test("per-beat designed-scene copy ownership is untouched by this layer", () => {
  // beat.media.cardHeadline / cardClaim are authored in the storyboard beats
  // (llm_draft_storyboard.mjs:60-61, rendered at gen.mjs:1355-1365). They must never migrate here.
  const blob = JSON.stringify(CONTRACT.contract);
  for (const key of ["cardHeadline", "cardClaim"])
    assert.equal(blob.includes(`"${key}"`), false, `${key} must not become an editorialScenes field — it already has an owner in the beats`);
  cursor = 10;
  const doc = authoredPayload();
  doc.editorialScenes.find((s) => s.kind === "item").copy.cardHeadline = "smuggled beat copy";
  assert.ok(runCovered(doc).some((e) => e.includes("not in the legacy field-ownership contract at all")),
    "beat-level card copy must be refused if authored into the editorial layer");
});

// ---------------------------------------------------------------- runner
let failed = 0;
for (const [name, fn] of cases) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✘ ${name}\n      ${e.message}`); }
}
if (failed) { console.error(`\n✘ editorial-scenes contract: ${failed}/${cases.length} cases failed`); process.exit(1); }
console.log(`\n✓ editorial-scenes contract: ${cases.length}/${cases.length} cases passed`);
