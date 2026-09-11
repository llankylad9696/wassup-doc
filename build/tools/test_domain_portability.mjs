#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { visualSubjectForSlot } from "./lib/entity_manifest.mjs";

const root = process.cwd();
const read = file => fs.readFileSync(path.join(root, file), "utf8");
const readJson = file => JSON.parse(read(file));

const current = resolveDomainStrategy(root);
assert.equal(current.id, "grocery-label-investigation", "current Grocery Verdict profile must stay explicitly pinned to its compatibility strategy so active-episode semantics do not drift");
assert.equal(current.mediaPlanMode, "grocery-v1");
assert.equal(current.researchMode, "grocery-regulatory-v1");

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-domain-portability-"));
fs.mkdirSync(path.join(temp, "build", "config"), {recursive:true});
fs.mkdirSync(path.join(temp, "build", "intelligence"), {recursive:true});
const strategyConfigFile = path.join(temp, "build", "config", "domain_strategies.json");
fs.copyFileSync(path.join(root, "build", "config", "domain_strategies.json"), strategyConfigFile);
const profileFile = path.join(temp, "build", "intelligence", "channel_profile.json");
fs.writeFileSync(profileFile, JSON.stringify({
  primary_niche:"space history documentary",
  niche_id:"space-history",
  format_id:"documentary",
  audience:{language:"en-US",region:"United States"},
  editorial:{evidence_burden:"high"}
}), "utf8");
const priorQualificationEnv = {
  campaign: process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID,
  id: process.env.BUILD1_QUALIFICATION_EPISODE_ID,
  canonical: process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE,
};
process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = "build1-multi-context-s0-s30-v1";
process.env.BUILD1_QUALIFICATION_EPISODE_ID = "B1Q-NEWS-001";
process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = ["EP", "901"].join("");
const generic = resolveDomainStrategy(temp);
if (priorQualificationEnv.campaign === undefined) delete process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID; else process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID = priorQualificationEnv.campaign;
if (priorQualificationEnv.id === undefined) delete process.env.BUILD1_QUALIFICATION_EPISODE_ID; else process.env.BUILD1_QUALIFICATION_EPISODE_ID = priorQualificationEnv.id;
if (priorQualificationEnv.canonical === undefined) delete process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE; else process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE = priorQualificationEnv.canonical;
assert.equal(generic.id, "generic", "an unregistered niche without an explicit strategy must use the channel-neutral default, never grocery logic");
assert.equal(generic.mediaPlanMode, "generic-v1");
assert.equal(generic.researchMode, "generic-web-v1");
assert.equal(generic.profile.format, "documentary", "domain strategy projection must preserve format_id for downstream dynamic planning");
fs.writeFileSync(profileFile, JSON.stringify({domain_strategy:"does-not-exist",niche_id:"space-history"}), "utf8");
assert.throws(() => resolveDomainStrategy(temp), /explicit strategy .* is not registered/i, "an explicit unknown strategy must fail closed instead of silently changing production semantics");

// Registry configuration is itself part of the portable control plane. A typo in an alias target
// must fail when the registry is loaded, not months later when the first channel happens to use it.
const originalStrategies = JSON.parse(fs.readFileSync(strategyConfigFile, "utf8"));
const brokenStrategies = JSON.parse(JSON.stringify(originalStrategies));
brokenStrategies.aliases["broken-alias"] = "missing-strategy";
fs.writeFileSync(strategyConfigFile, JSON.stringify(brokenStrategies), "utf8");
fs.writeFileSync(profileFile, JSON.stringify({niche_id:"space-history",format_id:"documentary"}), "utf8");
assert.throws(() => resolveDomainStrategy(temp), /alias .* targets unregistered strategy/i, "invalid domain aliases must fail before dispatch");
fs.writeFileSync(strategyConfigFile, JSON.stringify(originalStrategies), "utf8");
fs.rmSync(temp, {recursive:true,force:true});

const genericPlannerEntry = read("build/tools/author_media_plan_generic.mjs");
assert.match(genericPlannerEntry, /author_media_plan_generic_impl\.mjs/);
assert.ok(genericPlannerEntry.length < 1200, "generic planner entrypoint should remain a thin stable wrapper");
const genericPlanner = read("build/tools/author_media_plan_generic_impl.mjs");
assert.doesNotMatch(genericPlanner, /\b(?:bread|grocery|food[- ]safety|ingredient label|packaged bread|grocery-verdict-consumer-expose)\b/i, "generic media planning must remain free of Grocery Verdict domain vocabulary or profile IDs");
assert.match(genericPlanner, /loadEntities/);
assert.match(genericPlanner, /resolveTranscript/);
assert.match(genericPlanner, /actionRequirementFor/);
assert.match(genericPlanner, /resolveCreativeContract/);
assert.match(genericPlanner, /creativeContractSha256/);
assert.match(genericPlanner, /cutsPerMinute/);
assert.doesNotMatch(genericPlanner, /index\s*%\s*[23]|globalIndex\s*%/i, "generic media/provider selection must not be a modulo rotation disconnected from beat intent");
assert.doesNotMatch(genericPlanner, /documentary_profile\.json/, "generic planner must not inherit the current channel's legacy documentary profile");
const multiAnchorTopic = {subject:"primary subject", visualAnchors:["primary subject","secondary subject","tertiary subject"]};
assert.equal(visualSubjectForSlot(multiAnchorTopic, 0), "primary subject", "the first split shot must retain the authored primary anchor");
assert.equal(visualSubjectForSlot(multiAnchorTopic, 1), "secondary subject", "the second split shot must use the authored secondary anchor instead of silently repeating the first");
assert.equal(visualSubjectForSlot(multiAnchorTopic, 2), "tertiary subject", "a third authored anchor must remain reachable");
assert.equal(visualSubjectForSlot(multiAnchorTopic, 7), "tertiary subject", "shots beyond the authored anchor count may hold the final authored subject but must not invent a new one");
assert.match(genericPlanner, /visualSubjectForSlot/, "generic media planning must consume the authored multi-anchor projection for split shots");

const mediaDispatch = read("build/tools/author_grocery_media_plan.mjs");
assert.match(mediaDispatch, /resolveDomainStrategy/);
assert.match(mediaDispatch, /episodeFrom\(ROOT,\s*process\.argv/);
assert.match(mediaDispatch, /author_grocery_media_plan_impl\.mjs/);
assert.match(mediaDispatch, /author_media_plan_generic\.mjs/);
assert.ok(mediaDispatch.length < 2400, "historical media-plan entrypoint must be a thin compatibility dispatcher, not universal grocery logic");
assert.ok(fs.existsSync(path.join(root, "build/tools/author_grocery_media_plan_impl.mjs")), "current grocery implementation must remain available behind the explicit strategy boundary");

const researchDispatch = read("build/tools/research_grocery_evidence.mjs");
assert.match(researchDispatch, /resolveDomainStrategy/);
assert.match(researchDispatch, /research_grocery_evidence_impl\.mjs/);
assert.match(researchDispatch, /research_evidence_generic\.mjs/);
assert.ok(researchDispatch.length < 2200, "historical research entrypoint must be a thin compatibility dispatcher");
assert.ok(fs.existsSync(path.join(root, "build/tools/research_grocery_evidence_impl.mjs")));
const genericResearch = read("build/tools/research_evidence_generic.mjs");
assert.match(genericResearch, /evidenceAuthority:\s*"none"/);
assert.match(genericResearch, /requiresLiveWebResearch:\s*true/);
assert.doesNotMatch(genericResearch, /DATA_GOV_API_KEY|FoodData Central|openFDA|grocery_evidence_sources_impl/i, "generic research must not silently inherit grocery-only APIs or their implementation registry");

// Shared provider-query hygiene must be domain-neutral. Historically the universal sourcing helper
// stripped words such as food, kitchen and product because they were treated as Grocery Verdict
// filler. Those are legitimate subject terms for other channels (and sometimes for Grocery itself),
// so the configured shared vocabulary may remove production/filler words only. Specialized query
// shaping belongs behind an explicit domain strategy instead of in the suite-wide tokenizer.
const sourcingPolicy = readJson("build/config/documentary_sourcing_policy.json");
for (const subjectWord of ["food", "foods", "kitchen", "product", "products", "evidence", "official", "filing", "reading", "inspection", "finance", "crime", "health", "science", "travel", "sports"]) {
  assert.ok(!(sourcingPolicy.queryStopwords || []).includes(subjectWord), `shared queryStopwords must not erase domain subject word ${subjectWord}`);
  assert.ok(!(sourcingPolicy.queryFiller || []).includes(subjectWord), `shared queryFiller must not erase domain subject word ${subjectWord}`);
}
assert.ok((sourcingPolicy.queryStopwords || []).includes("footage"), "shared stopwords may remove media-production words rather than subject vocabulary");
assert.ok((sourcingPolicy.queryFiller || []).includes("narration"), "shared filler may remove pipeline prose rather than subject vocabulary");

// The active S06 execution map still names grocery_evidence_sources.json for durable-lineage
// compatibility. That filename must therefore be a semantically inert descriptor, not the provider
// registry itself. A generic author may see the descriptor, but it can never see or follow the
// specialized endpoints; only the explicit grocery strategy implementation may do that.
const sourceDescriptor = readJson("build/config/grocery_evidence_sources.json");
assert.equal(sourceDescriptor.kind, "domain-strategy-source-config");
assert.equal(sourceDescriptor.domainStrategy, "grocery-label-investigation");
assert.equal(sourceDescriptor.usableByGenericStrategy, false);
assert.equal(sourceDescriptor.implementationConfig, "build/config/grocery_evidence_sources_impl.json");
assert.ok(!Object.hasOwn(sourceDescriptor, "sources"), "compatibility source descriptor must not expose specialized provider endpoints to the universal S06 author");
const specializedSources = readJson(sourceDescriptor.implementationConfig);
assert.equal(specializedSources.domainStrategy, "grocery-label-investigation");
assert.ok(specializedSources.sources?.usdaFoodDataCentral && specializedSources.sources?.openFdaFoodEnforcement, "specialized strategy must retain its proven regulator/product source configuration");
const specializedResearch = read("build/tools/research_grocery_evidence_impl.mjs");
assert.match(specializedResearch, /grocery_evidence_sources\.json/);
assert.match(specializedResearch, /implementationConfig/);
assert.match(specializedResearch, /resolveDomainStrategy/);
assert.match(specializedResearch, /row\.brand\s*\|\|\s*row\.entity/);
assert.match(specializedResearch, /row\.product\s*\|\|\s*row\.subject/);

const neutralQueryExample = read("research/grocery_queries.example.json");
assert.doesNotMatch(neutralQueryExample, /\b(?:bread|grocery|food[- ]safety|ingredient|nutrition|recall|supermarket)\b/i, "compatibility query example must not teach a future domain author Grocery Verdict semantics");
const neutralQueryDoc = JSON.parse(neutralQueryExample);
assert.match(neutralQueryDoc.episode, /^EP\d{3}$/);
assert.ok(neutralQueryDoc.items?.[0]?.entity && neutralQueryDoc.items?.[0]?.subject && neutralQueryDoc.items?.[0]?.query, "compatibility query example must expose a channel-neutral entity/subject/query envelope");

const prepareAlias = read("build/tools/prepare_grocery_episode.mjs");
assert.match(prepareAlias, /prepare_episode\.mjs/);
assert.ok(prepareAlias.length < 1000, "historical intake filename must be a compatibility alias only");
assert.ok(fs.existsSync(path.join(root, "build/tools/prepare_episode.mjs")));

const map = readJson("production/EXECUTION_MAP.json");
const ids = map.stages.map(stage => stage.id);
assert.equal(ids.length, 30, "production execution map must retain the complete S01-S30 boundary");
assert.deepEqual(ids, Array.from({length:30}, (_, index) => `S${String(index + 1).padStart(2, "0")}`));
const s06 = map.stages.find(stage => stage.id === "S06");
const s06QueryInputs = s06?.persistentSupervisor?.workflow?.[0]?.inputs || [];
assert.ok(s06QueryInputs.includes("build/config/grocery_evidence_sources.json"), "active S06 compatibility lineage must keep the descriptor path until the episode closes");
assert.ok(!s06QueryInputs.includes("build/config/grocery_evidence_sources_impl.json"), "universal S06 author must never receive the specialized provider implementation registry");
const s09 = map.stages.find(stage => stage.id === "S09");
assert.equal(s09?.persistentSupervisor?.workflow?.[0]?.packageScript, "media:plan:author", "S09 must continue through the strategy-dispatched media-plan package route");

const domainConfig = readJson("build/config/domain_strategies.json");
for (const [alias, target] of Object.entries(domainConfig.aliases || {})) {
  assert.ok(domainConfig.strategies[target], `domain alias ${alias} must terminate at a registered strategy, got ${target}`);
}
const schema = readJson("build/schemas/channel_profile.schema.json");
assert.ok(schema.properties?.domain_strategy, "channel profile schema must expose the domain strategy boundary");
assert.ok(schema.properties?.format_id, "channel profile schema must formally expose registry-driven format_id rather than relying on undeclared additional properties");
const template = read("build/intelligence/channel_profile.json.template");
assert.match(template, /domain_strategy/);
assert.ok(fs.existsSync(path.join(root, "PORTABILITY_BOUNDARY.md")));

// The persistent supervisor is shared by every episode/channel. A preserved one-off recovery lane
// may carry an exact episode identity in its dedicated compatibility contract, but the generic
// supervisor must consume that identity symbolically rather than embedding EP002 comparisons.
const genericSupervisor = read("build/tools/lib/autopilot_supervisor.mjs");
assert.match(genericSupervisor, /S15_RECOVERY_CONTINUATION_EPISODE/, "generic supervisor must resolve the sealed S15 compatibility episode from its dedicated recovery contract");
assert.doesNotMatch(genericSupervisor, /(?:episode|manifest\.episode|summary\.episode|candidates\?\.episode|gaps\?\.episode)\s*[!=]==?\s*["']EP002["']/, "generic supervisor must not embed the current real episode as runtime control flow");
const exactS15Contract = read("build/tools/lib/s15_recovery_continuation.mjs");
assert.match(exactS15Contract, /S15_RECOVERY_CONTINUATION_EPISODE\s*=\s*["']EP002["']/, "preserved exact S15 compatibility contract retains the current recovery identity in one dedicated boundary");

console.log("test_domain_portability: PASS (validated domain registry, domain-neutral query hygiene, profile-driven generic planning, strategy-isolated research, multilingual-safe routing boundary, complete S01-S30 map)");
