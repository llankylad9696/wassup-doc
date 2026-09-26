#!/usr/bin/env node
// Thin gated writer. Semantic projection lives in lib/legacy_data_serializer.mjs for model-free tests.
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import crypto from "node:crypto";
import { loadRenderContract, readRenderInput } from "./lib/render_input.mjs";
import { serializeLegacyDataModule } from "./lib/legacy_data_serializer.mjs";
import {flagValue, readJson, renameWithRetry} from "./lib/files.mjs";
const ROOT = process.cwd();
const args = process.argv.slice(2);
const value = (flag, fallback) => flagValue(args,flag,fallback);
verifyGateIntegrity("serialize-data-module");
const policy = readJson(path.join(ROOT, "build/config/storyboard_intelligence.json")).editorialScenes;
const contract = loadRenderContract(ROOT, policy.contractFile);
const input = path.resolve(ROOT, value("--input", "build/render_input.json"));
const output = path.resolve(ROOT, value("--out", "build/data.mjs"));
try {
  const body = serializeLegacyDataModule({ doc: readRenderInput(input), contract, policy });
  fs.mkdirSync(path.dirname(output), { recursive: true });
  const tmp = `${output}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, body);
  renameWithRetry(tmp, output, {removeSourceOnFailure: true});
  console.log(`serialize_data_module: wrote ${path.relative(ROOT, output).replaceAll("\\", "/")}`);
} catch (error) {
  console.error(`serialize_data_module: ${error.message}`);
  process.exit(1);
}
