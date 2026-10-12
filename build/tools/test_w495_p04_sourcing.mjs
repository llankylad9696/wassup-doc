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
  assert.match(requests, /variant\.protectedContext\?\.mode === "structured"\) nativeQuery\.query = variant\.query;/, "the exact anchored query is what goes to the provider");
});
