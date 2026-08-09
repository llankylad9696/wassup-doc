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
import { loadEditorialContract, validateEditorialScenes, ContractError } from "./lib/editorial_scenes.mjs";

const ROOT = process.cwd();
const POLICY = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "storyboard_intelligence.json"), "utf8")).editorialScenes;
assert.ok(POLICY, "storyboard_intelligence.json must declare an editorialScenes policy block");
const CONTRACT = loadEditorialContract(ROOT, POLICY.contractFile);
const DURATION = 900;

// The same presence-is-not-correctness floor storyboard.mjs injects. Kept identical on purpose:
// if the two ever diverge, this test is no longer testing the gate that actually runs.
const GENERIC_FILLER = new Set(["ok", "okay", "good", "fine", "x", "-", "n/a", "na", "yes", "no",
  "looks good", "correct", "valid", "done", "fits", "works", "test", "placeholder", "tbd", "todo"]);
const hasSubstance = (s, minLen = 15) => {
  if (typeof s !== "string") return false;
  const t = s.trim();
  return t.length >= minLen && !GENERIC_FILLER.has(t.toLowerCase());
};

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
      { kind: "item", itemNumber: 9, copy: { sub: "one authored subtitle line" } },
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
  for (const key of ["announce", "img", "hold", "needsPlate", "name", "org", "cue", "n"]) {
    assert.ok(CONTRACT.itemRows[key], `contract should classify ITEMS.${key}`);
    assert.notEqual(CONTRACT.itemRows[key].inEditorialScenes, true, `ITEMS.${key} must not be authorable`);
    const doc = mutate((d, s) => { findScene(s, (x) => x.kind === "item" && x.itemNumber === 9).copy[key] = "42"; });
    expectFail(doc, `"${key}" is not an authorable item-card field`, `authoring ${key}`);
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
  const doc = mutate((d, s) => { s.push({ kind: "item", itemNumber: 9, copy: { sub: "a second scene for the same item" } }); });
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

// ---------------------------------------------------------------- runner
let failed = 0;
for (const [name, fn] of cases) {
  try { fn(); console.log(`  ✓ ${name}`); }
  catch (e) { failed++; console.error(`  ✘ ${name}\n      ${e.message}`); }
}
if (failed) { console.error(`\n✘ editorial-scenes contract: ${failed}/${cases.length} cases failed`); process.exit(1); }
console.log(`\n✓ editorial-scenes contract: ${cases.length}/${cases.length} cases passed`);
