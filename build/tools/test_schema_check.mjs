#!/usr/bin/env node
// SCHEMA VALIDATOR TEST (2026-08-07, Phase 2.4).
//
// WHAT THIS PINS. Before this, build/schemas/ was six files that nothing read: no ajv, no validator,
// and the only tool naming the directory was sync_suite.mjs, which copies paths to sibling projects.
// render_plan.schema.json additionally had no top-level `required`, so it declared that `{}` was a
// valid render plan -- and audit_all.mjs separately re-stated the same field requirements in
// JavaScript, giving one contract two copies with only the unenforced one written down.
//
// The validator is deliberately PARTIAL. That is safe only because it refuses what it does not
// implement; the check below for unknown keywords is the single most important assertion in this
// file. A partial validator that silently ignores `oneOf` would let a schema author believe a
// constraint is enforced when nothing checks it -- strictly worse than having no validator, because
// it produces false confidence rather than none.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SUPPORTED_KEYWORDS, assertValid, validate } from "./lib/schema_check.mjs";

const ROOT = process.cwd();
let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures += 1; console.error(`  FAIL ${name}\n       ${error.message}`); }
};
const readSchema = (name) => JSON.parse(fs.readFileSync(path.join(ROOT, "build", "schemas", name), "utf8"));

console.log("SCHEMA VALIDATOR");

check("an unimplemented keyword is REFUSED, not ignored", () => {
  const errors = validate({ a: 1 }, { type: "object", not: { type: "null" } });
  assert.ok(errors.length, "a schema using not must not validate as if not were absent");
  assert.match(errors[0], /not/, "the error must name the offending keyword");
});

check("oneOf, maximum lengths, maximum items, and exclusiveMinimum are enforced", () => {
  assert.deepEqual(validate({a: 1}, {oneOf: [{type: "object"}, {required: ["a"]}]}).length, 1);
  assert.deepEqual(validate({a: 1}, {oneOf: [{type: "object"}, {type: "string"}]}), []);
  assert.ok(validate("four", {type: "string", maxLength: 3}).length);
  assert.ok(validate([1, 2], {type: "array", maxItems: 1}).length);
  assert.ok(validate(2, {type: "number", exclusiveMinimum: 2}).length);
  assert.deepEqual(validate(3, {type: "number", exclusiveMinimum: 2}), []);
});

check("$id is accepted as schema metadata", () => {
  assert.deepEqual(validate({}, { $id: "https://example.org/schemas/fixture.json", type: "object" }), []);
});

check("the refusal happens even when the document would otherwise pass", () => {
  // The dangerous case: everything implemented is satisfied, so ignoring the unknown keyword would
  // produce a confident, wrong PASS.
  const errors = validate({ name: "ok" }, { type: "object", properties: { name: { type: "string" } }, not: { type: "null" } });
  assert.ok(errors.length, "an unsound schema cannot yield a trustworthy verdict, however clean the data");
});

check("annotation keywords do not trip the unknown-keyword check", () => {
  assert.deepEqual(validate("x", { $schema: "…", title: "t", description: "d", type: "string" }), []);
});

check("types are checked, including the array/null cases typeof gets wrong", () => {
  assert.deepEqual(validate([], { type: "array" }), []);
  assert.deepEqual(validate(null, { type: "null" }), []);
  assert.ok(validate([], { type: "object" }).length, "an array is not an object here");
  assert.ok(validate(null, { type: "object" }).length, "null is not an object here");
  assert.ok(validate(3.5, { type: "integer" }).length);
  assert.ok(validate(Number.NaN, { type: "number" }).length, "NaN must not satisfy number");
});

check("required catches a missing property and names it", () => {
  const errors = validate({ a: 1 }, { type: "object", required: ["a", "b"] });
  assert.equal(errors.length, 1);
  assert.match(errors[0], /"b"/);
});

check("present-but-undefined counts as absent", () => {
  assert.ok(validate({ a: undefined }, { type: "object", required: ["a"] }).length,
    "a key whose value is undefined is a field nothing can read");
});

check("nested errors carry a path to the offending element", () => {
  const schema = { type: "object", properties: { items: { type: "array", items: { type: "object", required: ["id"] } } } };
  const errors = validate({ items: [{ id: "a" }, { name: "b" }] }, schema);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /\/items\/1/, `the path must locate the bad element, got: ${errors[0]}`);
});

check("bounds, length, pattern, minItems and enum all assert", () => {
  assert.ok(validate(2, { minimum: 3 }).length);
  assert.ok(validate(9, { maximum: 3 }).length);
  assert.ok(validate("", { type: "string", minLength: 1 }).length);
  assert.ok(validate("nope", { type: "string", pattern: "^EP" }).length);
  assert.ok(validate([], { type: "array", minItems: 1 }).length);
  assert.ok(validate("c", { enum: ["a", "b"] }).length);
  assert.deepEqual(validate("b", { enum: ["a", "b"] }), []);
});

check("const, date-time, minProperties and uniqueItems assertions are enforced", () => {
  assert.ok(validate("wrong", { const: "fixed" }).length);
  assert.deepEqual(validate("2026-09-25T03:03:34.337Z", { type: "string", format: "date-time" }), []);
  assert.ok(validate("yesterday", { type: "string", format: "date-time" }).length);
  assert.ok(validate({}, { type: "object", minProperties: 1 }).length);
  assert.ok(validate(["same", "same"], { type: "array", uniqueItems: true }).length);
});

check("local references resolve and retain the referenced assertions", () => {
  const schema = { $defs: { identifier: { type: "string", minLength: 2 } }, properties: { id: { $ref: "#/$defs/identifier" } } };
  assert.deepEqual(validate({ id: "ok" }, schema), []);
  assert.ok(validate({ id: "x" }, schema).length);
  assert.ok(validate({ id: "ok" }, { properties: { id: { $ref: "https://example.org/schema" } } }).length);
});

check("additionalProperties:false rejects undeclared keys", () => {
  const schema = { type: "object", properties: { a: { type: "string" } }, additionalProperties: false };
  assert.ok(validate({ a: "x", b: "y" }, schema).length);
  assert.deepEqual(validate({ a: "x" }, schema), []);
});

check("assertValid throws with every error listed", () => {
  assert.throws(
    () => assertValid({}, { type: "object", required: ["a", "b"] }, "thing"),
    (error) => /thing/.test(error.message) && /"a"/.test(error.message) && /"b"/.test(error.message),
  );
});

console.log("\nRENDER PLAN SCHEMA");

const RENDER_PLAN = readSchema("render_plan.schema.json");
const validPlan = {
  episode: "FIXTURE-EPISODE",
  generatedAt: "2026-08-07T00:00:00.000Z",
  elements: [{ element_id: "e1", timeline_start: 0, timeline_end: 4, rect: { x: 0, y: 0, w: 100, h: 100 }, track: 0 }],
};

check("the schema itself uses only implemented keywords", () => {
  // Every schema in build/schemas/ must be checkable, or its guarantees are imaginary.
  const seen = new Set();
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    for (const [key, value] of Object.entries(node)) {
      seen.add(key);
      // Under `properties`, the keys are field NAMES, not keywords -- recurse into the values only.
      if (key === "properties") { for (const sub of Object.values(value || {})) walk(sub); continue; }
      walk(value);
    }
  };
  for (const [key, value] of Object.entries(RENDER_PLAN)) {
    seen.add(key);
    if (key === "properties") { for (const sub of Object.values(value || {})) walk(sub); continue; }
    walk(value);
  }
  const fieldNames = new Set(["episode", "generatedAt", "elements", "element_id", "beat_id", "source_file",
    "source_in", "source_out", "timeline_start", "timeline_end", "rect", "role", "motion_treatment", "track",
    "x", "y", "w", "h"]);
  const unknown = [...seen].filter((k) => !SUPPORTED_KEYWORDS.has(k) && !fieldNames.has(k));
  assert.deepEqual(unknown, [], `render_plan.schema.json uses keywords the validator cannot check: ${unknown.join(", ")}`);
});

check("a well-formed render plan validates", () => {
  assert.deepEqual(validate(validPlan, RENDER_PLAN), []);
});

check("THE REGRESSION: an empty object is no longer a valid render plan", () => {
  const errors = validate({}, RENDER_PLAN);
  assert.ok(errors.length >= 3, `{} must fail on episode, generatedAt and elements, got: ${JSON.stringify(errors)}`);
});

check("an empty elements array is rejected", () => {
  // audit_all.mjs:490 -- "an empty plan cannot attest to a renderable episode".
  assert.ok(validate({ ...validPlan, elements: [] }, RENDER_PLAN).length);
});

check("an element missing its timing is rejected", () => {
  const errors = validate({ ...validPlan, elements: [{ element_id: "e1" }] }, RENDER_PLAN);
  assert.ok(errors.some((e) => /timeline_start/.test(e)));
  assert.ok(errors.some((e) => /timeline_end/.test(e)));
});

check("a partial rect is rejected rather than skipped", () => {
  // The old imperative check treated a partial rect as fatal for a reason: audit_all cannot verify
  // canvas bleed without all four dimensions, and skipping the check would fail open.
  const errors = validate({ ...validPlan, elements: [{ element_id: "e1", timeline_start: 0, timeline_end: 1, rect: { x: 0, y: 0 } }] }, RENDER_PLAN);
  assert.ok(errors.some((e) => /"w"/.test(e)), `a rect missing w/h must fail, got: ${JSON.stringify(errors)}`);
});

check("a blank episode string is rejected", () => {
  assert.ok(validate({ ...validPlan, episode: "" }, RENDER_PLAN).length,
    "an empty episode would pass a bare type:string check and match nothing downstream");
});

check("every schema keyword in build/schemas/ is checkable", () => {
  // Inspect schema positions rather than probing a document that may never reach optional fields.
  // Definitions and nested additionalProperties schemas are still executable contracts.
  const dir = path.join(ROOT, "build", "schemas");
  const unusable = new Set();
  const inspect = (node) => {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (!SUPPORTED_KEYWORDS.has(key)) unusable.add(key);
      if (key === "properties" || key === "$defs") for (const sub of Object.values(value || {})) inspect(sub);
      if (key === "items" || key === "additionalProperties") inspect(value);
    }
  };
  for (const file of fs.readdirSync(dir)) {
    const schema = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
    inspect(schema);
  }
  assert.deepEqual([...unusable], [], `these schemas declare constraints nothing can check: ${[...unusable].join(", ")}`);
});

// 2026-10-14 EP001 P04: a non-matching oneOf branch over a large array overflowed the stack when child errors were spread.
check("a non-matching oneOf branch over a 300k-item array reports one error instead of overflowing", () => {
  const schema = {oneOf: [{type: "object", properties: {rows: {type: "array", items: {type: "string"}}}}, {type: "null"}]};
  const errors = validate({rows: Array.from({length: 300000}, (_, index) => index)}, schema);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /exactly one oneOf branch; matched 0/);
});

// A sibling-file JSON pointer ref (StoryboardAllocationV1 opusDecisionReceipt -> BeatAllocationV1 $defs/receipt) resolves inside the sibling.
{
  const refSchema = {type: "object", properties: {receipt: {$ref: "BeatAllocationV1.schema.json#/$defs/receipt"}}};
  assert.ok(!validate({receipt: {}}, refSchema).some(error => /unresolved/.test(error)), "sibling-pointer-ref: Sibling.schema.json#/pointer resolves");
  assert.ok(validate({receipt: "x"}, refSchema).length > 0, "the resolved sibling definition is enforced");
}
if (failures) {
  console.error(`\nSCHEMA VALIDATOR TEST FAIL: ${failures} check(s) failed.`);
  process.exit(1);
}
console.log(`\nSCHEMA VALIDATOR TEST PASS: unimplemented keywords are refused rather than ignored, and the render plan contract is enforced from the schema file instead of a second copy in JavaScript.`);
