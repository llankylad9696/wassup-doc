import assert from "node:assert/strict";
import fs from "node:fs";
import {protectedContextAssessmentSchema,validateProtectedContextAssessment,PROTECTED_CONTEXT_ASSESSMENT_FIELDS} from "./lib/provider_protected_context.mjs";

// EP001 2026-10-14: the P05 relevance response schema omitted schemaVersion while the validator required it, so no
// structured-context answer could ever validate and P05 completed zero pairs. The schema the model fills and the validator
// must accept the same answer.
const candidateHash = "a".repeat(64), requirementHash = "b".repeat(64);
const protectedContext = {mode: "structured", exactQuery: null, entities: ["Hoover Dam"], places: ["Black Canyon", "Nevada"], eras: ["1930s"], exclusions: ["modern traffic"]};
const schema = protectedContextAssessmentSchema({candidateHash, requirementHash, protectedContext});
assert.deepEqual([...schema.required].sort(), [...PROTECTED_CONTEXT_ASSESSMENT_FIELDS].sort(), "the schema requires exactly the validator's fields");
assert.equal(schema.additionalProperties, false);
assert.deepEqual(Object.keys(schema.properties).sort(), [...PROTECTED_CONTEXT_ASSESSMENT_FIELDS].sort(), "the schema offers exactly the validator's fields");

// Fill the schema the way a compliant model must: consts as given, one row per supplied term in order.
const answer = {};
for (const [key, spec] of Object.entries(schema.properties)) {
  if (Object.hasOwn(spec, "const")) answer[key] = spec.const;
  else if (spec.type === "array") answer[key] = protectedContext[key].map(term => ({term, verdict: "SATISFIED", evidence: `frame shows ${term}`}));
}
const checked = validateProtectedContextAssessment({assessment: answer, candidateHash, requirementHash, protectedContext});
assert.equal(checked.ok, true, `a schema-conforming answer validates: ${checked.errors.join("; ")}`);

// The P05 relevance service builds its schema from this function (no second copy of the field list).
const services = fs.readFileSync(new URL("./lib/p_production_media_services.mjs", import.meta.url), "utf8");
assert.match(services, /protectedContextAssessment:protectedContextAssessmentSchema\(/, "P05 relevance uses the shared assessment schema");
assert.doesNotMatch(services, /required:\["candidateHash","requirementHash","protectedContextHash"/, "no hand-written assessment field list remains");
console.log("protected-context assessment contract: ok");
