import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const executable = file => typeof file === "string" && file.length > 0 && fs.existsSync(file) && fs.statSync(file).isFile();

function packageTool(kind) {
  try {
    if (kind === "ffmpeg") {
      const value = require("ffmpeg-static");
      return typeof value === "string" ? value : value?.default;
    }
    const value = require("ffprobe-static");
    return value?.path || value?.default?.path;
  } catch { return null; }
}

export function resolveMediaTool(kind, env = process.env) {
  if (!['ffmpeg', 'ffprobe'].includes(kind)) throw new Error(`unknown media tool: ${kind}`);
  const overrideName = kind === "ffmpeg" ? "FFMPEG_PATH" : "FFPROBE_PATH", override = env[overrideName];
  if (override) {
    const absolute = path.resolve(override);
    if (!executable(absolute)) throw new Error(`${overrideName} does not name an existing file`);
    return { path: absolute, source: overrideName };
  }
  const packaged = packageTool(kind);
  if (executable(packaged)) return { path: packaged, source: `${kind}-static` };
  return { path: kind, source: "PATH" };
}
