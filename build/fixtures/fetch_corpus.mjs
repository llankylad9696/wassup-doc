#!/usr/bin/env node
// One-time, idempotent fetcher: downloads real Pexels stock media for each entry in a fixture
// spec's media[] array, so a synthetic test episode has truthful imagery for semantic review to
// judge (instead of the solid-colour + text placeholder make_fixture_episode.mjs draws today).
//
// Every asset in this manifest is tier "core": small enough to commit to git and fetched/verified
// on every test run. A future "extended" tier would keep the same contentHash identity (so a core
// asset and its extended counterpart are provably the same source media) while living outside git
// as a larger, hash-addressed cache -- not implemented here, this file only ever writes "core".
//
// Usage: node build/fixtures/fetch_corpus.mjs [--spec <path>] [--force]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadEnv, credential } from "../tools/lib/env.mjs";
import { asUrl, requestJson, download } from "../tools/lib/http.mjs";
import { verifyDepicts } from "./verify_corpus_semantics.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

// Current BOOTSTRAP ceiling for the committed core corpus, not an architectural truth.
// Richer media belongs in a future hash-addressed `extended` tier rather than in git.
// A PROVIDER TITLE MATCH IS NOT EVIDENCE OF CONTENT (2026-08-07).
//
// This builder used to freeze the top orientation-matching result for a query, on the assumption
// that a provider returning a result for "a hand lifting a package off a shelf" had returned media
// of a hand lifting a package off a shelf. It had not: that query froze a removals worker loading
// boxes into a van, and "a shopper reaching for a product" froze footage inside a craft store. Both
// are real, correctly-licensed media that do not depict what the fixture says they depict, so every
// beat relying on them failed semantic review for reasons unrelated to the pipeline under test.
//
// Acquisition now runs: query -> download -> technical validation -> SEMANTIC VERIFICATION against
// the declared subject -> rights capture -> freeze hash. A candidate that fails verification is
// rejected and the next result is tried, bounded, and exhausting the bound reports that asset as
// blocked rather than lowering the bar. See verify_corpus_semantics.mjs for the check itself.
//
// The declared subject must be FALSIFIABLE for the fixture's domain: "a shopper reaching for a
// product" is honestly satisfied by a craft store, which is precisely how the wrong media passed.
const MAX_CANDIDATE_ATTEMPTS = 12;
const CORE_CORPUS_MAX_BYTES = 25 * 1024 * 1024;

// Trimmed-video contract for the frozen core corpus: real stock clips run far longer than any
// beat window in the fixture episode (allocations run ~2-5s each), so every downloaded clip is
// re-encoded down to a short, small, git-friendly rendition before it is measured/hashed.
const CORE_VIDEO_MAX_DURATION_SEC = 10;
const CORE_VIDEO_LONG_EDGE_PX = 1280;

function parseArgs(argv) {
  const args = { spec: path.join("build", "fixtures", "countdown_three.json"), force: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--spec") args.spec = argv[++i];
    else if (argv[i] === "--force") args.force = true;
    else throw new Error(`Unknown argument: ${argv[i]}`);
  }
  return args;
}

function orientationOf(width, height) {
  return Number(height) > Number(width) ? "portrait" : "landscape";
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function requestJsonWithBackoff(url, options, label) {
  const maxAttempts = 5;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await requestJson(url, options, 20000);
    } catch (error) {
      const retryable = error?.status === 429 || (error?.status >= 500 && error?.status < 600);
      if (!retryable || attempt === maxAttempts) throw error;
      const waitMs = error.retryAfterMs || Math.min(30000, 1000 * 2 ** attempt);
      console.log(`[fetch_corpus] ${label}: ${error.status || "error"}, backing off ${waitMs}ms (attempt ${attempt}/${maxAttempts})`);
      await sleep(waitMs);
    }
  }
  throw new Error(`unreachable: ${label}`);
}

// Ranked rather than picked: semantic verification rejects candidates, so acquisition needs an
// ORDER to walk, not a single choice. Orientation-matched results come first and provider order is
// preserved within each group, so the first accepted candidate is the same one the old picker would
// have taken whenever that candidate actually depicts the subject.
function rankedByOrientation(items, wantOrientation) {
  const matching = items.filter((item) => orientationOf(item.width, item.height) === wantOrientation);
  const rest = items.filter((item) => orientationOf(item.width, item.height) !== wantOrientation);
  return [...matching.map((item) => ({ item, orientationMatched: true })), ...rest.map((item) => ({ item, orientationMatched: false }))];
}

function bestPhotoFile(photo) {
  // Pexels photo `src` variants and their approximate long-edge widths. Deliberately excludes
  // `original` -- this corpus gets frozen into git, so pick the rendition closest to 1920px on
  // the long edge without going under 1280px, not the largest available file.
  const candidates = [
    { url: photo.src?.large2x, width: 1880 },
    { url: photo.src?.large, width: 940 },
  ].filter((c) => c.url);
  const atOrAbove = candidates.filter((c) => c.width >= 1280);
  if (atOrAbove.length) {
    // Closest to 1920 among those that clear the 1280 floor.
    return atOrAbove.sort((a, b) => Math.abs(a.width - 1920) - Math.abs(b.width - 1920))[0].url;
  }
  // Nothing clears 1280 (small source photo) -- take the largest available rendition, still
  // never `original`.
  return candidates.sort((a, b) => b.width - a.width)[0]?.url || photo.src?.large2x || photo.src?.large;
}

function sha256File(filePath) {
  const buffer = fs.readFileSync(filePath);
  return `sha256:${crypto.createHash("sha256").update(buffer).digest("hex")}`;
}

// Minimal JPEG dimension reader: no new npm dependency is allowed, and the manifest must record
// the REAL pixel dimensions of the bytes actually on disk, not the (possibly larger, pre-resize)
// numbers Pexels reports on the photo record. Pexels image downloads here are always JPEG.
function jpegDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) throw new Error(`${filePath} is not a JPEG (missing SOI marker)`);
  let offset = 2;
  while (offset < buf.length) {
    if (buf[offset] !== 0xff) { offset++; continue; }
    const marker = buf[offset + 1];
    // SOF0-SOF15 markers (excluding DHT 0xC4, JPG 0xC8, DAC 0xCC) carry the frame dimensions.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return { width, height };
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) { offset += 2; continue; }
    const segmentLength = buf.readUInt16BE(offset + 2);
    offset += 2 + segmentLength;
  }
  throw new Error(`${filePath}: no SOF marker found, cannot read real JPEG dimensions`);
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .split("-")
    .filter(Boolean)
    .slice(0, 4)
    .join("-") || "subject";
}

// Re-encodes a downloaded stock clip down to CORE_VIDEO_MAX_DURATION_SEC / CORE_VIDEO_LONG_EDGE_PX
// for the frozen, git-committed corpus. Portrait clips scale the long edge via height (-2:1280);
// landscape/square clips scale via width (1280:-2) -- either way -2 keeps the short edge even, as
// libx264 requires. Audio is dropped (-an); the fixture episode supplies its own track.
function reencodeVideoForCore(sourcePath, destPath, wantOrientation) {
  const scaleFilter = wantOrientation === "portrait"
    ? `scale=-2:${CORE_VIDEO_LONG_EDGE_PX}`
    : `scale=${CORE_VIDEO_LONG_EDGE_PX}:-2`;
  const args = [
    "-y", "-i", sourcePath,
    "-t", String(CORE_VIDEO_MAX_DURATION_SEC),
    "-vf", scaleFilter,
    "-c:v", "libx264", "-crf", "28", "-preset", "veryfast",
    "-an",
    destPath,
  ];
  const result = spawnSync("ffmpeg", args, { shell: false, encoding: "utf8" });
  if (result.error) throw new Error(`ffmpeg could not be launched: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`ffmpeg re-encode failed (exit ${result.status}): ${String(result.stderr || "").slice(-800)}`);
  if (!fs.existsSync(destPath) || fs.statSync(destPath).size === 0) throw new Error(`ffmpeg produced no output for ${destPath}`);
}

// Reads the real width/height/duration of the FINAL re-encoded file via ffprobe, since the
// manifest must describe the bytes actually on disk after trimming, never the pre-trim source.
function ffprobeVideoStats(filePath) {
  const args = [
    "-v", "error",
    "-select_streams", "v:0",
    "-show_entries", "stream=width,height",
    "-show_entries", "format=duration",
    "-of", "json",
    filePath,
  ];
  const result = spawnSync("ffprobe", args, { shell: false, encoding: "utf8" });
  if (result.error) throw new Error(`ffprobe could not be launched: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`ffprobe failed (exit ${result.status}) for ${filePath}: ${String(result.stderr || "").slice(-500)}`);
  let parsed;
  try { parsed = JSON.parse(result.stdout); } catch { throw new Error(`ffprobe returned non-JSON output for ${filePath}`); }
  const stream = parsed?.streams?.[0];
  if (!stream) throw new Error(`ffprobe found no video stream in ${filePath}`);
  return {
    width: Number(stream.width),
    height: Number(stream.height),
    durationSec: Number(parsed?.format?.duration || 0),
  };
}

function intendedTestUseTags(kind, width, height, subject) {
  const orientationTag = Number(height) > Number(width) ? "portrait" : "landscape";
  return [orientationTag, kind, slugify(subject)];
}

function bestVideoFile(video) {
  // Frozen-into-git corpus: pick the SMALLEST rendition whose width is >= 1280, preferring mp4.
  // Do not chase the largest/highest-bitrate file -- this is a test fixture, not a delivery asset.
  const files = (video.video_files || []).filter((f) => f.link && (!f.file_type || /mp4/i.test(f.file_type)));
  if (!files.length) return null;
  const atOrAbove = files.filter((f) => Number(f.width || 0) >= 1280);
  const pool = atOrAbove.length ? atOrAbove : files;
  // Smallest width in the eligible pool; when tied, the smaller reported file_size wins.
  return pool.sort((a, b) => Number(a.width || 0) - Number(b.width || 0) || Number(a.file_size || 0) - Number(b.file_size || 0))[0];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const specPath = path.isAbsolute(args.spec) ? args.spec : path.join(REPO_ROOT, args.spec);
  const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
  const mediaEntries = Array.isArray(spec.media) ? spec.media : [];
  if (!mediaEntries.length) throw new Error(`Spec ${specPath} has no media[] entries`);

  const env = loadEnv(REPO_ROOT);
  const apiKey = credential(env, "PEXELS_API_KEY");
  if (!apiKey) throw new Error("PEXELS_API_KEY missing. Add it to .env; never place it in source files.");

  const corpusDir = path.join(REPO_ROOT, "assets", "fixtures", "corpus");
  fs.mkdirSync(corpusDir, { recursive: true });
  const indexPath = path.join(corpusDir, "index.json");

  let existingIndex = { schemaVersion: 1, fixtureCorpusVersion: 1, mediaMode: "real-reviewed-fixture", networkRequired: false, fetchedAt: "", assets: [] };
  if (fs.existsSync(indexPath)) {
    try {
      existingIndex = JSON.parse(fs.readFileSync(indexPath, "utf8"));
      if (!Array.isArray(existingIndex.assets)) existingIndex.assets = [];
    } catch {
      existingIndex = { schemaVersion: 1, fixtureCorpusVersion: 1, mediaMode: "real-reviewed-fixture", networkRequired: false, fetchedAt: "", assets: [] };
    }
  }
  const existingById = new Map(existingIndex.assets.map((a) => [a.fixtureId, a]));

  const resultAssets = [];
  // FIXTURE IDS ARE NOT MEDIA IDENTITY (2026-08-07). This builder froze one Pexels video (9128954)
  // under BOTH "cereal-box" and "shelves-stacked-with-packaged" -- two declared subjects, one set of
  // bytes -- so the corpus advertised 20 assets while holding 19 distinct media. Every id-keyed count
  // downstream then overstated the diversity the fixture exists to exercise, and the reuse-constraint
  // test it is supposed to prove was quietly running against a corpus that could not prove it.
  //
  // Provider-source identity AND content hash are both checked: a provider can serve the same visual
  // under a second rendition with different bytes (source id catches it), and two different source
  // records can carry byte-identical media (hash catches it). Neither subsumes the other.
  //
  // This is a FIXTURE-CORPUS rule only. Real production may legitimately rediscover one asset through
  // several queries, which is exactly why the production selector keeps enforcing reuse by content
  // identity rather than assuming its inputs are free of aliases.
  const aliasOwner = (fixtureId, { provider, sourceId, contentHash }) => {
    const owners = [...resultAssets, ...existingIndex.assets.filter((a) => !resultAssets.some((r) => r.fixtureId === a.fixtureId))];
    for (const other of owners) {
      if (other.fixtureId === fixtureId) continue; // same entry reproduced idempotently is not an alias
      if (provider && sourceId != null && other.sourceProvider === provider && String(other.sourceId) === String(sourceId)) {
        return { fixtureId: other.fixtureId, why: `provider ${provider} asset ${sourceId}` };
      }
      if (contentHash && other.contentHash === contentHash) {
        return { fixtureId: other.fixtureId, why: `identical bytes ${String(contentHash).slice(0, 20)}` };
      }
    }
    return null;
  };
  const failed = [];
  let fetchedCount = 0;
  let orientationMatchedCount = 0;

  for (const entry of mediaEntries) {
    const { id, kind, subject, width, height } = entry;
    const wantOrientation = orientationOf(width, height);
    const ext = kind === "video" ? "mp4" : "jpg";
    const destFile = path.join(corpusDir, `${id}.${ext}`);
    const relFile = path.posix.join("assets", "fixtures", "corpus", `${id}.${ext}`);

    const existing = existingById.get(id);
    // A CHANGED DECLARED SUBJECT INVALIDATES THE FREEZE (2026-08-07). The frozen asset is evidence
    // for a specific claim -- "these bytes depict THIS subject". Tightening the subject changes the
    // claim, so the old verification no longer covers it and the asset must be re-sourced against
    // the new one. Without this the loosely-worded subjects that admitted the wrong media in the
    // first place would keep their assets forever precisely because nothing re-checked them.
    const subjectChanged = existing && existing.subject !== subject;
    if (subjectChanged) console.log(`resource ${id} (${kind}) — declared subject changed, re-sourcing against: ${subject}`);
    if (!args.force && !subjectChanged && existing && fs.existsSync(destFile)) {
      // Re-verify rather than trust the index: recompute the on-disk hash and compare it to the
      // recorded contentHash. A corpus that silently repairs a mismatch cannot prove it is frozen
      // -- treat a mismatch as a hard failure naming the file, never a silent refetch.
      const actualHash = sha256File(destFile);
      if (actualHash !== existing.contentHash) {
        failed.push({ id, subject, kind, error: `content hash mismatch for ${relFile}: index has ${existing.contentHash}, disk has ${actualHash}` });
        console.log(`failed   ${id} (${kind}) — content hash mismatch, frozen corpus integrity broken: ${relFile}`);
        continue;
      }
      console.log(`skipped (verified)  ${id} (${kind}) — hash matches: ${relFile}`);
      resultAssets.push(existing);
      continue;
    }

    try {
      if (kind === "image") {
        const searchUrl = asUrl("https://api.pexels.com/v1/search", { query: subject, per_page: 30, orientation: wantOrientation });
        const data = await requestJsonWithBackoff(searchUrl, { headers: { authorization: apiKey } }, `image search "${subject}"`);
        let pool = Array.isArray(data.photos) ? data.photos : [];
        if (pool.length < MAX_CANDIDATE_ATTEMPTS) {
          const fallbackUrl = asUrl("https://api.pexels.com/v1/search", { query: subject, per_page: 30 });
          const fallbackData = await requestJsonWithBackoff(fallbackUrl, { headers: { authorization: apiKey } }, `image fallback search "${subject}"`);
          const seen = new Set(pool.map((p) => p.id));
          pool = [...pool, ...(Array.isArray(fallbackData.photos) ? fallbackData.photos : []).filter((p) => !seen.has(p.id))];
        }
        const ranked = rankedByOrientation(pool, wantOrientation).slice(0, MAX_CANDIDATE_ATTEMPTS);
        if (!ranked.length) throw new Error(`No Pexels photo results for query "${subject}"`);

        let accepted = null;
        const rejected = [];
        for (const { item: photo, orientationMatched } of ranked) {
          const downloadUrl = bestPhotoFile(photo);
          if (!downloadUrl) { rejected.push({ sourceId: photo.id, reason: "no usable src variant" }); continue; }
          const priorSource = aliasOwner(id, { provider: "pexels", sourceId: photo.id });
          if (priorSource) { rejected.push({ sourceId: photo.id, reason: `already frozen as ${priorSource.fixtureId} (${priorSource.why}) -- a second fixture id over one asset is false diversity` }); continue; }
          await download(downloadUrl, destFile, { expectedKind: "image" });
          const realDims = jpegDimensions(destFile);
          if (!(realDims.width > 0 && realDims.height > 0)) { rejected.push({ sourceId: photo.id, reason: "unreadable image dimensions" }); continue; }
          // THE GATE THIS BUILDER PREVIOUSLY LACKED: the bytes on disk must visibly depict the
          // declared subject. Provider title/query relevance is not consulted and cannot substitute.
          const verdict = await verifyDepicts(REPO_ROOT, { file: relFile, kind: "image", subject });
          if (!verdict.ok) { rejected.push({ sourceId: photo.id, observed: verdict.observed, reason: verdict.reason || verdict.errorClass }); continue; }
          const imgHash = sha256File(destFile);
          const priorBytes = aliasOwner(id, { contentHash: imgHash });
          if (priorBytes) { rejected.push({ sourceId: photo.id, reason: `byte-identical to ${priorBytes.fixtureId} (${priorBytes.why})` }); continue; }
          accepted = { photo, realDims, orientationMatched, verdict, contentHash: imgHash };
          break;
        }
        if (!accepted) {
          try { fs.unlinkSync(destFile); } catch { /* nothing downloaded */ }
          throw new Error(`no Pexels photo among ${ranked.length} candidate(s) visibly depicts "${subject}" -- rejected: ${rejected.map((r) => `${r.sourceId} (${r.observed || r.reason})`).join("; ")}`);
        }

        const { photo, realDims, orientationMatched, verdict } = accepted;
        const retrievedAt = new Date().toISOString();
        const bytes = fs.statSync(destFile).size;
        const asset = {
          fixtureId: id, subject, kind, file: relFile,
          contentHash: sha256File(destFile),
          bytes,
          width: realDims.width, height: realDims.height,
          orientationMatched,
          corpusTier: "core",
          sourceProvider: "pexels",
          sourceRecord: photo.url,
          sourceId: photo.id,
          photographer: photo.photographer || "Unknown",
          photographerUrl: photo.photographer_url || "",
          rightsSnapshot: `Pexels License — free to use, no attribution required, retrieved ${retrievedAt}`,
          retrievedAt,
          intendedTestUse: intendedTestUseTags(kind, realDims.width, realDims.height, subject),
          semanticVerification: { depicts: true, observed: verdict.observed, reason: verdict.reason, verifierModel: verdict.verifierModel, candidatesRejected: rejected.length, verifiedAt: retrievedAt },
        };
        resultAssets.push(asset);
        fetchedCount++;
        if (orientationMatched) orientationMatchedCount++;
        console.log(`fetched  ${id} (image) — verified depicts subject after ${rejected.length} rejection(s) — ${relFile}`);
      } else if (kind === "video") {
        const searchUrl = asUrl("https://api.pexels.com/v1/videos/search", { query: subject, per_page: 30, orientation: wantOrientation });
        const data = await requestJsonWithBackoff(searchUrl, { headers: { authorization: apiKey } }, `video search "${subject}"`);
        let pool = Array.isArray(data.videos) ? data.videos : [];
        if (pool.length < MAX_CANDIDATE_ATTEMPTS) {
          const fallbackUrl = asUrl("https://api.pexels.com/v1/videos/search", { query: subject, per_page: 30 });
          const fallbackData = await requestJsonWithBackoff(fallbackUrl, { headers: { authorization: apiKey } }, `video fallback search "${subject}"`);
          const seen = new Set(pool.map((v) => v.id));
          pool = [...pool, ...(Array.isArray(fallbackData.videos) ? fallbackData.videos : []).filter((v) => !seen.has(v.id))];
        }
        const ranked = rankedByOrientation(pool, wantOrientation).slice(0, MAX_CANDIDATE_ATTEMPTS);
        if (!ranked.length) throw new Error(`No Pexels video results for query "${subject}"`);

        let accepted = null;
        const rejected = [];
        for (const { item: video, orientationMatched } of ranked) {
          const file = bestVideoFile(video);
          if (!file?.link) { rejected.push({ sourceId: video.id, reason: "no usable mp4 rendition" }); continue; }
          const priorSource = aliasOwner(id, { provider: "pexels", sourceId: video.id });
          if (priorSource) { rejected.push({ sourceId: video.id, reason: `already frozen as ${priorSource.fixtureId} (${priorSource.why}) -- a second fixture id over one asset is false diversity` }); continue; }
          const rawDownloadPath = path.join(corpusDir, `${id}.raw.mp4`);
          await download(file.link, rawDownloadPath, { expectedKind: "video" });
          try { reencodeVideoForCore(rawDownloadPath, destFile, wantOrientation); }
          finally { try { fs.unlinkSync(rawDownloadPath); } catch { /* already gone */ } }
          const finalStats = ffprobeVideoStats(destFile);
          if (finalStats.durationSec > CORE_VIDEO_MAX_DURATION_SEC + 0.5) { rejected.push({ sourceId: video.id, reason: `re-encoded to ${finalStats.durationSec.toFixed(1)}s, over the ${CORE_VIDEO_MAX_DURATION_SEC}s ceiling` }); continue; }
          // Verified on the RE-ENCODED file, not the source: the frames the pipeline will actually
          // review are these, and a re-encode that lost the subject must not pass on the original.
          const verdict = await verifyDepicts(REPO_ROOT, { file: relFile, kind: "video", subject });
          if (!verdict.ok) { rejected.push({ sourceId: video.id, observed: verdict.observed, reason: verdict.reason || verdict.errorClass }); continue; }
          const vidHash = sha256File(destFile);
          const priorBytes = aliasOwner(id, { contentHash: vidHash });
          if (priorBytes) { rejected.push({ sourceId: video.id, reason: `byte-identical to ${priorBytes.fixtureId} (${priorBytes.why})` }); continue; }
          accepted = { video, finalStats, orientationMatched, verdict, contentHash: vidHash };
          break;
        }
        if (!accepted) {
          try { fs.unlinkSync(destFile); } catch { /* nothing kept */ }
          throw new Error(`no Pexels video among ${ranked.length} candidate(s) visibly depicts "${subject}" -- rejected: ${rejected.map((r) => `${r.sourceId} (${r.observed || r.reason})`).join("; ")}`);
        }

        const { video, finalStats, orientationMatched, verdict } = accepted;
        const retrievedAt = new Date().toISOString();
        const bytes = fs.statSync(destFile).size;
        const realWidth = finalStats.width;
        const realHeight = finalStats.height;
        const asset = {
          fixtureId: id, subject, kind, file: relFile,
          contentHash: sha256File(destFile),
          bytes,
          width: realWidth, height: realHeight,
          orientationMatched,
          corpusTier: "core",
          sourceProvider: "pexels",
          sourceRecord: video.url,
          sourceId: video.id,
          photographer: video.user?.name || "Unknown",
          photographerUrl: video.user?.url || "",
          rightsSnapshot: `Pexels License — free to use, no attribution required, retrieved ${retrievedAt}`,
          retrievedAt,
          durationSec: finalStats.durationSec,
          intendedTestUse: intendedTestUseTags(kind, realWidth, realHeight, subject),
          semanticVerification: { depicts: true, observed: verdict.observed, reason: verdict.reason, verifierModel: verdict.verifierModel, candidatesRejected: rejected.length, verifiedAt: retrievedAt },
        };
        resultAssets.push(asset);
        fetchedCount++;
        if (orientationMatched) orientationMatchedCount++;
        console.log(`fetched  ${id} (video) — verified depicts subject after ${rejected.length} rejection(s) — ${relFile}`);
      } else {
        throw new Error(`Unknown media kind "${kind}" for entry ${id}`);
      }
    } catch (error) {
      failed.push({ id, subject, kind, error: String(error?.message || error) });
      console.log(`failed   ${id} (${kind}) — ${String(error?.message || error)}`);
    }

    // Be polite to the API: sequential, small pause between requests.
    await sleep(250);
  }

  const totalBytes = resultAssets.reduce((sum, a) => sum + Number(a.bytes || 0), 0);

  const index = {
    schemaVersion: 1,
    fixtureCorpusVersion: 1,
    mediaMode: "real-reviewed-fixture",
    networkRequired: false,
    coreCorpusMaxBytes: CORE_CORPUS_MAX_BYTES,
    totalBytes,
    fetchedAt: new Date().toISOString(),
    assets: resultAssets,
  };
  fs.writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);

  const videoBytes = resultAssets.filter((a) => a.kind === "video").reduce((sum, a) => sum + Number(a.bytes || 0), 0);
  const imageBytes = resultAssets.filter((a) => a.kind === "image").reduce((sum, a) => sum + Number(a.bytes || 0), 0);
  const mb = (bytes) => (bytes / (1024 * 1024)).toFixed(1);

  console.log(`\n${fetchedCount} fetched this run, ${resultAssets.length - fetchedCount} skipped, ${failed.length} failed. Orientation matched: ${orientationMatchedCount}/${fetchedCount || 0} newly fetched.`);
  console.log(`video: ${mb(videoBytes)} MB, image: ${mb(imageBytes)} MB`);
  console.log(`core corpus: ${mb(totalBytes)} MB / ${mb(CORE_CORPUS_MAX_BYTES)} MB ceiling (${resultAssets.length} assets)`);

  if (failed.length) {
    console.error("\nFAILED assets:");
    for (const f of failed) console.error(`  - ${f.id} (${f.kind}) query="${f.subject}": ${f.error}`);
    process.exitCode = 1;
  }

  if (totalBytes > CORE_CORPUS_MAX_BYTES) {
    const largest = [...resultAssets].sort((a, b) => Number(b.bytes || 0) - Number(a.bytes || 0)).slice(0, 5);
    console.error(`\nCore corpus exceeds the ${mb(CORE_CORPUS_MAX_BYTES)} MB ceiling. Largest assets:`);
    for (const a of largest) console.error(`  - ${a.fixtureId} (${a.kind}): ${mb(a.bytes)} MB`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(`[fetch_corpus] fatal: ${String(error?.message || error)}`);
  process.exitCode = 1;
});
