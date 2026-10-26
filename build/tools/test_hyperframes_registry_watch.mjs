import { HYPERFRAMES_VERSION } from "./lib/hyperframes_version.mjs";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { checkHyperFramesRegistry, inspectHyperFramesRegistryWatch } from "./lib/hyperframes_registry_watch.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

process.env.TQP_TEST_TEMP_ROOT ||= path.join(process.cwd(),"build/runtime/test-temp");
const root = makeTestTempDir("hyperframes-registry-watch-");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const policy = { domains: { hyperframesRegistry: { maxAgeSeconds: 86400, baselineInventoryFile: "build/fixtures/orders/W63/catalog_inventory.json", adoptedTreatmentsFile: "build/config/hyperframes_catalog_adopted.json", inventoryFile: "build/runtime/maintenance/hyperframes_registry_inventory.json", reviewFile: "build/runtime/maintenance/hyperframes_registry_review.json", pinnedVersion: HYPERFRAMES_VERSION, autoAdopt: false } } };
write("package.json", { devDependencies: { hyperframes: HYPERFRAMES_VERSION } });
write("node_modules/hyperframes/package.json", { version: HYPERFRAMES_VERSION, bin: { hyperframes: "bin/hyperframes.mjs" } });
write("node_modules/hyperframes/bin/hyperframes.mjs", "// pinned fixture CLI\n");
write("build/fixtures/orders/W63/catalog_inventory.json", { pinnedHyperFramesVersion: HYPERFRAMES_VERSION, records: [
  { sourceCollection: "HeyGen HyperFrames registry / CLI catalog", sourceRecordType: "component", name: "known-component", title: "Known", description: "Existing item" },
  { sourceCollection: "HeyGen HyperFrames registry / CLI catalog", sourceRecordType: "block", name: "known-block", title: "Known block" },
  { sourceCollection: "HeyGen HyperFrames registry / CLI catalog", sourceRecordType: "template", name: "not-a-registry-item" },
] });
write("build/config/hyperframes_catalog_adopted.json", { items: [] });
let live = [
  { name: "known-component", type: "component", title: "Known", description: "Existing item", tags: [] },
  { name: "known-block", type: "block", title: "Known block", description: "Existing block", tags: [] },
  { name: "fresh-component", type: "component", title: "Fresh", description: "New optional visual", tags: ["chart"] },
];
const invoke = (_root, args) => { assert.deepEqual(args, ["catalog", "--json"]); return { status: 0, stdout: JSON.stringify(live), stderr: "" }; };

const first = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T12:00:00Z"), policy, runHyperFrames: invoke });
assert.equal(first.status, "current");
assert.equal(first.discovered, 1);
const intakeFile = path.join(root,"build/qualification/catalog_items/intake.json");
let intake = JSON.parse(fs.readFileSync(intakeFile, "utf8"));
assert.equal(intake.status, "pending");
const freshIntake=()=>intake.items.find(row=>row.name==="fresh-component");
assert.equal(freshIntake().status, "pending");
assert.equal(freshIntake().intakeId, "registry:component:fresh-component");
assert.equal(freshIntake().changeKind, "new");
const firstIntakeCount=intake.items.length;

const second = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T12:01:00Z"), policy, runHyperFrames: invoke });
assert.equal(second.discovered, 0, "same registry snapshot does not generate duplicate review rows");
intake = JSON.parse(fs.readFileSync(intakeFile, "utf8"));
assert.equal(intake.items.length, firstIntakeCount, "pending new or changed items remain in intake without duplicates");
live = live.filter(row => row.name !== "fresh-component");
const third = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T12:02:00Z"), policy, runHyperFrames: invoke });
assert.equal(third.removed, 1, "removals are recorded against the previous inventory");
intake = JSON.parse(fs.readFileSync(intakeFile, "utf8"));
assert.equal(freshIntake().status, "stale");
assert.equal(freshIntake().staleReason, "registry-item-removed");

const indexFile = path.join(root,"build/config/hyperframes_catalog_index.json");
const identityHash = item => crypto.createHash("sha256").update(JSON.stringify({name:item.name,type:item.type,title:item.title||item.name,description:item.description||"",tags:item.tags||[],dimensions:item.dimensions||null,duration:item.duration??null})).digest("hex");
const indexItems=live.map(item=>({id:item.name,type:item.type,tier:"catalog",registryIdentityHash:identityHash(item),compatibility:{pinnedHyperFrames:HYPERFRAMES_VERSION}}));
write("build/config/hyperframes_catalog_index.json",{kind:"hyperframes-catalog-index",counts:{registryItems:indexItems.length,total:indexItems.length,integratedRegistryItems:0,genericCatalogItems:indexItems.length,integratedExamplePorts:0},items:indexItems});
const lastSuccessfulIndex = fs.readFileSync(indexFile);
const deferred = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T13:00:00Z"), policy, runHyperFrames: () => ({ status: null, error: { message: "ECONNRESET api_key=fixture-private-value" }, stderr: "" }) });
assert.equal(deferred.status, "deferred");
assert(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, policy.domains.hyperframesRegistry.inventoryFile), "utf8"))).includes("fixture-private-value"), "transport diagnostics are redacted before persistence");
assert.deepEqual(fs.readFileSync(indexFile), lastSuccessfulIndex, "a typed transport defer leaves the last catalog index byte-for-byte intact");
assert.equal(inspectHyperFramesRegistryWatch({ root, now: new Date("2026-09-25T14:00:00Z"), policy }).fresh, true, "typed six-hour cooldown prevents a startup retry loop when the committed catalog index matches");
assert.throws(() => checkHyperFramesRegistry({ root, now: new Date(), policy: { domains: { hyperframesRegistry: { ...policy.domains.hyperframesRegistry, pinnedVersion: "0.8.74" } } }, runHyperFrames: invoke }), new RegExp(`pin ${HYPERFRAMES_VERSION}`));

removeTempDirSafe(root);
console.log("test_hyperframes_registry_watch: PASS (pinned catalog diff, automatic pending intake, idempotence, stale removals, typed network defer)");
