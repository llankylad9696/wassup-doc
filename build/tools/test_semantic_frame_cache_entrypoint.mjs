#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const wrapperPath = path.join(root, "build", "tools", "audit_semantic_frames.mjs");
const corePath = path.join(root, "build", "tools", "audit_semantic_frames_core.mjs");
const wrapper = fs.readFileSync(wrapperPath, "utf8");
const core = fs.readFileSync(corePath);
const coreText = core.toString("utf8");
const coreBlobSha = crypto.createHash("sha1").update(Buffer.from(`blob ${core.length}\0`)).update(core).digest("hex");
const declared = /CORE_GIT_BLOB_SHA\s*=\s*"([a-f0-9]{40})"/.exec(wrapper)?.[1];

assert.equal(declared, coreBlobSha, "protected wrapper must hash-bind the exact legacy extraction/verifier core");
assert.match(wrapper, /verifyGateIntegrity\("audit_semantic_frames\.mjs"\)/, "cache entrypoint remains protected by the hardcoded gate");
assert.match(wrapper, /exactCacheHit\(\)/, "cache check runs before extraction");
assert.match(wrapper, /schemaVersion:\s*3/, "newly extracted sheets are upgraded to the cache-bound schema");
assert.match(wrapper, /chapterRenderSha256/, "frame cache is bound to rendered chapter bytes");
assert.match(wrapper, /argv\.includes\("--verify"\)[\s\S]{0,520}if\s*\(!exactCacheHit\(\)\)/, "S27 verify must reject a review sheet whose current render/extraction lineage no longer matches the sealed schema-v3 frame identity");
assert.match(wrapper, /review sheet bytes preserved/, "cache hit preserves the review sheet hash and mtime");
assert.match(wrapper, /currentChapters\(ROOT,\s*EP\)/, "schema-v3 augmentation must resolve CHAPTERS through the canonical generated-data parser");
assert.match(coreText, /currentChapters\(ROOT,\s*EP\)/, "semantic extraction must resolve CHAPTERS through the canonical generated-data parser");
assert.doesNotMatch(wrapper, /matchAll\(\/id:\\s\*/, "schema-v3 augmentation must not retain the legacy id/start/end CHAPTERS regex");
assert.doesNotMatch(coreText, /matchAll\(\/id:\\s\*/, "semantic extraction must not retain the legacy id/start/end CHAPTERS regex");
assert.doesNotMatch(wrapper, /provider|fetch\(|runLlmTask/, "frame reuse never opens a provider or network path");

console.log("semantic frame cache entrypoint: PASS");
