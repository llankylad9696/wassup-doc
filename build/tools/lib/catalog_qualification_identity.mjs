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

export function catalogQualifierImplementationFiles(root = process.cwd()) {
  // LF-normalized like the gate hashes, so an engine checkout (LF) and a channel or worktree checkout (CRLF) agree.
  return CATALOG_QUALIFIER_IMPLEMENTATION_FILES.map(relative => ({path: relative,
    sha256: sha256(fs.readFileSync(path.join(root, relative), "utf8").replace(/\r\n/g, "\n"))}));
}

export function catalogQualifierImplementationHash(root = process.cwd()) {
  return sha256(JSON.stringify(catalogQualifierImplementationFiles(root)));
}

/** True only when the record is a current PASS for this indexed item under the given qualifier implementation hash. */
export function catalogQualificationIsCurrent(record, item, implementationHash) {
  return Boolean(record && item && typeof implementationHash === "string" && implementationHash.length === 64
    && record.status === "PASS" && record.itemHash === item.itemHash && record.implementationHash === implementationHash);
}
