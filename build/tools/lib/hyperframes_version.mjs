import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENGINE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const PACKAGE = JSON.parse(fs.readFileSync(path.join(ENGINE_ROOT, "package.json"), "utf8"));
export const HYPERFRAMES_VERSION = PACKAGE.devDependencies?.hyperframes || PACKAGE.dependencies?.hyperframes;

if (!/^\d+\.\d+\.\d+$/.test(HYPERFRAMES_VERSION || "")) {
  throw new Error("hyperframes-version: package.json must pin HyperFrames to an exact semantic version");
}
