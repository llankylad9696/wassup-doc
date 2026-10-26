// One identity for HyperFrames catalog qualification records, shared by the qualifier (W751a) and the P07/P08 selector (W751b).
// W751a collection 2026-10-26: the two kept separate "implementationHash" definitions (qualifier code files vs the item's own
// fileHashes), so no record could ever match and production would have selected zero catalog items. A record is current when
// its itemHash equals the indexed item (the item's files are inside itemHash) and its implementationHash equals this hash of the
// qualifier implementation at the reading root.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const CATALOG_QUALIFIER_IMPLEMENTATION_FILES = Object.freeze([
  "build/tools/build_catalog_index.mjs",
  "build/tools/qualify_catalog_items.mjs",
  "build/tools/lib/catalog_item_qualification.mjs",
  "build/tools/lib/catalog_mount_harness.mjs",
  "build/tools/lib/catalog_visual_review.mjs",
  "build/tools/lib/hyperframes_catalog.mjs",
  "build/tools/lib/generic_catalog_emission.mjs",
  "build/tools/lib/hyperframes_render_wrapper.mjs",
  "build/tools/lib/hyperframes_binaries.mjs",
  "build/tools/lib/catalog_qualification_identity.mjs",
]);

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

const EXECUTED_PACKAGE_LOCK_KEY_PATTERNS = Object.freeze([
  /^node_modules\/hyperframes(?:\/node_modules\/.+)?$/,
  /^node_modules\/@hyperframes\/[^/]+(?:\/node_modules\/.+)?$/,
  /^node_modules\/gsap(?:\/node_modules\/.+)?$/,
  /^node_modules\/sharp(?:\/node_modules\/.+)?$/,
  /^node_modules\/ffmpeg-static(?:\/node_modules\/.+)?$/,
]);

export function catalogQualifierImplementationFiles(root = process.cwd()) {
  // LF-normalized like the gate hashes, so an engine checkout (LF) and a channel or worktree checkout (CRLF) agree.
  return CATALOG_QUALIFIER_IMPLEMENTATION_FILES.map(relative => ({path: relative,
    sha256: sha256(fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n"))}));
}

/** Exact installed package identities for the tools that run or validate catalog fixtures. */
export function catalogQualifierPackageLockEntries(root = process.cwd()) {
  const file = path.join(root, "package-lock.json");
  let lock;
  try { lock = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { throw new Error("catalog qualification requires a readable package-lock.json"); }
  if (!lock?.packages || typeof lock.packages !== "object" || Array.isArray(lock.packages)) {
    throw new Error("catalog qualification requires the package-lock.json packages map");
  }
  const entries = Object.keys(lock.packages)
    .filter(key => EXECUTED_PACKAGE_LOCK_KEY_PATTERNS.some(pattern => pattern.test(key)))
    .sort()
    .map(key => {
      const row = lock.packages[key];
      const version = typeof row?.version === "string" ? row.version : "";
      const integrity = typeof row?.integrity === "string" ? row.integrity : "";
      if (!version || !integrity) throw new Error(`catalog qualification lock entry is incomplete: ${key}`);
      return {key, version, integrity};
    });
  if (!entries.some(row => row.key === "node_modules/hyperframes")) {
    throw new Error("catalog qualification package-lock.json has no node_modules/hyperframes entry");
  }
  return entries;
}

export function catalogQualifierImplementationHash(root = process.cwd()) {
  return sha256(JSON.stringify({
    files: catalogQualifierImplementationFiles(root),
    packageLockEntries: catalogQualifierPackageLockEntries(root),
  }));
}

/** True only when the record is a current PASS for this indexed item under the given qualifier implementation hash. */
export function catalogQualificationIsCurrent(record, item, implementationHash) {
  return Boolean(record && item && typeof implementationHash === "string" && implementationHash.length === 64
    && record.status === "PASS" && record.itemHash === item.itemHash && record.implementationHash === implementationHash);
}
