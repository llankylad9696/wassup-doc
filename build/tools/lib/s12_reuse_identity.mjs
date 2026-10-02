import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {hashCanonical} from "./media_flow_identity.mjs";

const S12_OUTPUT_FILES = Object.freeze([
  "build/tools/lib/media_pool_adapter.mjs",
  "build/tools/fetch_history_media.mjs",
  "build/config/provider_capabilities.json",
]);

function fileSha256(file) {
  const hash = crypto.createHash("sha256");
  hash.update(fs.readFileSync(file));
  return hash.digest("hex");
}

/** Hash the narrow engine surface that determines S12 pool output and reuse. */
export function computeS12ReuseIdentity(root = process.cwd()) {
  const engineRoot = path.resolve(root);
  const files = Object.fromEntries(S12_OUTPUT_FILES.map(relative => {
    const absolute = path.join(engineRoot, relative);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw new Error(`S12 reuse identity source is missing: ${relative}`);
    return [relative, fileSha256(absolute)];
  }));
  return hashCanonical({schemaVersion: 1, files});
}

export const S12_OUTPUT_FILES_FOR_IDENTITY = S12_OUTPUT_FILES;
