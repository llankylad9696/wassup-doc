import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkHyperFramesRegistry, inspectHyperFramesRegistryWatch } from "./lib/hyperframes_registry_watch.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("hyperframes-registry-watch-");
const write = (relative, value) => { const file = path.join(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`); return file; };
const policy = { domains: { hyperframesRegistry: { maxAgeSeconds: 86400, baselineInventoryFile: "build/fixtures/orders/W63/catalog_inventory.json", adoptedTreatmentsFile: "build/config/hyperframes_catalog_adopted.json", inventoryFile: "build/runtime/maintenance/hyperframes_registry_inventory.json", reviewFile: "build/runtime/maintenance/hyperframes_registry_review.json", pinnedVersion: "0.8.67", autoAdopt: false } } };
write("package.json", { devDependencies: { hyperframes: "0.8.67" } });
write("node_modules/hyperframes/package.json", { version: "0.8.67", bin: { hyperframes: "bin/hyperframes.mjs" } });
write("node_modules/hyperframes/bin/hyperframes.mjs", "// pinned fixture CLI\n");
write("build/fixtures/orders/W63/catalog_inventory.json", { pinnedHyperFramesVersion: "0.8.67", records: [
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
const reviewFile = path.join(root, policy.domains.hyperframesRegistry.reviewFile);
let review = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
assert.equal(review.status, "review-required");
assert.equal(review.autoAdoption, false);
assert.equal(review.items[0].reviewId, "registry:component:fresh-component");
assert.equal(review.items[0].autoAdopted, false);

const second = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T12:01:00Z"), policy, runHyperFrames: invoke });
assert.equal(second.discovered, 0, "same registry snapshot does not generate duplicate review rows");
review = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
assert.equal(review.items.length, 1, "unreviewed additions stay in the review list after inventory advances");
live = live.filter(row => row.name !== "fresh-component");
const third = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T12:02:00Z"), policy, runHyperFrames: invoke });
assert.equal(third.removed, 1, "removals are recorded against the previous inventory");
review = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
assert.equal(review.items[0].presentInCurrentRegistry, false);

const indexFile = path.join(root, policy.domains.hyperframesRegistry.indexFile || "build/runtime/maintenance/hyperframes_catalog_index.json");
const lastSuccessfulIndex = fs.readFileSync(indexFile);
const deferred = checkHyperFramesRegistry({ root, now: new Date("2026-09-25T13:00:00Z"), policy, runHyperFrames: () => ({ status: null, error: { message: "ECONNRESET api_key=fixture-private-value" }, stderr: "" }) });
assert.equal(deferred.status, "deferred");
assert(!JSON.stringify(JSON.parse(fs.readFileSync(path.join(root, policy.domains.hyperframesRegistry.inventoryFile), "utf8"))).includes("fixture-private-value"), "transport diagnostics are redacted before persistence");
assert.deepEqual(fs.readFileSync(indexFile), lastSuccessfulIndex, "a typed transport defer leaves the last catalog index byte-for-byte intact");
assert.equal(inspectHyperFramesRegistryWatch({ root, now: new Date("2026-09-25T14:00:00Z"), policy }).fresh, true, "typed six-hour cooldown prevents a startup retry loop");
assert.throws(() => checkHyperFramesRegistry({ root, now: new Date(), policy: { domains: { hyperframesRegistry: { ...policy.domains.hyperframesRegistry, pinnedVersion: "0.8.74" } } }, runHyperFrames: invoke }), /pin 0.8.67/);

removeTempDirSafe(root);
console.log("test_hyperframes_registry_watch: PASS (pinned catalog diff, review-only additions, idempotence, removals, typed network defer)");
