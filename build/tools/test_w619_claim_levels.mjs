// W619 (user 2026-10-16 archive-first sourcing): every P03 requirement carries a claim level derived from its visual plan role, so cached
// plans are reused. literal shots never take a GENERIC stand-in at P05; a missing plan, an unknown role or a missing level is literal.
import assert from "node:assert/strict";
import fs from "node:fs";
import {CLAIM_LEVELS, CLAIM_LEVEL_BY_ROLE, VISUAL_ROLES, claimLevelForPlan, claimLevelOf} from "./lib/p03_visual_plan.mjs";
import {validate} from "./lib/schema_check.mjs";

assert.deepEqual(Object.keys(CLAIM_LEVEL_BY_ROLE).sort(), [...VISUAL_ROLES].sort(), "every planner role has exactly one claim level");
for (const level of Object.values(CLAIM_LEVEL_BY_ROLE)) assert.ok(CLAIM_LEVELS.includes(level));
assert.equal(claimLevelForPlan({visualRole: "establishing"}), "literal");
assert.equal(claimLevelForPlan({visualRole: "process"}), "representative");
assert.equal(claimLevelForPlan({visualRole: "data"}), "abstract");
assert.equal(claimLevelForPlan({visualRole: "map"}), "abstract");
assert.equal(claimLevelForPlan(null), "literal", "a requirement without a visual plan is literal");
assert.equal(claimLevelForPlan({visualRole: "unknown-role"}), "literal", "an unknown role is literal");
assert.equal(claimLevelOf({claimLevel: "representative"}), "representative");
assert.equal(claimLevelOf({}), "literal", "an unstated level is literal");
assert.equal(claimLevelOf({claimLevel: "bogus"}), "literal");

// The level is a declared field on the requirement, the opportunity and the artifact set; a bad value is rejected.
for (const name of ["VisualRequirementV1", "TreatmentOpportunityV2"]) {
  const schema = JSON.parse(fs.readFileSync(new URL(`../schemas/${name}.schema.json`, import.meta.url), "utf8"));
  assert.deepEqual(schema.properties.claimLevel, {enum: [...CLAIM_LEVELS]}, `${name} declares claimLevel`);
  assert.deepEqual(validate("representative", schema.properties.claimLevel), []);
  assert.notDeepEqual(validate("vague", schema.properties.claimLevel), []);
}
const p03 = fs.readFileSync(new URL("./p03_requirements.mjs", import.meta.url), "utf8");
assert.match(p03, /claimLevel:claimLevelForPlan\(row\.visualPlan\)/, "P03 sets the level on every requirement");
assert.match(p03, /requirement\.claimLevel \? \{claimLevel: requirement\.claimLevel\}/, "opportunities carry the level to P05");
const judge = fs.readFileSync(new URL("./lib/p05_claude_judge.mjs", import.meta.url), "utf8");
assert.match(judge, /claimLevel:claimLevelOf\(requirement\)/, "P05 corroboration reads the requirement's level");
console.log("test_w619_claim_levels: PASS");
