import test, {after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {validateP10Enhancement} from "./lib/p_stage_gates/P10.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

// W518: P10's gate validates the W513 media-enhancement outputs that P11 renders from.

const hex = value => crypto.createHash("sha256").update(String(value)).digest("hex");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "w518-p10-gate-"));
after(() => removeTempDirSafe(root));
const EPISODE = "EP901", RUN = `run-v1-${hex("run")}`;
const context = {root, episode: EPISODE, runId: RUN};
const derivativePath = `build/runtime/pipeline/${EPISODE}/media-enhancement/derivatives/a1.png`;
fs.mkdirSync(path.dirname(path.join(root, derivativePath)), {recursive: true});
fs.writeFileSync(path.join(root, derivativePath), "enhanced-bytes");
const DERIVED = hex("enhanced-bytes");

const asset = (assetId, overrides = {}) => ({assetId, candidateId: `cand-${assetId}`, kind: "image", path: `media/${assetId}.png`, sourceHash: hex(assetId), rightsReceiptHash: hex(`rights-${assetId}`),
  recipe: {providerId: "wikimedia", sourceUrl: null, providerItemId: assetId, contractHash: hex("contract"), parametersHash: hex("params")}, geometry: {width: 1920, height: 1080},
  probeHash: hex(`probe-${assetId}`), lifetime: "render-intermediate", inputHashes: {}, ...overrides});
const row = (overrides = {}) => ({assetId: "a1", candidateId: "cand-a1", kind: "image", sourcePath: "media/a1.png", sourceSha256: hex("a1"), recipe: {}, recipeHash: hex("recipe"),
  before: {width: 1280, height: 720}, after: {width: 1920, height: 1080}, crop: {detected: false, bars: {}, rect: null}, overlayFindings: [], archivalRestoration: false, evidentiary: false,
  generated: false, upscale: null, disclosureFlags: [], replacementRequired: false, replacementReason: null, derivativePath, derivativeSha256: DERIVED, reused: false, probeCached: false,
  rights: {receiptHash: hex("rights-a1"), carriedFromOriginal: true}, ...overrides});
const fixture = ({rows = [row()], assets = [asset("a1", {path: derivativePath, sourceHash: DERIVED}), asset("a2")]} = {}) => {
  const provenance = {schemaVersion: "MediaEnhancementV1", episodeId: EPISODE, runId: RUN, policyHash: hex("policy"), poolLimit: 1, rows};
  const enhanced = {schemaVersion: "AssetMaterializationManifestV1", episodeId: EPISODE, runId: RUN, assets};
  const input = {assetManifestHash: crypto.createHash("sha256").update(`${JSON.stringify(assets, null, 2)}\n`).digest("hex")};
  return {provenance, enhanced, input};
};

test("a bound, byte-exact enhancement passes", () => {
  assert.deepEqual(validateP10Enhancement({context, ...fixture()}), []);
  assert.deepEqual(validateP10Enhancement({context, ...fixture({rows: [], assets: [asset("a2")]})}), [], "no enhancement at all is valid");
});

test("missing roles, another run, a stale chapter binding and replacement rows fail", () => {
  const good = fixture();
  assert.ok(validateP10Enhancement({context, ...good, provenance: null}).some(e => /MediaEnhancementV1 missing/.test(e)));
  assert.ok(validateP10Enhancement({context, ...good, enhanced: null}).some(e => /AssetMaterializationManifestV1 missing/.test(e)));
  assert.ok(validateP10Enhancement({context, ...good, provenance: {...good.provenance, runId: `run-v1-${hex("other")}`}}).some(e => /another episode or run/.test(e)));
  assert.ok(validateP10Enhancement({context, ...good, input: {assetManifestHash: hex("stale")}}).some(e => /not bound to the published enhanced asset manifest/.test(e)));
  assert.ok(validateP10Enhancement({context, ...fixture({rows: [row({replacementRequired: true, replacementReason: "broadcaster bug over the subject"})]})}).some(e => /still requires replacement/.test(e)));
});

test("an enhanced asset must point at its recorded, byte-identical derivative", () => {
  assert.ok(validateP10Enhancement({context, ...fixture({assets: [asset("a1"), asset("a2")]})}).some(e => /does not point at its recorded derivative/.test(e)));
  assert.ok(validateP10Enhancement({context, ...fixture({rows: [row({derivativeSha256: hex("other-bytes")})], assets: [asset("a1", {path: derivativePath, sourceHash: hex("other-bytes")}), asset("a2")]})})
    .some(e => /bytes differ from the provenance/.test(e)));
  const missing = "build/runtime/pipeline/EP901/media-enhancement/derivatives/gone.png";
  assert.ok(validateP10Enhancement({context, ...fixture({rows: [row({derivativePath: missing})], assets: [asset("a1", {path: missing, sourceHash: DERIVED}), asset("a2")]})})
    .some(e => /is unreadable/.test(e)));
});
