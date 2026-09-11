// Deterministic contact-sheet observation packets for the visual review funnel.
//
// This is an AUTO producer only. It reads already-materialized review artifacts and returns a
// hash-bound layout/manifest for a cheap visual triage pass. It never calls a model, writes a
// ledger, chooses a candidate, or mutates pipeline/runtime state. A downstream reviewer may use
// the returned pages as observation input, but every beat still needs its own final intent-bound
// verdict before selection is allowed.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HEX64 = /^[a-f0-9]{64}$/i;
const MEDIA_TYPES = new Set(["image", "video", "audio"]);
const DEFAULTS = Object.freeze({
  columns: 4,
  maxTilesPerPage: 16,
  tileWidth: 320,
  tileHeight: 200,
  gap: 12,
  padding: 16,
  labelHeight: 28,
});

const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const stableJson = (value) => JSON.stringify(value);
const finiteInt = (value, fallback, min) => {
  const number = Number(value);
  return Number.isInteger(number) && number >= min ? number : fallback;
};

function insideRoot(rootDir, relativePath) {
  const root = path.resolve(rootDir || process.cwd());
  const raw = String(relativePath || "");
  const normalized = raw.replace(/\\/g, "/");
  const absolute = path.resolve(root, normalized);
  const relative = path.relative(root, absolute);
  if (relative === "" || (!relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative))) return absolute;
  throw new Error(`artifact path escapes review root: ${raw}`);
}

function artifactPath(item) {
  return item.artifactPath || item.localReviewMedia || item.localStrip || item.localWaveform || item.localPreview || null;
}

function normalizeArtifact(item, rootDir) {
  if (!item || typeof item !== "object") throw new Error("contact-sheet artifact entry must be an object");
  const mediaType = String(item.mediaType || "").trim().toLowerCase();
  if (!MEDIA_TYPES.has(mediaType)) throw new Error(`unsupported contact-sheet media type: ${mediaType || "(missing)"}`);
  const candidateId = String(item.candidateId ?? item.id ?? "").trim();
  if (!candidateId) throw new Error("contact-sheet artifact is missing candidateId");
  const relativePath = artifactPath(item);
  if (!relativePath) throw new Error(`contact-sheet artifact ${candidateId} is missing artifactPath`);
  const absolute = insideRoot(rootDir, relativePath);
  let stat;
  try { stat = fs.statSync(absolute); } catch (error) { throw new Error(`contact-sheet artifact ${candidateId} is missing: ${relativePath}`); }
  if (!stat.isFile() || stat.size <= 0) throw new Error(`contact-sheet artifact ${candidateId} is empty or not a file: ${relativePath}`);
  let actualSha256;
  try { actualSha256 = sha256(fs.readFileSync(absolute)); } catch (error) { throw new Error(`contact-sheet artifact ${candidateId} is unreadable: ${relativePath}`); }
  const expectedSha256 = String(item.artifactSha256 || item.reviewEvidence?.artifactSha256 || "").trim().toLowerCase();
  if (expectedSha256 && (!HEX64.test(expectedSha256) || expectedSha256 !== actualSha256)) {
    throw new Error(`contact-sheet artifact ${candidateId} hash mismatch: ${relativePath}`);
  }
  return {
    candidateId,
    allocationId: item.allocationId == null ? null : String(item.allocationId),
    beatId: item.beatId == null ? null : String(item.beatId),
    mediaType,
    artifactPath: path.relative(path.resolve(rootDir || process.cwd()), absolute).split(path.sep).join("/"),
    artifactSha256: actualSha256,
    bytes: stat.size,
  };
}

function compare(a, b) {
  return [a.mediaType, a.artifactSha256, a.artifactPath, a.candidateId, a.allocationId || "", a.beatId || ""]
    .map(String).join("\u0000").localeCompare([b.mediaType, b.artifactSha256, b.artifactPath, b.candidateId, b.allocationId || "", b.beatId || ""].map(String).join("\u0000"));
}

/**
 * Build an observation-only, deterministic contact-sheet layout.
 *
 * The input artifacts are expected to be already-created review images (video strips and audio
 * waveforms included). Raw video/audio is deliberately not opened here. Duplicate bytes are one
 * tile with stable aliases, so a reused asset cannot multiply triage work.
 */
export function buildContactSheetObservation({ artifacts = [], batchHash = null, rootDir = process.cwd(), ...options } = {}) {
  if (batchHash != null && !HEX64.test(String(batchHash))) throw new Error("contact-sheet batchHash must be a SHA-256 hash");
  if (!Array.isArray(artifacts)) throw new Error("contact-sheet artifacts must be an array");
  const config = {
    columns: finiteInt(options.columns, DEFAULTS.columns, 1),
    maxTilesPerPage: finiteInt(options.maxTilesPerPage, DEFAULTS.maxTilesPerPage, 1),
    tileWidth: finiteInt(options.tileWidth, DEFAULTS.tileWidth, 32),
    tileHeight: finiteInt(options.tileHeight, DEFAULTS.tileHeight, 32),
    gap: finiteInt(options.gap, DEFAULTS.gap, 0),
    padding: finiteInt(options.padding, DEFAULTS.padding, 0),
    labelHeight: finiteInt(options.labelHeight, DEFAULTS.labelHeight, 0),
  };
  if (config.maxTilesPerPage < config.columns) config.maxTilesPerPage = config.columns;
  const normalized = artifacts.map((item) => normalizeArtifact(item, rootDir)).sort(compare);
  const byType = new Map([...MEDIA_TYPES].map((type) => [type, []]));
  const seen = new Map();
  for (const item of normalized) {
    const key = `${item.mediaType}:${item.artifactSha256}`;
    const prior = seen.get(key);
    if (prior) { prior.aliases.push({ candidateId: item.candidateId, allocationId: item.allocationId, beatId: item.beatId }); continue; }
    const tile = { ...item, aliases: [] };
    seen.set(key, tile);
    byType.get(item.mediaType).push(tile);
  }
  const pages = [];
  for (const mediaType of ["image", "video", "audio"]) {
    const tiles = byType.get(mediaType);
    for (let offset = 0; offset < tiles.length; offset += config.maxTilesPerPage) {
      const pageTiles = tiles.slice(offset, offset + config.maxTilesPerPage);
      const rows = Math.ceil(pageTiles.length / config.columns);
      const width = config.padding * 2 + config.columns * config.tileWidth + Math.max(0, config.columns - 1) * config.gap;
      const height = config.padding * 2 + rows * (config.tileHeight + config.labelHeight) + Math.max(0, rows - 1) * config.gap;
      const pageIndex = pages.filter((page) => page.mediaType === mediaType).length;
      const layoutTiles = pageTiles.map((tile, index) => {
        const column = index % config.columns;
        const row = Math.floor(index / config.columns);
        const x = config.padding + column * (config.tileWidth + config.gap);
        const y = config.padding + row * (config.tileHeight + config.labelHeight + config.gap);
        return { ...tile, x, y, width: config.tileWidth, height: config.tileHeight, labelY: y + config.tileHeight, tileIndex: index };
      });
      pages.push({ mediaType, pageIndex, width, height, tileCount: layoutTiles.length, tiles: layoutTiles });
    }
  }
  const artifactManifest = normalized.map((item) => ({
    candidateId: item.candidateId, allocationId: item.allocationId, beatId: item.beatId,
    mediaType: item.mediaType, artifactPath: item.artifactPath, artifactSha256: item.artifactSha256, bytes: item.bytes,
  }));
  const artifactManifestSha256 = sha256(stableJson(artifactManifest));
  const pageManifest = pages.map(({ mediaType, pageIndex, width, height, tileCount, tiles }) => ({
    mediaType, pageIndex, width, height, tileCount,
    tileManifestSha256: sha256(stableJson(tiles.map((tile) => ({ candidateId: tile.candidateId, artifactSha256: tile.artifactSha256, x: tile.x, y: tile.y, width: tile.width, height: tile.height })))),
  }));
  return {
    schemaVersion: 1,
    producer: "contact-sheet-observation",
    producerMode: "AUTO",
    reviewAuthority: "observation-only",
    selectionAllowed: false,
    finalVerdictRequired: true,
    batchHash: batchHash == null ? null : String(batchHash).toLowerCase(),
    artifactManifestSha256,
    config,
    artifactCount: normalized.length,
    uniqueArtifactCount: seen.size,
    pages,
    pageManifest,
    artifactManifest,
  };
}

export { DEFAULTS };
