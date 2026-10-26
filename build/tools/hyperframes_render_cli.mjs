#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderHyperFramesGpu } from "./lib/hyperframes_render_wrapper.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function parseArgs(argv) {
  const values = {};
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--gpu") { values.gpu = true; continue; }
    if (!["--project", "--output", "--fps", "--quality"].includes(key) || !argv[index + 1] || argv[index + 1].startsWith("--")) {
      throw new Error("usage: hyperframes_render_cli.mjs --project <dir> --output <file> --fps <rate> --quality <tier> --gpu");
    }
    values[key.slice(2)] = argv[++index];
  }
  if (!values.project || !values.output || !values.fps || !values.quality || values.gpu !== true) {
    throw new Error("project, output, fps, quality, and --gpu are required");
  }
  if (!Number.isFinite(Number(values.fps)) || Number(values.fps) < 1 || Number(values.fps) > 60) throw new Error("fps must be between one and sixty");
  return values;
}

try {
  const args = parseArgs(process.argv.slice(2));
  const result = renderHyperFramesGpu({
    root: ROOT,
    projectDir: path.resolve(ROOT, args.project),
    outputFile: path.resolve(ROOT, args.output),
    fps: Number(args.fps), quality: args.quality, timeoutMs: 3_500_000,
  });
  process.stdout.write(`${JSON.stringify({...result, gpu: true})}\n`);
} catch (error) {
  process.stderr.write(`hyperframes-render-cli: ${String(error.message || error).replace(/[\r\n]+/g, " ").slice(0, 4000)}\n`);
  process.exitCode = 1;
}
