#!/usr/bin/env node
import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {catalogTreatmentRows, catalogPolicyForRoot} from "./lib/catalog_treatments.mjs";
import {CATALOG_QUALIFIER_IMPLEMENTATION_FILES, catalogQualifierImplementationHash} from "./lib/catalog_qualification_identity.mjs";
import {loadTreatmentRegistry, resolveEnabledTreatments} from "./lib/treatment_registry.mjs";
import {baseAllocationUnits, catalogHistoryCapReason, rankCatalogTreatmentsForBeat} from "./p07_base_allocation.mjs";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const writeJson = (root, relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const engineRow = {
  id: "engine-base", serves: ["source image"], assetClasses: ["image"], paramsSchema: {type: "object", required: [], properties: {}},
  rightsPolicy: "reviewed-media", renderer: {kind: "subcomposition", module: "build/treatments/engine-base.mjs"},
  qaProfile: "engine-v1", costClass: "low", hardwareClass: "cpu-light", enabledByDefault: true, status: "qualified",
};
function catalogItem(id, {families = ["texture"], title = id, description = `Use ${id} for this visual beat.`, slots = [], category = null, assetClasses = []} = {}) {
  const item = {id, type: "component", tier: "catalog", kind: "component", title, description, tags: ["engineering", id], families: category ? [category] : families, assetClasses,
    dimensions: {width: 1920, height: 1080}, durationSec: {min: 1, max: 12}, slots, contentBearing: slots.length > 0, flags: {},
    fileHashes: [{path: `compositions/components/${id}.html`, sha256: sha(`${id}-source`)}]};
  item.itemHash = sha(JSON.stringify(item));
  return item;
}
let fixtureImplementationHash = null;
function currentRecord(item, overrides = {}) {
  return {status: "PASS", itemHash: item.itemHash, implementationHash: fixtureImplementationHash, ...overrides};
}

const root = makeTestTempDir("w751b-catalog-treatment-");
try {
  // The fixture root carries its own qualifier implementation files; records bind their shared identity hash (W751a collection).
  for (const file of CATALOG_QUALIFIER_IMPLEMENTATION_FILES) { fs.mkdirSync(path.dirname(path.join(root, file)), {recursive: true}); fs.writeFileSync(path.join(root, file), `// fixture ${file}
`); }
  // W774: the identity also binds the executed packages' lock entries, so the fixture root carries a minimal lock (fail closed without one).
  fs.writeFileSync(path.join(root, "package-lock.json"), JSON.stringify({lockfileVersion: 3, packages: {"node_modules/hyperframes": {version: "0.0.0-fixture", integrity: "sha512-fixture"}}}));
  fixtureImplementationHash = catalogQualifierImplementationHash(root);
  const qualified = [
    catalogItem("grain-overlay", {families: ["texture", "overlay"], assetClasses: ["image"]}),
    catalogItem("product-card", {category: "product / UI showcase", description: "A product panel for concise headline cards.", slots: [{name: "headline", type: "text", visible: true}]}),
    catalogItem("map-transition", {families: ["map", "transition"], title: "Dam route map", description: "Use a verified map transition to show the route.", slots: [{name: "surveyYear", type: "number", visible: true}]}),
  ];
  const failed = catalogItem("failed-item");
  const stale = catalogItem("stale-item");
  writeJson(root, "build/config/treatment_registry.json", {schemaVersion: 1, treatments: [engineRow]});
  writeJson(root, "build/config/hyperframes_catalog_index.json", {schemaVersion: 1, pinnedHyperFramesVersion: HYPERFRAMES_VERSION, items: [...qualified, failed, stale]});
  for (const item of qualified) writeJson(root, `build/qualification/catalog_items/${item.id}.json`, currentRecord(item));
  writeJson(root, `build/qualification/catalog_items/${failed.id}.json`, {status: "FAIL", itemHash: failed.itemHash, implementationHash: fixtureImplementationHash});
  writeJson(root, `build/qualification/catalog_items/${stale.id}.json`, currentRecord(stale, {itemHash: sha("stale item hash")}));
  const documentary = {allowCategories: ["*"], avoidCategories: ["product / UI showcase", "video template"], avoidItems: ["caption-glitch-rgb"], preferItems: [], notes: "documentary fixture"};
  const wildcard = {allowCategories: ["*"], avoidCategories: [], avoidItems: [], preferItems: [], notes: "wildcard fixture"};
  writeJson(root, "build/config/style_profile_registry.json", {version: 2, profiles: [
    {id: "documentary", aliases: ["documentary"], catalogPolicy: documentary},
    {id: "explainer", aliases: ["explainer"], catalogPolicy: wildcard},
  ]});
  writeJson(root, "build/intelligence/channel_profile.json", {channel_id: "doc-channel", style_profile: "documentary"});
  writeJson(root, "build/config/domain_strategies.json", {aliases: {}, strategies: {"doc-channel": {id: "doc-channel", treatments: {disabledTreatments: []}}}});

  const rows = catalogTreatmentRows({root});
  assert.equal(rows.length, 3, "three current PASS catalog items become treatment rows");
  assert(rows.every(row => row.kind === "catalog-generic" && row.id.startsWith("catalog:")));
  assert.deepEqual(rows.find(row => row.catalogItemId === "product-card").paramsSchema.required, ["headline"]);
  assert.equal(rows.find(row => row.catalogItemId === "product-card").family, "product-ui-showcase", "family normalizes families[0] for the common registry schema");
  assert.equal(rows.find(row => row.catalogItemId === "product-card").paramsSchema.requiresSourceBinding, false, "text-only slots may be bound from approved beat text");
  assert.deepEqual(rows.find(row => row.catalogItemId === "map-transition").assetClasses, ["map", "transition"]);
  assert.equal(rows.find(row => row.catalogItemId === "map-transition").paramsSchema.requiresSourceBinding, true, "numeric slots require source binding");

  const loaded = loadTreatmentRegistry(root);
  assert.equal(loaded.treatments.length, 4, "the common registry validator accepts engine plus catalog rows");
  assert.match(loaded.sha256, /^[a-f0-9]{64}$/);
  assert.equal(resolveEnabledTreatments(root, "doc-channel").ids.includes("catalog:product-card"), false, "documentary profile excludes avoided categories");
  assert.equal(resolveEnabledTreatments(root, "doc-channel").ids.includes("catalog:grain-overlay"), true);
  writeJson(root, "build/config/domain_strategies.json", {aliases: {}, strategies: {"doc-channel": {id: "doc-channel", treatments: {disabledTreatments: ["catalog:grain-overlay"]}}}});
  assert.equal(resolveEnabledTreatments(root, "doc-channel").ids.includes("catalog:grain-overlay"), false, "domain strategy can explicitly disable a catalog treatment");
  writeJson(root, "build/config/domain_strategies.json", {aliases: {}, strategies: {"doc-channel": {id: "doc-channel", treatments: {disabledTreatments: []}}}});

  writeJson(root, "build/intelligence/channel_profile.json", {channel_id: "doc-channel", style_profile: "explainer"});
  assert.equal(resolveEnabledTreatments(root, "doc-channel").ids.includes("catalog:product-card"), true, "a wildcard style profile includes the avoided item");

  writeJson(root, "build/intelligence/channel_profile.json", {channel_id: "doc-channel", style_profile: "documentary", catalogPolicy: wildcard});
  assert.equal(resolveEnabledTreatments(root, "doc-channel").ids.includes("catalog:product-card"), true, "channel catalogPolicy overrides its documentary profile");
  assert.deepEqual(catalogPolicyForRoot({root, profile: {catalogPolicy: documentary}}), wildcard);

  const unbindable = rankCatalogTreatmentsForBeat({root, beat: {beatId: "beat-one", intent: "engineering headline"}, catalogTreatments: rows, profile: {catalogPolicy: wildcard}, topK: 24});
  assert.equal(unbindable.items.some(row => row.catalogItemId === "product-card"), false, "a required visible slot with no source-bound fact is not offered");
  assert(unbindable.dropped.some(row => row.catalogItemId === "product-card" && row.code === "CATALOG_SLOT_BINDING_FAILED" && row.reason.includes("headline")), "slot rejection carries a specific recorded reason");

  const bound = rankCatalogTreatmentsForBeat({root, beat: {beatId: "beat-two", intent: "engineering headline", sourceBoundFacts: [{name: "headline", value: "A verified title", sourceId: "source-17"}]}, catalogTreatments: rows, profile: {catalogPolicy: wildcard}});
  assert.equal(bound.items.find(row => row.catalogItemId === "product-card")?.slotBindings.headline, "A verified title", "source-bound visible text can satisfy a catalog slot");
  const intentRank = rankCatalogTreatmentsForBeat({root, beat: {beatId: "beat-intent", intent: "headline cards", sourceBoundFacts: [{name: "headline", value: "A verified title", sourceId: "source-17"}]}, catalogTreatments: rows, profile: {catalogPolicy: wildcard}});
  assert.equal(intentRank.items[0]?.catalogItemId, "product-card", "beat intent contributes to the catalog ranking");
  const grain = rows.find(row => row.catalogItemId === "grain-overlay");
  assert.match(catalogHistoryCapReason(grain, {sectionId: "section-one", startSec: 60}, {itemCounts: {"grain-overlay": 3}, sectionCounts: {"section-one": {"grain-overlay": 3}}, totalUnits: 10, lastUseSecByItem: {"grain-overlay": 30}, previousItemIds: ["grain-overlay"]}), /maxPerSection/);
  const capped = rankCatalogTreatmentsForBeat({root, beat: {beatId: "beat-cap", sectionId: "section-one", startSec: 60, intent: "grain texture"}, catalogTreatments: [grain], profile: {catalogPolicy: wildcard}, history: {itemCounts: {"grain-overlay": 3}, sectionCounts: {"section-one": {"grain-overlay": 3}}, totalUnits: 10, lastUseSecByItem: {"grain-overlay": 30}, previousItemIds: ["grain-overlay"]}});
  assert.equal(capped.items.length, 0);
  assert(capped.dropped.some(row => row.code === "CATALOG_HISTORY_CAP" && row.reason.includes("maxPerSection")), "history caps drop the item with a reason");

  const beatInventory = {candidateHash: sha("beat-inventory"), usable: [{candidateId: "candidate-1", opportunityId: "op-1", kind: "image", treatmentOptions: ["engine-base"]}], capabilitySnapshot: {treatments: [{id: "engine-base", status: "qualified"}]}};
  const beatOptions = [...baseAllocationUnits({inventory: beatInventory, opportunities: [{opportunityId: "op-1", beatId: "beat-1", wordIds: ["w-1"]}], wordAlignment: {words: [{wordId: "w-1", startMs: 0, endMs: 500}]}, catalogTreatmentChoices: {"op-1": [{treatmentId: "catalog:grain-overlay", catalogItemId: "grain-overlay", rank: 1, whenToUse: "A restrained film grain texture", assetClasses: ["image"], slots: [], slotBindings: {}, slotBindingSources: {}}]}}).groups.values()][0];
  assert.deepEqual(beatOptions.options.map(row => row.treatmentId).sort(), ["catalog:grain-overlay"], "a reviewed still requires a qualified catalog image treatment");
  assert.equal(beatOptions.options.find(row => row.catalogItemId)?.catalogTreatment.whenToUse, "A restrained film grain texture");
  const expandedRows = [...rows, ...Array.from({length: 30}, (_, index) => ({...rows[0], catalogItemId: `extra-${index}`, catalogItem: {...rows[0].catalogItem, id: `extra-${index}`, title: `Engineering texture ${index}`, description: "Engineering texture for documentary history visuals."}, description: "Engineering texture for documentary history visuals."}))];
  assert.equal(rankCatalogTreatmentsForBeat({root, beat: {intent: "engineering history texture"}, catalogTreatments: expandedRows, profile: {catalogPolicy: wildcard}, topK: 100}).items.length, 24, "catalog shortlist remains capped at 24 per beat");

  const integrated = catalogItem("engine-base", {families: ["camera"]});
  writeJson(root, "build/config/hyperframes_catalog_index.json", {schemaVersion: 1, pinnedHyperFramesVersion: HYPERFRAMES_VERSION, items: [...qualified, failed, stale, integrated]});
  writeJson(root, `build/qualification/catalog_items/${integrated.id}.json`, currentRecord(integrated));
  assert.equal(catalogTreatmentRows({root}).some(row => row.id === "catalog:engine-base"), false, "an integrated engine treatment does not get a duplicate catalog row");

  const noIndexRoot = path.join(root, "without-index");
  writeJson(noIndexRoot, "build/config/treatment_registry.json", {schemaVersion: 1, treatments: [engineRow]});
  const warnings = [];
  const oldWarn = console.warn;
  console.warn = message => warnings.push(String(message));
  try { assert.deepEqual(catalogTreatmentRows({root: noIndexRoot}), []); }
  finally { console.warn = oldWarn; }
  assert(warnings.some(message => message.includes("engine treatments only")), "missing index reports the engine-only fallback");
  process.stdout.write("W751b catalog treatment fixtures passed\n");
} finally {
  removeTempDirSafe(root);
}
