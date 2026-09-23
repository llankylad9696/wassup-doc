#!/usr/bin/env node
import { enhanceStillSync } from "./lib/media_enhance.mjs";
const args = process.argv.slice(2), value = (flag, fallback = null) => { const index = args.indexOf(flag); return index >= 0 ? args[index + 1] : fallback; }, input = value("--input");
if (!input) { console.error("usage: node build/tools/media_enhance.mjs --input FILE --ratio N [--target-width N --target-height N --kind image]"); process.exit(1); }
try {
  const result = enhanceStillSync({ sourceFile: input, sourceWidth: Number(value("--source-width", 0)), sourceHeight: Number(value("--source-height", 0)), targetWidth: Number(value("--target-width", 0)), targetHeight: Number(value("--target-height", 0)), upscaleRatio: Number(value("--ratio", 0)), mediaKind: value("--kind", "image"), generated: args.includes("--generated"), blackAndWhite: args.includes("--black-and-white"), outputFile: value("--output") });
  console.log(JSON.stringify(result, null, 2)); if (["unavailable", "rejected", "outside-supported-range"].includes(result.status)) process.exitCode = 2;
} catch (error) { console.error(JSON.stringify({ ok: false, code: error.code || "MEDIA_ENHANCE_FAILED", message: error.message, details: error.details || {} }, null, 2)); process.exitCode = 1; }
