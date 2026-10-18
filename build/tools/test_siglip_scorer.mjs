#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {EventEmitter} from "node:events";
import {fileURLToPath} from "node:url";
import {scoreImageText, siglipReady} from "./lib/siglip_scorer.mjs";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "siglip-scorer-"));
try {
  const modelDir = path.join(temp, "build", "runtime", "tools", "models", "siglip-base-patch16-224");
  const python = path.join(temp, "python.exe");
  fs.mkdirSync(modelDir, {recursive: true}); fs.writeFileSync(python, "python");
  const files = ["onnx/vision_model_quantized.onnx", "onnx/text_model_quantized.onnx", "tokenizer.json", "preprocessor_config.json", "config.json"];
  const records = files.map((relative, index) => {
    const target = path.join(modelDir, relative); fs.mkdirSync(path.dirname(target), {recursive: true}); fs.writeFileSync(target, `fixture-${index}`);
    return {path: relative, sha256: crypto.createHash("sha256").update(fs.readFileSync(target)).digest("hex")};
  });
  const configPath = path.join(temp, "build", "config", "local_vision_models.json");
  fs.mkdirSync(path.dirname(configPath), {recursive: true});
  fs.writeFileSync(configPath, JSON.stringify({schemaVersion: 1, files: records}));
  const oldPython = process.env.TQP_VENV_CV_PYTHON; process.env.TQP_VENV_CV_PYTHON = python;
  assert.equal(siglipReady(temp), true, "valid local model manifest is ready");
  fs.writeFileSync(path.join(modelDir, files[0]), "tampered");
  assert.equal(siglipReady(temp), false, "readiness false when a model file hash differs");
  fs.writeFileSync(path.join(modelDir, files[0]), "fixture-0");

  let captured, payload;
  const fakeSpawn = (_command, argv, options) => {
    captured = {argv, options};
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = {end: value => { child.payload = value; }};
    child.stdin.end = value => { payload = value; };
    child.kill = () => {};
    queueMicrotask(() => { child.stdout.emit("data", '{"cos":[[0.8,0.1]]}'); child.emit("close", 0); });
    return child;
  };
  const scored = await scoreImageText({root: temp, images: ["one.jpg"], texts: ["match", "mismatch"], spawnImpl: fakeSpawn});
  assert.deepEqual(scored, {cos: [[0.8, 0.1]]});
  assert.deepEqual(JSON.parse(payload), {modelDir: path.resolve(temp, "build/runtime/tools/models/siglip-base-patch16-224"), images: [path.resolve(temp, "one.jpg")], texts: ["match", "mismatch"]});
  assert.equal(captured.options.shell, false, "scorer spawn disables shell execution");

  const failSpawn = () => { const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.stdin = {end() {}}; child.kill = () => {}; queueMicrotask(() => child.emit("close", 7)); return child; };
  await assert.rejects(scoreImageText({root: temp, images: ["one.jpg"], texts: ["query"], spawnImpl: failSpawn}), error => error.code === "SIGLIP_FAILED");
  fs.writeFileSync(path.join(modelDir, files[1]), "tampered");
  await assert.rejects(scoreImageText({root: temp, images: ["one.jpg"], texts: ["query"], spawnImpl: fakeSpawn}), error => error.code === "SIGLIP_UNAVAILABLE");
  if (oldPython === undefined) delete process.env.TQP_VENV_CV_PYTHON; else process.env.TQP_VENV_CV_PYTHON = oldPython;
  // local-vision-model-shadow-only: no production stage or library imports the scorer until a measured promotion.
  const toolsDir = path.dirname(fileURLToPath(import.meta.url));
  const productionFiles = [...fs.readdirSync(toolsDir).filter(name => /\.mjs$/.test(name) && !name.startsWith("test_")).map(name => path.join(toolsDir, name)),
    ...fs.readdirSync(path.join(toolsDir, "lib")).filter(name => /\.mjs$/.test(name) && name !== "siglip_scorer.mjs").map(name => path.join(toolsDir, "lib", name))];
  const importers = productionFiles.filter(file => /(?:from|import)\s*\(?\s*["'][^"']*siglip_scorer/.test(fs.readFileSync(file, "utf8")));
  assert.deepEqual(importers, [], "SigLIP scores decide nothing in production (shadow only)");
  // SigLIP was trained with fixed 64-token "max_length" padding; batch-longest padding degraded AUC 0.74 -> 0.65 (W649 benchmark).
  const scoreSource = fs.readFileSync(path.join(toolsDir, "siglip_score.py"), "utf8");
  assert.ok(scoreSource.includes("enable_padding(length=64, pad_id=1"), "SigLIP text is padded to the fixed 64-token length");
  console.log("test_siglip_scorer: PASS (job JSON, typed errors, shell false, hash readiness, shadow only, fixed padding)");
} finally { fs.rmSync(temp, {recursive: true, force: true}); }
