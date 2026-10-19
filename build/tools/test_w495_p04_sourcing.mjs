// W495 (2026-10-11/12): the first live P04 built zero provider queries from real P03 rows. These pin the production shape
// at each seam: query text source, compact anchors, builder family -> source kind, P03 -> planner projection, and the
// user-approved anchored-unqualified admission (DECISIONS.md "Protected-context sourcing").
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {buildQueryVariants} from "./lib/query_builder.mjs";
import {compactProtectedContext} from "./lib/query_builders/shared.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {inferSourceQueryKind} from "./lib/source_query_contract.mjs";
import {p03PlannerFields} from "./lib/p_provider_requests.mjs";
import {contentClassFor} from "./lib/sourcing_query_planner.mjs";

// Shape of a real P03 VisualRequirementSetV1 opportunity (live run 2026-10-11): typed trigger object, context arrays.
const p03Row = {
  opportunityId: "opp-fixture", purpose: "Maintain a primary visual for this narrated beat", trigger: {event: "primary-visual", requiredFields: []},
  context: {
    entities: [{name: "Lake Mead shoreline"}, {name: "concrete dam"}, {name: "hydropower turbines"}],
    places: [{label: "Arizona"}, {label: "Colorado River"}, {label: "Hoover Dam"}, {label: "Lake Mead"}, {label: "Nevada"}],
    eras: [{label: "1932"}], actions: [{label: "constructing the dam"}],
    claims: [{text: "Workers poured concrete into the dam across the Colorado River."}],
  },
};
const protectedContext = {mode: "structured", exactQuery: null, entities: ["Lake Mead shoreline", "concrete dam", "hydropower turbines"], places: ["Arizona", "Colorado River", "Hoover Dam", "Lake Mead", "Nevada"], eras: ["1932"], exclusions: ["modern replicas"]};

test("real P03 rows build one compact anchored query per provider (object trigger, ~9 anchors)", () => {
  for (const providerId of ["nara", "wikimedia"]) {
    const [variant] = buildQueryVariants({requirement: p03Row, providerId, contract: loadProviderContract(".", providerId), protectedContext});
    const anchors = ["entities", "places", "eras"].flatMap(key => variant.protectedContext[key]);
    assert.ok(anchors.length >= 1 && anchors.length <= 3, "one anchor of each kind at most");
    for (const term of anchors) assert.ok(variant.query.includes(term), `carried anchor ${term} reaches the query`);
    assert.deepEqual(variant.protectedContext.exclusions, ["modern replicas"], "exclusions are never dropped");
    assert.doesNotMatch(variant.query, /Maintain a primary visual/, "boilerplate purpose is not the query text");
  }
});

test("anchors that occur in the beat's own text rank first; overlapping place is skipped", () => {
  const compact = compactProtectedContext({...protectedContext, entities: ["concrete dam"], places: ["Hoover Dam", "Colorado River"]}, p03Row, null);
  assert.deepEqual(compact.entities, ["concrete dam"]);
  assert.deepEqual(compact.places, ["Colorado River"], "the claim names the Colorado River; Hoover Dam overlaps the entity word 'dam'");
});

test("query-builder families execute as the provider's declared source kind", () => {
  assert.equal(inferSourceQueryKind("nara", "archival"), "keyword");
  assert.equal(inferSourceQueryKind("pixabay", "stock"), "keyword");
  assert.equal(inferSourceQueryKind("nara", "keyword"), "keyword");
  assert.throws(() => inferSourceQueryKind("nara", "domain"), /does not support queryKind=domain/);
});

test("P03 rows project into the provider-fit planner so a 1932 beat routes to historical archives", () => {
  const item = {...p03PlannerFields(p03Row), ...p03Row};
  assert.equal(contentClassFor(item), "historical");
  assert.deepEqual(p03PlannerFields({purpose: "no context"}), {}, "non-P03 rows are untouched");
});

test("anchored-unqualified admission is the approved path; a stale capability still refuses", () => {
  const admission = fs.readFileSync(new URL("./lib/provider_protected_context.mjs", import.meta.url), "utf8");
  assert.match(admission, /if\(anchoredUnqualified\)return\{mode:"anchored-unqualified"/);
  assert.match(admission, /if\(carriedAnchorsMissing\(variant\)\)throw fail\("CAPABILITY_UNAVAILABLE","query omits a protected anchor"\)/, "anchors are still enforced before the unqualified return");
  assert.ok(admission.indexOf("carriedAnchorsMissing(variant))throw") < admission.indexOf("if(anchoredUnqualified)return"), "anchor and exclusion checks run first");
  const adapters = fs.readFileSync(new URL("./lib/p_media_adapters.mjs", import.meta.url), "utf8");
  assert.match(adapters, /if\(capability&&capability\.adapterFingerprint!==currentFingerprint\)\{skippedProviders\.push/);
  const requests = fs.readFileSync(new URL("./lib/p_provider_requests.mjs", import.meta.url), "utf8");
  assert.match(requests, /variant\.protectedContext\?\.mode === "structured" \|\| planQuery\)\) nativeQuery\.query = variant\.query;/, "the exact anchored (or shot-plan) query is what goes to the provider");
});

// Ship 65 (2026-10-12): the first live P04 with W495 built queries for six providers and every page still failed.
test("compact variant contexts match their requirement as an anchor subset with unchanged mode, exactQuery and exclusions", async () => {
  const {variantContextMatchesRequirement: match} = await import("./lib/p_media_adapters.mjs");
  assert.equal(match({...protectedContext, entities: ["concrete dam"], places: [], eras: []}, protectedContext), true);
  assert.equal(match({...protectedContext, entities: ["Boulder City"]}, protectedContext), false, "an anchor the requirement lacks");
  assert.equal(match({...protectedContext, entities: ["concrete dam"], exclusions: []}, protectedContext), false, "exclusions dropped");
  assert.equal(match({...protectedContext, mode: "exact-query"}, protectedContext), false);
});

test("archival queries are anchors only: entity + place, then the entity alone; no era or beat filler", () => {
  // The archival family builder, for providers without a W535 probe-derived profile.
  const variants = buildQueryVariants({requirement: p03Row, providerId: "nasa-svs", contract: loadProviderContract(".", "nasa-svs"), protectedContext});
  assert.ok(variants.length === 2, "entity + place, then entity");
  assert.deepEqual(variants[1].protectedContext.places, []);
  for (const variant of variants) {
    assert.deepEqual(variant.protectedContext.eras, []);
    assert.equal(variant.query, [...variant.protectedContext.entities, ...variant.protectedContext.places].join(" "));
    assert.doesNotMatch(variant.query, /1932|constructing|poured/);
  }
});

test("P04 shortlists each requirement before P05 transfers: best relevance, provider spread, owned assets kept", async () => {
  const {shortlistMotionOptions} = await import("./p04_discovery.mjs");
  const records = [];
  const options = [];
  for (const [providerId, count] of [["wikimedia", 6], ["youtube", 6], ["internet-archive", 2], ["owned-library", 1]]) for (let index = 0; index < count; index++) {
    const candidateId = `${providerId}:${index}`;
    records.push({candidateId, mediaType: providerId === "youtube" ? "video" : "image", relevance: {score: providerId === "wikimedia" ? 90 - index : 50 - index}});
    options.push({candidateId, providerId, treatmentId: "t1"}, {candidateId, providerId, treatmentId: "t2"});
  }
  const [ledger] = shortlistMotionOptions([{requirementId: "r1", options}], records);
  const kept = [...new Set(ledger.options.map(option => option.candidateId))];
  assert.equal(kept.length, 9, "eight ranked candidates plus the owned asset");
  assert.ok(kept.includes("owned-library:0"));
  assert.ok(kept.filter(id => id.startsWith("wikimedia:")).length === 3, "one provider cannot take every slot while others remain");
  assert.equal(ledger.options.length, kept.length * 2, "every treatment of a kept candidate survives");
});

test("frontier adapter calls receive credentials and the strict variant; page ids accept the protected text kinds", () => {
  const frontier = fs.readFileSync(new URL("./lib/provider_frontier.mjs", import.meta.url), "utf8");
  assert.match(frontier, /env: resolved\.env \|\| frontierEnv\(frontier\),/, "adapters read keys only from options.env");
  assert.match(frontier, /queryVariant: queryVariantOf\(query\),/);
  assert.match(frontier, /variant:queryVariantOf\(query\),now:frontier\.now\(\)/);
  const contracts = fs.readFileSync(new URL("./lib/provider_contracts.mjs", import.meta.url), "utf8");
  assert.match(contracts, /context = \{mode: "exact-query"/);
  const clients = fs.readFileSync(new URL("./lib/provider_clients.mjs", import.meta.url), "utf8");
  assert.match(clients, /: contract\.pagination\?\.pageSize \?\? undefined,/, "absent limit defaults to the contract page size (rows=NaN)");
});

test("Commons agency srsearch fits CirrusSearch's 300 characters and the user terms fit the contract limit", async () => {
  const {searchCommonsAgency} = await import("./lib/providers/archival_sources.mjs");
  const {queryTermsForLimit} = await import("./lib/provider_query_terms.mjs");
  const contract = loadProviderContract(".", "commons-agency");
  const urls = [];
  await searchCommonsAgency("Hoover Dam construction workers pouring concrete Black Canyon Colorado River Nevada Arizona aerial", {limit: 50, requestJson: async url => { urls.push(String(url)); return {query: {search: []}}; }}).catch(() => {});
  assert.ok(urls.length);
  for (const url of urls) {
    const search = new URL(url).searchParams.get("srsearch");
    assert.ok(search.length <= 300, `srsearch ${search.length} chars`);
    assert.ok(queryTermsForLimit(contract, search).length <= contract.effectiveMaxQueryChars);
  }
});

test("requirements that share a query get spread shortlists, not the same eight", async () => {
  const {shortlistMotionOptions} = await import("./p04_discovery.mjs");
  const records = Array.from({length: 16}, (_, index) => ({candidateId: `wikimedia:${index}`, mediaType: "image", relevance: {score: 80 - index}}));
  const options = records.map(row => ({candidateId: row.candidateId, providerId: "wikimedia", treatmentId: "t1"}));
  const [first, second] = shortlistMotionOptions([{requirementId: "r1", options}, {requirementId: "r2", options}], records);
  const a = new Set(first.options.map(row => row.candidateId)), b = second.options.map(row => row.candidateId);
  assert.ok(a.has("wikimedia:0"), "the best match leads the first beat");
  assert.ok(b.filter(id => !a.has(id)).length >= 4, "the next beat on the same subject reaches further down the ranking");
});

test("modern years are not historical, and P08 gap fill always offers the stock libraries", async () => {
  assert.equal(contentClassFor({queryContext: {era: "1932"}}), "historical");
  assert.equal(contentClassFor({queryContext: {era: "1930s"}}), "historical");
  assert.notEqual(contentClassFor({queryContext: {era: "2026", subject: "Lake Mead"}}), "historical", "a 2026 beat must reach stock providers");
  const {selectPProviderRoutes} = await import("./lib/p_provider_requests.mjs");
  const ids = ["nara", "wikimedia", "pixabay", "unsplash"];
  const primary = selectPProviderRoutes({root: ".", requirement: p03Row, qualifiedProviderIds: ids}).selected.map(row => row.providerId);
  const fill = selectPProviderRoutes({root: ".", requirement: p03Row, qualifiedProviderIds: ids, fillProviders: true}).selected.map(row => row.providerId);
  assert.ok(!primary.includes("pixabay"), "a 1932 beat sources from archives first");
  assert.ok(fill.includes("pixabay") && fill.includes("unsplash"), "gap fill can use generic stock footage");
  const p08 = fs.readFileSync(new URL("./p08_gap_resolution.mjs", import.meta.url), "latin1");
  // W515 moved the P08 frontier into buildP08FrontierKit (shared with the P12 repair); the stock fill is unchanged.
  assert.match(p08, /adaptS12ProviderFrontier\(\{context,requirements,fillProviders:true(?:,openOnly:true)?\}\)/);
  // bf2288d: P08 opens the frontier for its gap requirements only (a filter over opportunitySet.items).
  assert.match(p08, /buildP08FrontierKit\(\{context,requirements:opportunitySet\.items(?:\.filter\(row=>gapIds\.has\(row\.opportunityId\)\))?\}\)/);
});

test("W496 shot plans drive the search set: archives get subject/location (+era pre-2000), stock gets generic/location", async () => {
  const {finalizeVisualPlan} = await import("./lib/p03_visual_plan.mjs");
  const {resolvePProviderRequest} = await import("./lib/p_provider_requests.mjs");
  const {variantContextMatchesRequirement} = await import("./lib/p_media_adapters.mjs");
  const {planQueryValues} = await import("./lib/query_builders/shared.mjs");
  const visualPlan = finalizeVisualPlan({visualRole: "process", idealShot: "Workers pouring concrete into Hoover Dam forms", subject: "concrete pour", place: "Black Canyon",
    era: {label: "1930s", fromYear: 1933, toYear: 1935}, mustShow: ["construction workers"], mustAvoid: ["office workers"],
    queries: {literal: "Hoover Dam concrete pour", location: "Black Canyon aerial", action: "workers pouring concrete", era: "Hoover Dam construction 1933", generic: "concrete pouring construction"}});
  const requirement = {...p03Row, visualPlan, inventoryQuery: {protectedContext}};
  // W535: a provider with its own probe-derived profile follows that profile; the family plan applies only to the rest.
  const archive = buildQueryVariants({requirement, providerId: "nasa-svs", contract: loadProviderContract(".", "nasa-svs"), protectedContext});
  // W681: an archival plan phrase naming no requirement entity/place carries the best-ranked place ("Colorado River").
  assert.deepEqual(archive.map(row => row.query), ["Hoover Dam concrete pour", "Colorado River Black Canyon aerial", "Hoover Dam construction 1933"]);
  const profiled = buildQueryVariants({requirement, providerId: "internet-archive", contract: loadProviderContract(".", "internet-archive"), protectedContext});
  assert.equal(profiled[0].query, "Hoover Dam", "Internet Archive leads with its profile's first shape (literal.2words)");
  assert.ok(profiled.every(row => variantContextMatchesRequirement(row.protectedContext, protectedContext, planQueryValues(requirement))), "every profile variant passes P04 admission (anchors it names, or a short anchor prefix)");
  assert.equal(archive[0].protectedContext.mode, "structured", "a phrase naming an anchor carries it");
  assert.deepEqual(archive[0].protectedContext.places, ["Hoover Dam"]);
  assert.deepEqual(archive[1].protectedContext.places, ["Colorado River"], "an archival phrase with no anchor carries the anchor W681 prefixed");
  const stockContract = loadProviderContract(".", "unsplash");
  const stock = buildQueryVariants({requirement, providerId: "unsplash", contract: stockContract, protectedContext});
  assert.deepEqual(stock.map(row => row.query), ["concrete pouring construction", "Black Canyon aerial", "workers pouring concrete"]);
  const request = resolvePProviderRequest({root: ".", requirement, variant: stock[1], contract: stockContract, env: {}});
  assert.equal(request.nativeQuery.query, "Black Canyon aerial", "stock-noise stripping never edits a plan phrase");
  assert.equal(variantContextMatchesRequirement(stock[1].protectedContext, protectedContext, planQueryValues(requirement)), true);
  assert.equal(variantContextMatchesRequirement({...stock[1].protectedContext, exactQuery: "anything else"}, protectedContext, planQueryValues(requirement)), false, "only the plan's own phrases may skip anchors");
});
