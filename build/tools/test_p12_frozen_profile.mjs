import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {readFrozenChannelProfile, configuredThumbnailImageModels} from "./lib/p12_delivery_supplier.mjs";

const sha = bytes => `sha256:${crypto.createHash("sha256").update(bytes).digest("hex")}`;
function fixture() {
  const root = makeTestTempDir("p12-frozen-profile-"), relative = "build/intelligence/channel_profile.json", bytes = JSON.stringify({niche_id: "fixture-niche", locale: "en-GB"});
  fs.mkdirSync(path.join(root, "build/intelligence"), {recursive: true}); fs.writeFileSync(path.join(root, relative), bytes);
  return {root, relative, context: {root, runConfig: {inputHashes: {[relative]: sha(bytes)}}}};
}

test("P12 reads the channel profile only through the P00-frozen hash", () => {
  const {root, relative, context} = fixture();
  try {
    assert.equal(readFrozenChannelProfile(context).profile.niche_id, "fixture-niche");
    assert.throws(() => readFrozenChannelProfile({root, runConfig: {inputHashes: {}}}), error => error.code === "MISSING_FIELD");
    fs.writeFileSync(path.join(root, relative), JSON.stringify({niche_id: "edited-after-p00"}));
    assert.throws(() => readFrozenChannelProfile(context), error => error.code === "STALE_CHECKPOINT");
  } finally { removeTempDirSafe(root); }
});

test("thumbnail image models come from the configured codex-in-house route", () => {
  const {root} = fixture();
  try {
    assert.throws(() => configuredThumbnailImageModels(root), error => error.code === "MISSING_FIELD");
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/generated_image_profile.json"), JSON.stringify({routes: {"codex-in-house": {models: ["fixture-image-model"]}}}));
    assert.deepEqual(configuredThumbnailImageModels(root), ["fixture-image-model"]);
    const writer = fs.readFileSync(new URL("./lib/p12_delivery_writer.mjs", import.meta.url), "utf8");
    assert.equal(/gpt-image-2"/.test(writer), false, "the writer never hard-codes an image model");
    assert.equal(/logos|watermark/i.test(writer), false, "generation packets carry no logo/watermark negative constraints");
  } finally { removeTempDirSafe(root); }
});
