#!/usr/bin/env node
// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — treatment media output follows the current CLI grading attribute contract.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import sharp from "sharp";
import { classifyLifetime, consumeThenEvict, loadDiskBudgetConfig } from "./lib/disk_budget.mjs";
import { classifyStillTreatment, prepareImageTreatmentEvidence, validateImageTreatmentBinding } from "./lib/image_treatment.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const repo = path.resolve(import.meta.dirname, "../..");
const root = makeTestTempDir("image-treatment-");
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const putJson = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`); };
const mkdir = relative => fs.mkdirSync(path.join(root, relative), { recursive: true });
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = buffer => { let c = 0xffffffff; for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const pngChunk = (type, data) => { const tag = Buffer.from(type), length = Buffer.alloc(4), crc = Buffer.alloc(4); length.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([tag, data]))); return Buffer.concat([length, tag, data, crc]); };
const write16BitGrayPng = (file, width, height) => {
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 16; header[9] = 0;
  const rows = Buffer.alloc(height * (1 + width * 2));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) rows.writeUInt16BE(10000 + Math.round(50000 * x / Math.max(1, width - 1)), y * (1 + width * 2) + 1 + x * 2);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk("IHDR", header), pngChunk("IDAT", zlib.deflateSync(rows)), pngChunk("IEND", Buffer.alloc(0))]));
};

try {
  for (const relative of ["build/config", "build/storyboard", "assets/history", "videos/EP900/build"]) mkdir(relative);
  fs.copyFileSync(path.join(repo, "build/config/image_treatment_policy.json"), path.join(root, "build/config/image_treatment_policy.json"));
  fs.copyFileSync(path.join(repo, "build/config/disk_budget.json"), path.join(root, "build/config/disk_budget.json"));
  putJson(path.join(root, "build/media_plan.json"), { schemaVersion: 3, episode: "EP900", items: [] });
  mkdir("build/runtime/tools");
  fs.writeFileSync(path.join(root, "build/runtime/tools/depth-anything-v2-small.onnx"), "mock model bytes");

  const source = path.join(root, "assets/history/subject.jpg");
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#4b6f8a" } }).jpeg().toFile(source);
  const evidenceSource = path.join(root, "assets/history/document.jpg");
  await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#f4f1e8" } }).jpeg().toFile(evidenceSource);
  const lowSource = path.join(root, "assets/history/low.jpg");
  await sharp({ create: { width: 320, height: 240, channels: 3, background: "#596575" } }).jpeg().toFile(lowSource);
  const evidencePreimage = sha(evidenceSource), calls = [];
  const allocations = [
    { allocationId: "hero-still", beatId: "beat-1", terminalItem: "hero", status: "ready", selectedMediaType: "image", selectedFile: "assets/history/subject.jpg", timelineStartSec: 0 },
    { allocationId: "source-document", beatId: "beat-2", terminalItem: "document", status: "ready", selectedMediaType: "image", selectedFile: "assets/history/document.jpg", timelineStartSec: 6 },
    { allocationId: "small-still", beatId: "beat-3", terminalItem: "low", status: "ready", selectedMediaType: "image", selectedFile: "assets/history/low.jpg", timelineStartSec: 12 },
  ];
  const planItems = [
    { name: "hero", sourceIds: ["source-hero"], intendedUse: "hero portrait of a single person" },
    { name: "document", sourceIds: ["source-document"], intendedUse: "show the exact archival source document as evidence" },
    { name: "low", sourceIds: ["source-low"], intendedUse: "wide scenic still" },
  ];
  const manifestEntries = [
    { file: allocations[0].selectedFile, license: "CC BY 4.0", title: "Reviewed portrait source", recordUrl: "https://example.test/portrait", actualMedia: { kind: "image" } },
    { file: allocations[1].selectedFile, license: "CC BY 4.0", title: "Archival record scan", actualMedia: { kind: "document" } },
    { file: allocations[2].selectedFile, license: "CC BY 4.0", title: "Low resolution source", actualMedia: { kind: "image" } },
  ];
  assert.equal(classifyStillTreatment({ allocation: allocations[0], item: planItems[0], manifestEntry: { license: "CC BY-ND 4.0" }, metadata: { width: 1200, height: 800 }, policy: JSON.parse(fs.readFileSync(path.join(root, "build/config/image_treatment_policy.json"), "utf8")) }).eligible, false, "no-derivatives license blocks treatment generation");
  const cutout = async ({ sourceFile, outputFile }) => {
    calls.push(sourceFile);
    fs.mkdirSync(path.dirname(path.join(root, outputFile)), { recursive: true });
    const maskSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><circle cx="600" cy="400" r="270" fill="white"/></svg>');
    const mask = await sharp(maskSvg).blur(1).png().toBuffer();
    await sharp(path.join(root, sourceFile)).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png().toFile(path.join(root, outputFile));
    return { status: "fixture-local-cutout" };
  };
  const depthMap = async ({ renderWidth, renderHeight, outputFile, suggestionFile, sourceFile }) => {
    write16BitGrayPng(outputFile, renderWidth, renderHeight);
    putJson(suggestionFile, { sourceFile, bitDepth: 16, retention: { lifetimeClass: "render-intermediate", evictAfter: "S30-project-close" } });
    return { runtimeMs: 4 };
  };
  const evidence = await prepareImageTreatmentEvidence({ root, episode: "EP900", allocations, planItems, manifestEntries, policy: JSON.parse(fs.readFileSync(path.join(root, "build/config/image_treatment_policy.json"), "utf8")), cutout, depthMap });
  assert.equal(calls.length, 1, "only a rights-cleared, high-resolution, non-evidence still enters cutout generation");
  assert.equal(allocations[0].imageTreatment.availability.cutout, true, JSON.stringify(evidence.records.find(row => row.allocationId === "hero-still")));
  assert.equal(allocations[0].imageTreatment.availability.parallax25d, true);
  assert.equal(allocations[0].imageTreatment.availability.depthDriven, true, JSON.stringify(evidence.records.find(row => row.allocationId === "hero-still")));
  assert.equal(allocations[1].imageTreatment.availability.parallax25d, false, "document evidence stays unchanged");
  assert.equal(allocations[2].imageTreatment.availability.parallax25d, false, "low-resolution source is ineligible");
  assert.equal(sha(evidenceSource), evidencePreimage, "evidence source bytes are not modified");
  const evidenceDoc = JSON.parse(fs.readFileSync(path.join(root, evidence.file), "utf8"));
  const heroRecord = evidenceDoc.items.find(row => row.allocationId === "hero-still");
  assert.equal(heroRecord.cutout.quality.passed, true);
  assert.equal(heroRecord.cutout.quality.hasAlpha, true, "cutout is decoded as a genuine RGBA/alpha PNG");
  assert.equal(heroRecord.cutout.quality.channels, 4, "cutout pixels decode as RGBA");
  assert.equal(heroRecord.depthMap.status, "verified", "16-bit depth map passed geometry and pixel-depth checks");

  const layer = allocations[0].imageTreatment;
  const storyboardMedia = {
    allocationId: "hero-still", file: allocations[0].selectedFile, mediaType: "image", motionTreatment: "parallax-2.5d",
    foregroundFile: layer.foregroundFile, foregroundSha256: layer.foregroundSha256,
    imageTreatmentEvidence: { ...layer.evidence, allocationId: "hero-still" },
  };
  assert.deepEqual(validateImageTreatmentBinding({ root, episode: "EP900", media: storyboardMedia }), [], "parallax binds a real evidence-recorded foreground layer");
  assert.ok(validateImageTreatmentBinding({ root, episode: "EP900", media: { ...storyboardMedia, foregroundFile: "videos/EP900/build/fake.png" } }).length, "parallax cannot be selected with a missing or forged layer");
  const depthMedia = {
    ...storyboardMedia,
    treatmentId: "camera-rig-depth-stack",
    treatmentParams: {
      source: layer.sourceBinding,
      imageFile: storyboardMedia.file,
      depthMap: { file: layer.depthFile, sha256: layer.depthSha256, maskConfidence: 0.9 },
      foregroundFile: layer.foregroundFile,
      foregroundSha256: layer.foregroundSha256,
    },
  };
  assert.deepEqual(validateImageTreatmentBinding({ root, episode: "EP900", media: depthMedia }), [], "depth treatment binds the matching source, cutout and 16-bit depth map");
  assert.ok(validateImageTreatmentBinding({ root, episode: "EP900", media: { ...depthMedia, treatmentParams: { ...depthMedia.treatmentParams, depthMap: { file: layer.depthFile, sha256: "0".repeat(64), maskConfidence: 0.9 } } } }).length, "depth catalog parameters cannot invent a layer hash");

  const foregroundAbsolute = path.join(root, layer.foregroundFile);
  assert.equal(classifyLifetime(foregroundAbsolute, { root, config: loadDiskBudgetConfig(root) }).class, "render-intermediate");
  const purge = consumeThenEvict({ root, config: loadDiskBudgetConfig(root), lifetime: "render-intermediate", episode: "EP900", stage: "S30-project-close" });
  assert.equal(purge.ok, false, "W571: an unconfirmed episode's render intermediates are not purged");
  assert.equal(fs.existsSync(foregroundAbsolute), true, "W571: S30 keeps the generated cutout until the user confirms safe to clear");
  assert.equal(fs.existsSync(path.join(root, evidence.file)), true, "durable treatment evidence remains after media eviction");
  console.log("test_image_treatment: PASS (eligibility, rights, RGBA/edge QA, bound parallax/depth, and S30 render-intermediate purge)");
} finally {
  removeTempDirSafe(root);
}
