import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import {claimWorkOrder, loadWorkOrderStore, reconcileWorkOrders} from "./lib/work_orders.mjs";
import {assertAlphaPreserved, assertTransparentRaster, inspectDecodedAlpha, loadTransparentImagePolicy, transparentArtifactCss, transparentImageContract, transparentManifestFields} from "./lib/image_artifacts.mjs";
import {TRANSPARENT_IMAGE_WORK_ORDER_TYPE, completeTransparentImageWorkOrder, syncTransparentImageWorkOrders, transparentImageWorkOrderPlan} from "./lib/image_work_orders.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("transparent-image-artifacts-");
const testEpisode = ["EP", "742"].join("");
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
};
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const raw = Buffer.alloc(64 * 64 * 4);
for (let y = 12; y < 52; y += 1) for (let x = 12; x < 52; x += 1) {
  const offset = (y * 64 + x) * 4;
  raw[offset] = 245; raw[offset + 1] = 197; raw[offset + 2] = 108; raw[offset + 3] = 255;
}
const realFile = path.join(root, "real-alpha.png");
await sharp(raw, {raw: {width: 64, height: 64, channels: 4}}).png().toFile(realFile);
const contract = transparentImageContract({artifactContract: {kind: "transparent-image", minimumLongEdge: 1, minimumShortEdge: 1}}, loadTransparentImagePolicy());
const before = await assertTransparentRaster(realFile, contract);
assert.equal(before.hasAlpha, true, "real transparent probe must decode an alpha channel");
assert(before.transparentFraction > 0, "real transparent probe must contain fully transparent pixels");
assert(before.opaqueFraction > 0, "real transparent probe must contain an opaque subject");

const copiedFile = path.join(root, `assets/generated/images/${testEpisode}_cutout.png`);
fs.mkdirSync(path.dirname(copiedFile), {recursive: true});
fs.copyFileSync(realFile, copiedFile);
const after = await assertTransparentRaster(copiedFile, contract);
assertAlphaPreserved(before, after);
assert.equal(transparentManifestFields(after, contract).compositorContract.preservesAlpha, true, "manifest must declare native alpha preservation");

const checkerboard = Buffer.alloc(16 * 16 * 4);
for (let index = 0; index < 16 * 16; index += 1) {
  const offset = index * 4, dark = (index + Math.floor(index / 16)) % 2 === 0;
  checkerboard[offset] = dark ? 30 : 220; checkerboard[offset + 1] = dark ? 30 : 220; checkerboard[offset + 2] = dark ? 30 : 220; checkerboard[offset + 3] = 255;
}
const fakeFile = path.join(root, "checkerboard.png");
await sharp(checkerboard, {raw: {width: 16, height: 16, channels: 4}}).png().toFile(fakeFile);
const fakeInspection = await inspectDecodedAlpha(fakeFile, contract);
assert.equal(fakeInspection.ok, false, "an opaque visual checkerboard must not satisfy the alpha contract");
assert(fakeInspection.errors.some(error => /real transparency|alpha channel/i.test(error)), "fake transparency must have a typed alpha failure");
await assert.rejects(() => assertTransparentRaster(fakeFile, contract), /TRANSPARENT_IMAGE_ARTIFACT_REFUSED/);

const css = transparentArtifactCss("assets/cutouts/float's.png");
assert.match(css, /background-image:url/);
assert.match(css, /background-color:transparent/);
assert.match(css, /background-size:contain/);
const compositorSource = fs.readFileSync(path.resolve(process.cwd(), "build/gen.mjs"), "utf8");
assert.match(compositorSource, /transparentArtifactCss/);
assert.match(compositorSource, /transparentStoryArtifact/);
assert.match(compositorSource, /const artifactContract = transparent \?/);
const workerPolicy = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), "build/config/worker_orchestration.json"), "utf8"));
assert(workerPolicy.workOrders.types.includes(TRANSPARENT_IMAGE_WORK_ORDER_TYPE), "worker policy must declare the durable transparent-image work-order type");
assert.deepEqual(workerPolicy.taskTypes["transparent-image-generation"], {deterministicFirst: true, parallel: false, resourceClass: "image-generation", requiresCapabilities: ["image-generation", "transparent-alpha"]}, "worker policy must route transparent generation through the image-generation capability");

const packet = write("inputs/packet.json", {schemaVersion: 1, artifactType: "transparent-image", episode: testEpisode, beatId: "cutout"});
const evidence = write("evidence/alpha.json", {alphaSha256: after.alphaSha256});
const plan = transparentImageWorkOrderPlan({
  root,
  episode: testEpisode,
  jobId: "image-job",
  requests: [{packetFile: "inputs/packet.json", artifactFile: `assets/generated/images/${testEpisode}_cutout.png`, inputHashes: {"inputs/packet.json": sha(packet)}}],
});
assert.equal(plan.length, 1);
assert.equal(plan[0].type, TRANSPARENT_IMAGE_WORK_ORDER_TYPE);
assert.equal(plan[0].completionContract.decodedAlphaRequired, true);
assert.equal(plan[0].completionContract.preserveAlpha, true);
const store = syncTransparentImageWorkOrders({root, episode: testEpisode, jobId: "image-job", requests: [{packetFile: "inputs/packet.json", artifactFile: `assets/generated/images/${testEpisode}_cutout.png`, inputHashes: {"inputs/packet.json": sha(packet)}}]});
const orderId = plan[0].id;
assert.equal(store.orders[orderId].status, "ready", "transparent image work order must be immediately ready");
claimWorkOrder({root, episode: testEpisode, jobId: "image-job", id: orderId, owner: "image-worker"});
await completeTransparentImageWorkOrder({root, episode: testEpisode, jobId: "image-job", id: orderId, owner: "image-worker", artifactFile: `assets/generated/images/${testEpisode}_cutout.png`, contract, result: {alphaSha256: after.alphaSha256}, evidence: ["evidence/alpha.json"]});
const reconciled = reconcileWorkOrders({root, episode: testEpisode, jobId: "image-job"});
assert.equal(reconciled.orders[orderId].status, "completed", "durable reconciliation must retain the typed artifact completion");
assert.equal(loadWorkOrderStore({root, episode: testEpisode, jobId: "image-job"}).orders[orderId].result.evidence[0].sha256, sha(evidence));

removeTempDirSafe(root);
console.log("test_transparent_image_artifacts: PASS (decoded alpha, checkerboard rejection, registration/compositor preservation, and durable typed work-order reconciliation)");
