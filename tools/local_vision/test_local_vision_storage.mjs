#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  LOCAL_VISION_STATUS,
  LOCAL_VISION_STORAGE_MODE,
  buildLocalVisionProcessEnv,
  resolveLocalVisionStorage,
  withLocalVisionEnvironment,
} from "./local_vision_storage.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "local-vision-storage-"));
const preferredBase = path.join(root, "D-drive", "WassupDoc");
const fallbackBase = path.join(root, "fallback");
const originalEnv = {TEMP: process.env.TEMP, TMP: process.env.TMP, HF_HOME: process.env.HF_HOME, TORCH_HOME: process.env.TORCH_HOME};

try {
  const preferred = resolveLocalVisionStorage({
    preferredBase,
    driveRoot: path.join(root, "D-drive"),
    driveAvailable: true,
    fallbackBase,
    config: {
      preferred: {},
      fallback: {minimumFreeBytes: 1},
      heavyweight: {minimumFreeBytes: 1},
    },
  });
  assert.equal(preferred.storageMode, LOCAL_VISION_STORAGE_MODE.PREFERRED);
  assert.equal(preferred.status, LOCAL_VISION_STATUS.READY);
  assert.equal(preferred.capabilities.lightweightProcessing.available, true);
  assert.equal(preferred.capabilities.heavyweightModels.available, true);
  assert.equal(preferred.env.HF_HOME, path.join(preferredBase, "Models", "huggingface"));
  assert.equal(preferred.env.TORCH_HOME, path.join(preferredBase, "Models", "torch"));
  assert.equal(preferred.env.TEMP, path.join(preferredBase, "Scratch", "temp"));
  assert.equal(preferred.env.TMP, preferred.env.TEMP);
  for (const directory of [preferred.paths.models, preferred.paths.scratch, preferred.paths.cache, preferred.paths.huggingface, preferred.paths.torch, preferred.paths.temp]) {
    assert.equal(fs.existsSync(directory), true, `resolver creates ${directory}`);
  }
  assert.equal(process.env.TEMP, originalEnv.TEMP, "resolver does not mutate parent TEMP");
  assert.equal(process.env.TMP, originalEnv.TMP, "resolver does not mutate parent TMP");

  const childEnv = buildLocalVisionProcessEnv(preferred, {EXAMPLE: "keep", TEMP: "old", TMP: "old"});
  assert.equal(childEnv.EXAMPLE, "keep");
  assert.equal(childEnv.TEMP, preferred.env.TEMP);
  assert.equal(childEnv.TMP, preferred.env.TMP);
  assert.equal(process.env.TEMP, originalEnv.TEMP, "building child env does not mutate parent TEMP");

  let seenEnv;
  await withLocalVisionEnvironment(preferred, (env) => {
    seenEnv = env;
    return "ok";
  });
  assert.equal(seenEnv.TEMP, preferred.env.TEMP);
  assert.equal(process.env.TEMP, originalEnv.TEMP, "scoped callback does not mutate parent TEMP");

  const noDrive = resolveLocalVisionStorage({
    preferredBase: path.join(root, "missing-D", "WassupDoc"),
    driveRoot: path.join(root, "missing-D"),
    driveAvailable: false,
    fallbackBase,
    config: {
      preferred: {},
      fallback: {minimumFreeBytes: Number.MAX_SAFE_INTEGER},
      heavyweight: {minimumFreeBytes: 1},
    },
  });
  assert.equal(noDrive.drive.available, false);
  assert.equal(noDrive.capabilities.heavyweightModels.available, false, "D absent always disables heavyweight models");
  assert.equal(noDrive.capabilities.heavyweightModels.reason, "preferred-drive-unavailable");
  assert.equal(noDrive.capabilities.modelDownloads.allowed, false);
  assert.equal(noDrive.storageMode, LOCAL_VISION_STORAGE_MODE.NONE, "no safe fallback means no storage selection");
  assert.equal(noDrive.status, LOCAL_VISION_STATUS.UNAVAILABLE);
  assert.equal(process.env.TEMP, originalEnv.TEMP, "D-absent resolution does not mutate parent TEMP");

  const fallback = resolveLocalVisionStorage({
    preferredBase: path.join(root, "missing-D-2", "WassupDoc"),
    driveRoot: path.join(root, "missing-D-2"),
    driveAvailable: false,
    fallbackBase: path.join(root, "fallback-ready"),
    config: {
      preferred: {},
      fallback: {minimumFreeBytes: 1},
      heavyweight: {minimumFreeBytes: 1},
    },
  });
  assert.equal(fallback.storageMode, LOCAL_VISION_STORAGE_MODE.FALLBACK);
  assert.equal(fallback.status, LOCAL_VISION_STATUS.DEGRADED);
  assert.equal(fallback.capabilities.lightweightProcessing.available, true);
  assert.equal(fallback.capabilities.heavyweightModels.available, false);
  assert.match(fallback.warnings.join("\n"), /heavyweight local vision is unavailable/);
  assert.equal(fallback.env.TEMP, path.join(root, "fallback-ready", "Scratch", "temp"));
  assert.equal(fs.existsSync(fallback.env.TEMP), true);

  console.log("test_local_vision_storage: PASS (preferred drive, safe fallback, typed capacity, process-scoped env)");
} finally {
  for (const [name, value] of Object.entries(originalEnv)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  fs.rmSync(root, {recursive: true, force: true});
}
