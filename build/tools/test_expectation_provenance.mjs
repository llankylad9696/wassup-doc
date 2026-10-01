#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {parseProviderScope} from "./lib/provider_preflight_scope.mjs";
import {resolveVisualMixTargets} from "./lib/media_role_policy.mjs";
import {loadSourcingMixBands} from "./lib/visual_fill_priority.mjs";
import {resolveDomainStrategy} from "./lib/domain_strategy.mjs";

// Registered enforcement symbol: duplicated config expectations and broad lock hashes fail static checks.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const json = relative => JSON.parse(read(relative));
const map = json("production/EXECUTION_MAP.json");
const pkg = json("package.json");
const mediaPolicy = json("build/config/media_review_policy.json");
const profile = json("build/intelligence/channel_profile.json");

const targets = resolveVisualMixTargets(mediaPolicy, profile);
for (const [key, source] of Object.entries(targets.provenance)) {
  assert.equal(source.source, "build/config/media_review_policy.json", `${key} must name its configuration source`);
  const resolvedFromPath = source.path.split(".").reduce((value, part) => value?.[part], mediaPolicy);
  assert.equal(targets[key], Number(resolvedFromPath), `${key} must equal the value at its resolved provenance path`);
}
const domain = resolveDomainStrategy(root);
const bands = loadSourcingMixBands(root);
assert.equal(bands.strategyId, domain.id);
assert.deepEqual(bands.bands, domain.sourcing.recommendedMixBandsPct ?? null, "S18 band checks must use the selected strategy resolver");
assert.equal(bands.provenance.source, "domain-strategy-resolver");

const s08 = map.stages.find(stage => stage.id === "S08");
const s08Workflow = s08?.persistentSupervisor?.workflow || s08?.outerSupervisor?.workflow || [];
const s08Step = s08Workflow.find(step => step.packageScript === "media:preflight:s08");
assert.ok(s08Step, "S08 parser contract must come from the executable map workflow");
assert.ok(Array.isArray(s08Step.args), "S08 workflow argv must remain structured in EXECUTION_MAP");
const s08Script = pkg.scripts[s08Step.packageScript];
const scriptArgs = s08Script.match(/preflight_media_sources\.mjs\s+(.+)$/)?.[1]?.trim().split(/\s+/) || [];
assert.ok(scriptArgs.length, "S08 executable args must be read from package.json");
const episodeToken = `EP${String((process.pid % 999) + 1).padStart(3, "0")}`;
const argv = [...scriptArgs, ...s08Step.args.map(value => String(value).replaceAll("EP###", episodeToken)), episodeToken];
assert.doesNotThrow(() => parseProviderScope(argv), "the real S08 package and supervisor argv must be accepted together");

const mediaResolverSource = read("build/tools/lib/media_role_policy.mjs");
const visualValidatorSource = read("build/tools/lib/visual_fill_priority.mjs");
const noDuplicatedVisualExpectations = /(?:minimumRealVisualShare|minimumMovingFootageShare|maximumDesignedShare|maximumGeneratedShare|maxEvidenceCardShare)\s*:\s*0\./;
assert.doesNotMatch(mediaResolverSource, noDuplicatedVisualExpectations, "visual mix resolver must not own literal fallback thresholds");
assert.match(visualValidatorSource, /resolveVisualMixTargets\(policy, profile\)/, "S18 validator must consume the shared media policy resolver");
assert.doesNotMatch(visualValidatorSource, /targets\.(?:minimumRealVisualShare|minimumMovingFootageShare|maximumDesignedShare|maximumGeneratedShare)\s*\?\?\s*0\./,
  "S18 validator must not reconstruct media policy thresholds locally");
assert.match(visualValidatorSource, /resolveDomainStrategy\(root, options\)/, "S18 domain bands must consume the selected strategy resolver");
assert.match(visualValidatorSource, /requires the resolved domain sourcing contract with provenance/, "S18 must reject raw/unproven sourcing-band expectations");
assert.doesNotMatch(visualValidatorSource, /catch\s*\{\s*return\s*\{strategyId:null,bands:null\}/,
  "missing or malformed domain policy must fail closed instead of disabling its check");

const consumers = [
  "build/tools/llm_review_media.mjs",
  "build/tools/resolve_review_gaps.mjs",
  "build/tools/verify_media_review.mjs",
  "build/tools/author_media_shortlist.mjs",
  "build/tools/lib/treatment_ladder_identity.mjs",
  "build/tools/lib/treatment_planner.mjs",
  "build/tools/author_storyboard_draft.mjs",
  "build/tools/shadow_s15.mjs",
];
const expectationFields = "minimumRealVisualShare|minimumMovingFootageShare|maximumDesignedShare|maximumGeneratedShare|maxEvidenceCardShare|movingFootageTarget|maxConsecutiveHeavy";
const thresholdLiteral = new RegExp(`\\b(?:${expectationFields})\\s*(?::|=)\\s*-?\\d+(?:\\.\\d+)?`, "g");
const expectationSources = [...consumers, "build/tools/test_media_role_policy.mjs", "build/tools/test_visual_fill_priority.mjs", "build/tools/test_treatment_ladder_identity.mjs"];
const localLiteralAllowlist = new Map([
  ["build/tools/test_treatment_ladder_identity.mjs", {literal:"movingFootageTarget: 0", reason:"fixture injects a deliberate zero target to verify the no-shortfall branch independently of production policy"}],
]);
for (const file of expectationSources) {
  const source = read(file);
  assert.doesNotMatch(source, /(?:minimumRealVisualShare|minimumMovingFootageShare|maximumDesignedShare|maximumGeneratedShare|maxEvidenceCardShare|movingFootageTarget|maxConsecutiveHeavy)\s*\?\?\s*-?\d+(?:\.\d+)?/,
    `${file} cannot restore a local fallback for a resolver-owned visual policy value`);
  const matches = [...source.matchAll(thresholdLiteral)].map(match => match[0]);
  const allowed = localLiteralAllowlist.get(file);
  if (allowed) assert.ok(allowed.reason, `${file} local constant allow-list entry must explain its fixture purpose`);
  const unexpected = matches.filter(match => !(allowed && match === allowed.literal));
  assert.deepEqual(unexpected, [], `${file} duplicates a media expectation owned by a resolver: ${unexpected.join(", ")}`);
}
assert.match(read("build/tools/lib/visual_fill_priority.mjs"), /Number\(fillPolicy\.maxEvidenceCardShare\)\s*<=\s*0\.05/,
  "local policy validation must retain the five-percent evidence-card ceiling; this is a non-loosening schema guard, not an expected output value");

const adaptive = read("build/tools/lib/adaptive_contract.mjs");
const creative = read("build/tools/lib/creative_director.mjs");
assert.match(adaptive, /creativeAdaptiveProjection[\s\S]*?delete projected\.policyHashes\?\.\["build\/config\/domain_strategies\.json"\]/,
  "creative identity projection must exclude the multipurpose full domain-strategy file hash");
assert.match(adaptive, /relative === "build\/config\/domain_strategies\.json"\) continue/,
  "legacy/current creative lock verification cannot use the broad domain file hash as its identity");
assert.match(creative, /creativeIdentitySha256\(contract\)[\s\S]*?creativeIdentityProjection\(contract\)/,
  "creative locks must hash the narrow identity projection");
const creativeIdentityBody = creative.split("export function creativeIdentityProjection(contract)")[1]?.split("export function creativeIdentitySha256(contract)")[0] || "";
assert.doesNotMatch(creativeIdentityBody, /recommendedMixBandsPct|sourcing\.sourceLadder|domain_strategies\.json/,
  "creative locks must not bind sourcing-only fields from the shared domain strategy file");
const registryRule = json("build/config/rule_registry.json").rules.find(rule => rule.id === "checks-use-resolved-blueprint-expectations");
assert.match(registryRule?.statement || "", /HARD RULE: checks derive expectations from the blueprint's resolver; no duplicated expectations\./,
  "the resolver expectation doctrine must be registered as a HARD RULE");

const fixture = read("engine/tests/test_pipeline_e2e_fixture.mjs");
for (const stage of map.stages.filter(row => Number(row.id.slice(1)) >= 8)) {
  assert.ok(fixture.includes(`"${stage.id}"`), `${stage.id} must be exercised by the real producer-consumer fixture chain`);
}

console.log("test_expectation_provenance: resolved visual/media/domain policy, package argv, lock scope, and S08-S30 fixture coverage passed");
