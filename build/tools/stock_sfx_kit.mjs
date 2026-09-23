#!/usr/bin/env node
/**
 * Channel-scoped SFX kit stocking.
 *
 * Discovery is deliberately kept on the existing provider adapter path
 * (searchProvider -> requestJson/download), while the output is a durable
 * channel-tagged extension of OWNED_SFX_LIBRARY.json.  Kit rows start at
 * pending-review; only the independent SFX verifier may promote them.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { searchProvider } from "./lib/provider_clients.mjs";
import { download } from "./lib/http.mjs";
import { normalizeLicense } from "./lib/review.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { CUE_KINDS } from "./lib/sfx_cues.mjs";

const ROOT = process.cwd();
const text = value => String(value ?? "").trim();
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const safe = value => text(value).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sfx";
const json = file => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
  fs.renameSync(temp, file);
};

function profileFor(root, explicit) {
  if (explicit && typeof explicit === "object") return explicit;
  const profileFile = path.join(root, "build", "intelligence", "channel_profile.json");
  return fs.existsSync(profileFile) ? json(profileFile) : {};
}

function kindsFromPalette(palette) {
  const aliases = { ambience: "swell", "deep-ambience": "swell", "room-ambience": "swell", "soft-hit": "hit", "paper-hit": "hit", "spatial-whoosh": "whoosh", "page-whoosh": "whoosh" };
  const rows = Array.isArray(palette) ? palette : Object.keys(palette || {});
  return [...new Set(rows.flatMap(token => { const normalized = safe(token); return [aliases[normalized] || CUE_KINDS.find(kind => normalized.includes(kind))].filter(Boolean); }))];
}

function resolveKinds(look, explicit) {
  const aliases = { ambience: "swell", "deep-ambience": "swell", "room-ambience": "swell", "soft-hit": "hit", "paper-hit": "hit", "spatial-whoosh": "whoosh", "page-whoosh": "whoosh" };
  const kinds = (explicit ? explicit.split(",") : kindsFromPalette(look?.sfxPalette))
    .map(value => aliases[safe(value)] || safe(value)).filter(value => CUE_KINDS.includes(value));
  if (!kinds.length) throw new Error("SFX kit has no supported kinds in the resolved sfxPalette; pass --kinds hit,whoosh,... explicitly");
  return [...new Set(kinds)].sort();
}

function candidateLicense(candidate) {
  return normalizeLicense(candidate?.license || candidate?.rawRights || "");
}

function admissible(candidate, allowCcBy) {
  const license = candidateLicense(candidate);
  if (license === "cc0") return { license };
  if (allowCcBy && license === "cc-by" && text(candidate?.attribution || candidate?.creator)) return {
    license,
    attribution: text(candidate.attribution || `Sound by ${candidate.creator}`),
  };
  return null;
}

function normalizeAudio({ source, destination, ffmpegPath = process.env.FFMPEG_PATH || "ffmpeg", runFfmpeg = spawnSync }) {
  const args = ["-y", "-i", source, "-af", "loudnorm=I=-18:TP=-1.5:LRA=11,silenceremove=start_periods=1:start_duration=0.05:start_threshold=-50dB:stop_periods=1:stop_duration=0.15:stop_threshold=-50dB", "-ar", "48000", "-ac", "2", destination];
  const result = runFfmpeg(ffmpegPath, args, { encoding: "utf8", stdio: "pipe", shell: false });
  if (result?.status !== 0) throw new Error(`FFmpeg SFX normalization failed (${result?.stderr || result?.status || "unknown"})`);
  if (!fs.existsSync(destination) || !fs.statSync(destination).isFile() || !fs.statSync(destination).size) throw new Error("FFmpeg produced no normalized SFX file");
  return { args };
}

function durationSeconds(file, ffprobePath = process.env.FFPROBE_PATH || "ffprobe") {
  const result = spawnSync(ffprobePath, ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file], { encoding: "utf8", shell: false });
  const value = Number(result.stdout);
  return Number.isFinite(value) && value > 0 ? Number(value.toFixed(3)) : null;
}

/**
 * Stock a channel kit.  `search` and `fetchAsset` are injectable for fixture
 * tests; production defaults use the existing provider adapter and downloader.
 */
export async function stockSfxKit({
  root = ROOT,
  channelId = "",
  look = null,
  profile = null,
  variants = 2,
  kinds = "",
  allowCcBy = false,
  dryRun = false,
  libraryFile = path.join(root, "production", "OWNED_SFX_LIBRARY.json"),
  search = (query, options) => searchProvider("freesound", query, options),
  fetchAsset = (url, destination) => download(url, destination, { expectedKind: "audio", maxBytes: 80_000_000 }),
  normalize = normalizeAudio,
  probeDuration = durationSeconds,
  runId = text(process.env.STAGE_RUN_ID) || "kit-stock-unbound",
} = {}) {
  const channelProfile = profileFor(root, profile);
  const resolvedLook = look || (() => {
    try { return resolveLookProfile(root, channelProfile); } catch { return { sfxPalette: [] }; }
  })();
  const resolvedChannel = safe(channelId || channelProfile.domain_strategy || channelProfile.niche_id || resolvedLook.brand || "channel");
  const resolvedVariants = Math.max(2, Math.min(4, Number(variants) || 2));
  const resolvedKinds = resolveKinds(resolvedLook, kinds);
  const queries = resolvedKinds.flatMap(kind => Array.from({ length: resolvedVariants }, (_, index) => ({
    kind, variant: index + 1, query: `${kind} clean documentary sound effect CC0`,
  })));
  const requestPlan = { channelId: resolvedChannel, variants: resolvedVariants, kinds: resolvedKinds, licensePolicy: allowCcBy ? "CC0-or-CC-BY-with-attribution" : "CC0-only", requests: queries };
  if (dryRun) return { dryRun: true, requestPlan, cues: [], libraryFile: path.relative(root, libraryFile).replaceAll("\\", "/") };

  const library = fs.existsSync(libraryFile) ? json(libraryFile) : { schemaVersion: 1, cues: [], review: { reviewedCueNames: [] } };
  if (!Array.isArray(library.cues)) library.cues = [];
  if (!library.review || typeof library.review !== "object") library.review = { reviewedCueNames: [] };
  if (!Array.isArray(library.review.reviewedCueNames)) library.review.reviewedCueNames = [];
  library.channelKits ||= {};
  const kit = library.channelKits[resolvedChannel] || { channelId: resolvedChannel, cueNames: [], kinds: resolvedKinds, variants: resolvedVariants, misses: [] };
  if (!Array.isArray(kit.misses)) kit.misses = [];
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sfx-kit-"));
  const added = [];
  try {
    const seen = new Set(library.cues.filter(row => row.channelId === resolvedChannel).map(row => `${row.kind}:${row.providerId}`));
    for (const request of queries) {
      const result = await search(request.query, { limit: Math.max(8, resolvedVariants * 4), mediaType: "audio", env: process.env, queryKind: "keyword", operation: "search" });
      const candidates = Array.isArray(result) ? result : result?.candidates || [];
      const candidate = candidates.find(row => !seen.has(`${request.kind}:${row.providerId}`) && admissible(row, allowCcBy));
      if (!candidate) {
        kit.misses.push({ kind: request.kind, variant: request.variant, query: request.query, reason: "no-admissible-cc0-candidate" });
        continue;
      }
      const rights = admissible(candidate, allowCcBy);
      const providerId = text(candidate.providerId || candidate.id).replace(/[^a-zA-Z0-9_-]/g, "-");
      const name = `${resolvedChannel}-${request.kind}-${providerId}`;
      const source = path.join(tempRoot, `${safe(name)}.source`);
      const outputDir = path.join(root, "assets", "sfx", "kit", resolvedChannel);
      const output = path.join(outputDir, `${safe(name)}.wav`);
      await fetchAsset(candidate.downloadUrl || candidate.previewUrl, source);
      fs.mkdirSync(outputDir, { recursive: true });
      await normalize({ source, destination: output });
      const fileSha256 = sha256File(output);
      const row = {
        name, channelId: resolvedChannel, kind: request.kind, roles: [request.kind === "whoosh" || request.kind === "riser" || request.kind === "swell" ? "transition" : request.kind === "impact" ? "impact" : "reveal-stamp"],
        // The reviewed bytes are a remote manifest entry, not a permanent local asset. The
        // normalized file is consumed only for hashing/probing and is evicted before return.
        file: null, fileSha256: null, sha256: null, reviewedSha256: fileSha256, bytes: fs.statSync(output).size,
        durationSec: probeDuration(output), provider: "freesound", providerId: text(candidate.providerId || candidate.id), license: rights.license,
        sourceUrl: candidate.sourceUrl || candidate.downloadUrl || candidate.previewUrl || null,
        rights: { basis: "freesound", license: rights.license, attribution: rights.attribution || null, recordUrl: candidate.recordUrl || null },
        provenance: { provider: "freesound", providerId: text(candidate.providerId || candidate.id), query: request.query, recordUrl: candidate.recordUrl || null, previewUrl: candidate.previewUrl || null, sourceUrl: candidate.sourceUrl || candidate.downloadUrl || null, producerRunId: runId },
        status: "pending-review",
      };
      library.cues.push(row); kit.cueNames.push(name); seen.add(`${request.kind}:${row.providerId}`); added.push(row);
      fs.rmSync(output, { force: true });
    }
    kit.cueNames = [...new Set(kit.cueNames)].sort(); kit.misses = kit.misses.slice(-resolvedKinds.length * resolvedVariants); kit.kinds = resolvedKinds; kit.variants = resolvedVariants; kit.librarySource = "production/OWNED_SFX_LIBRARY.json"; kit.producerRunId = runId; library.channelKits[resolvedChannel] = kit;
    library.kitProducerRunId = runId;
    writeJson(libraryFile, library);
  } finally { fs.rmSync(tempRoot, { recursive: true, force: true }); }
  return { dryRun: false, requestPlan, channelId: resolvedChannel, added, libraryFile: path.relative(root, libraryFile).replaceAll("\\", "/") };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2); const value = flag => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : ""; };
  const result = await stockSfxKit({ root: ROOT, channelId: value("--channel"), variants: value("--variants") || 2, kinds: value("--kinds"), allowCcBy: args.includes("--allow-cc-by"), dryRun: args.includes("--dry-run") });
  console.log(JSON.stringify(result, null, 2));
}

export { admissible as isAdmissibleSfxCandidate, normalizeAudio };
