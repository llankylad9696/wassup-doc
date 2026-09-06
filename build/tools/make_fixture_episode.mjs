#!/usr/bin/env node
// SYNTHETIC EPISODE GENERATOR (2026-08-07).
//
// Usage: npm run fixture -- --spec build/fixtures/countdown_three.json [--episode <id>] [--force]
//
// Materialises everything the NETWORK-BOUND stages would have produced, so every stage after them
// can run for real with no spend: the transcript AssemblyAI would have returned, the audio the
// episode was cut from, the media files the providers would have delivered, and the manifest and
// review ledger the sourcing and review stages would have written.
//
// WHAT IT DOES NOT DO, deliberately: it does not fabricate anything the LOCAL stages produce. No
// snap_report, no storyboard, no data.mjs, no media geometry. Those are the artifacts under test --
// generating them here would mean the fixture asserts its own conclusion, and a green run would
// prove only that this file can write JSON. The local stages must produce them from these inputs,
// or the fixture has found a defect.
//
// SCOPE. Restricted to the reserved 900-series range and every artifact is stamped synthetic --
// see lib/fixture_episode.mjs for why that guard is not optional.
//
// DETERMINISM. Word timings are derived arithmetically from the spec's wordsPerSecond, so the same
// spec always yields byte-identical timings. A fixture that drifted between runs would make every
// downstream failure ambiguous ("did I break it, or did the fixture move?").
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { autoLogInvocation } from "./lib/invocation_log.mjs";
import { assertFixtureEpisode, stampSynthetic } from "./lib/fixture_episode.mjs";
import { canonicalTranscriptPath } from "./lib/transcript_path.mjs";
import { materializeFixtureSourceDocuments } from "./lib/fixture_source_documents.mjs";
verifyGateIntegrity("make_fixture_episode.mjs");
autoLogInvocation("make_fixture_episode.mjs", process.argv.slice(2));

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const get = (flag, fallback = "") => { const i = argv.indexOf(flag); return i >= 0 ? (argv[i + 1] || "") : fallback; };
const FORCE = argv.includes("--force");

const specPath = path.join(ROOT, get("--spec", "build/fixtures/countdown_three.json"));
if (!fs.existsSync(specPath)) { console.error(`fixture: no spec at ${specPath}`); process.exit(2); }
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));
// The scope guard, before anything is written. Throws for a real episode id.
let EP;
try { EP = assertFixtureEpisode(get("--episode", spec.episode), "generate a fixture episode"); }
catch (error) { console.error(`fixture: ${error.message}`); process.exit(2); }

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const rel = (p) => path.relative(ROOT, p).split(path.sep).join("/");
const writeJson = (file, doc) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(doc, null, 2) + "\n");
  console.log(`  wrote ${rel(file)}`);
};

// ── 1. Narration -> deterministic word-level timings ──────────────────────────
// One transcript word per spoken word, spaced at the spec's rate, with a gap between lines. This
// is the shape AssemblyAI returns (segments[].words[] with start/end in seconds).
const wps = Number(spec.wordsPerSecond) || 2.9;
const gap = Number(spec.gapAfterLineSec) || 0.35;
if (!(wps > 0)) { console.error("fixture: wordsPerSecond must be positive"); process.exit(2); }

const lines = [];
let cursor = 0.4; // a beat of room before the first word, as a real recording has
for (const line of spec.narration || []) {
  const words = String(line.text || "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) { console.error(`fixture: narration line ${line.id} is empty`); process.exit(2); }
  const startSec = Math.round(cursor * 1000) / 1000;
  const timed = words.map((word, i) => ({
    word,
    start: Math.round((cursor + i / wps) * 1000) / 1000,
    end: Math.round((cursor + (i + 1) / wps - 0.02) * 1000) / 1000,
  }));
  cursor += words.length / wps + gap;
  lines.push({ ...line, startSec, endSec: Math.round((cursor - gap) * 1000) / 1000, words: timed });
}
const allWords = lines.flatMap((l) => l.words);
const durationSec = Math.round((allWords.at(-1).end + 0.6) * 100) / 100;

// Segments deliberately do NOT map one-to-one onto narration lines. A real transcriber segments on
// silence, and the timing-drift incident happened precisely because a tool assumed one segment ==
// one script section. A fixture whose segments lined up with its sections would quietly stop
// testing for that, so lines are grouped into a handful of runs instead.
const SEGMENT_EVERY = 3;
const segments = [];
for (let i = 0; i < lines.length; i += SEGMENT_EVERY) {
  const run = lines.slice(i, i + SEGMENT_EVERY);
  segments.push({
    id: segments.length,
    start: run[0].startSec,
    end: run.at(-1).endSec,
    text: run.map((l) => l.text).join(" "),
    words: run.flatMap((l) => l.words),
  });
}

const transcriptPath = canonicalTranscriptPath(ROOT, EP);
if (fs.existsSync(transcriptPath) && !FORCE) {
  console.error(`fixture: ${rel(transcriptPath)} already exists -- pass --force to regenerate`);
  process.exit(1);
}
console.log(`fixture ${EP}: ${spec.id} -- ${allWords.length} words, ${durationSec}s, ${segments.length} segments`);
writeJson(transcriptPath, stampSynthetic({
  id: `${EP.toLowerCase()}-synthetic`,
  language_code: "en",
  audio_duration: durationSec,
  text: lines.map((l) => l.text).join(" "),
  segments,
}, { episode: EP, note: "fabricated transcript -- word timings are arithmetic, not measured from audio" }));

// ── 1b. The beat script (scripts/<EP>/beats.json) ────────────────────────────
// An authored INPUT, like the transcript -- the editorial script is written by a person, not
// produced by a stage, so the fixture supplies it. Generating it from the same narration the
// transcript was generated from is the point: entity_manifest.mjs cross-checks every beat's
// opening sentence against the recording and refuses a script that disagrees with it, so a
// hand-written fixture script would be one typo away from failing for reasons that have nothing
// to do with the code under test.
//
// approxDurationSec is the line's REAL duration here. entity_manifest scales the script's
// accumulated durations to the true runtime and flags a beat whose cue lands far from where the
// script implies; feeding it real durations means that cross-check is exercised at near-zero
// drift, so any drift it does report came from the matcher rather than from a sloppy fixture.
const beatsPath = path.join(ROOT, "scripts", EP, "beats.json");
writeJson(beatsPath, stampSynthetic({
  episode: EP,
  title: spec.title || spec.id,
  beats: lines.map((line) => {
    if (!Array.isArray(line.visualAnchors) || !line.visualAnchors.length) {
      console.error(`fixture: narration line ${line.id} has no visualAnchors -- entity_manifest requires them and will refuse the script`);
      process.exit(2);
    }
    return {
      id: line.id,
      role: line.role,
      // STRUCTURAL ITEM METADATA (2026-08-09, Phase 3.0). Carried through from the spec, which has
      // always declared it -- it was simply dropped here, so the fixture's item set became
      // unreadable downstream and lib/scene_bindings.mjs's beat-id regex silently returned zero
       // items for the old synthetic fixture identity. It is INPUT structure, not a downstream conclusion the fixture would be
      // generating for itself: SCRIPT_RESEARCH_CONTRACT.md assigns it to the authored beat, and the
      // beat id stays an opaque identifier. Undefined keys drop out of the JSON for a non-item line.
      itemGroup: line.itemGroup,
      displayRank: line.displayRank,
      narration: line.text,
      approxDurationSec: Math.round((line.endSec - line.startSec) * 100) / 100,
      visualAnchors: line.visualAnchors,
      queryFamilies: line.queryFamilies || [],
      // No citations: the fixture makes no factual claims, so it must not carry source ids that
      // would imply a document lane it cannot honour.
      sourceIds: [],
    };
  }),
}, { episode: EP, note: "fabricated beat script generated from the same narration as the transcript" }));

// ── 2. Audio matching the transcript's duration ───────────────────────────────
// A real mp3 of the right length, so any stage that probes duration gets a truthful answer. Tone
// rather than silence: a silent track can make an audio-loudness or waveform check pass by having
// nothing to object to, which is a false green.
const audioPath = path.join(ROOT, "assets", "fixtures", `${EP}_audio.mp3`);
fs.mkdirSync(path.dirname(audioPath), { recursive: true });
const ff = (args, label) => {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { cwd: ROOT, encoding: "utf8", windowsHide: true, shell: false });
  if (r.status !== 0) { console.error(`fixture: ffmpeg failed for ${label}:\n${r.stderr || r.error?.message || ""}`); process.exit(1); }
};
ff(["-f", "lavfi", "-i", `sine=frequency=180:duration=${durationSec}`, "-af", "volume=0.08", "-ac", "1", "-ar", "48000", "-codec:a", "libmp3lame", "-b:a", "192k", audioPath], "audio");
console.log(`  wrote ${rel(audioPath)} (${(fs.statSync(audioPath).size / 1024).toFixed(0)} KB)`);

// ── 3. Media files the providers would have delivered ─────────────────────────
// Real encoded files at the spec's real dimensions, including non-16:9 ones. The geometry stage
// measures these for real, so a framing defect on a portrait source is reachable here.
// SOURCED FROM THE FROZEN CORE CORPUS (2026-08-07). These used to be solid colours with the
// asset id drawn across them. That is sufficient for geometry -- the measured dimensions are
// real either way -- but a semantic reviewer looking at one sees the WORDS "a tin of canned
// tuna", not a tin of tuna, and must honestly score it down. The chain therefore terminated at
// media review, immediately before the storyboard/geometry/render half the fixture exists to
// verify. The alternative, teaching the reviewer that a labelled placeholder satisfies intent,
// would have weakened that gate for real episodes too.
//
// The corpus is real Pexels media, fetched once by build/fixtures/fetch_corpus.mjs and committed.
// Its hashes are re-verified here on every generation: the corpus is only trustworthy as a frozen
// baseline if nothing silently drifted, and a fixture built on drifted media would produce results
// that cannot be compared across runs.
const mediaDir = path.join(ROOT, "assets", "fixtures", EP);
fs.mkdirSync(mediaDir, { recursive: true });
const corpusDir = path.join(ROOT, "assets", "fixtures", "corpus");
const corpusIndexFile = path.join(corpusDir, "index.json");
if (!fs.existsSync(corpusIndexFile))
  throw new Error(
    `no frozen media corpus at ${rel(corpusIndexFile)}. The fixture sources real media from it ` +
    `rather than drawing placeholders, so semantic review has something truthful to judge.\n` +
    `  Bootstrap it once (needs PEXELS_API_KEY and network):\n` +
    `    node build/fixtures/fetch_corpus.mjs --spec ${rel(specPath)}`);
const corpus = new Map(
  (JSON.parse(fs.readFileSync(corpusIndexFile, "utf8")).assets || []).map((a) => [a.fixtureId, a]));

const assets = [];
for (const item of (spec.media || [])) {
  const entry = corpus.get(item.id);
  // Fail closed rather than falling back to a placeholder for the missing one. A corpus that is
  // real for most assets and synthetic for the rest would give a review pass whose results mean
  // nothing -- you could not tell a genuine rejection from a placeholder rejection.
  if (!entry)
    throw new Error(
      `spec media "${item.id}" is not in the frozen corpus. Re-bootstrap so the two agree:\n` +
      `    node build/fixtures/fetch_corpus.mjs --spec ${rel(specPath)}`);
  const sourceFile = path.join(ROOT, entry.file);
  if (!fs.existsSync(sourceFile))
    throw new Error(`corpus lists ${entry.file} for "${item.id}" but the file is missing. Re-bootstrap the corpus.`);
  const bytes = fs.readFileSync(sourceFile);
  const actualHash = `sha256:${sha(bytes)}`;
  if (entry.contentHash && actualHash !== entry.contentHash)
    throw new Error(
      `corpus asset ${entry.file} has drifted from its recorded hash.\n` +
      `  index: ${entry.contentHash}\n  disk:  ${actualHash}\n` +
      `  The corpus is a frozen baseline; it is not silently repaired. Restore the file or bump the corpus version.`);

  const isVideo = entry.kind === "video";
  const file = path.join(mediaDir, `${item.id}${path.extname(entry.file)}`);
  fs.writeFileSync(file, bytes);
  assets.push({
    id: item.id,
    file: rel(file),
    mediaType: isVideo ? "video" : "image",
    // Dimensions come from the corpus, which measured the real bytes. The spec's numbers are the
    // REQUEST; these are what actually arrived, and geometry must run against the truth.
    width: entry.width,
    height: entry.height,
    durationSec: isVideo ? (Number(entry.durationSec) || Number(item.durationSec) || 10) : null,
    subject: item.subject,
    forLine: item.for,
    sha256: sha(bytes),
    bytes: bytes.length,
    // Real provenance, carried through per asset. The EPISODE is synthetic; this MEDIA is not, and
    // the record says so honestly rather than inheriting the episode's synthetic rights status.
    provenance: {
      provider: entry.sourceProvider,
      sourceRecord: entry.sourceRecord,
      sourceId: entry.sourceId,
      creator: entry.photographer,
      creatorUrl: entry.photographerUrl,
      license: entry.rightsSnapshot,
      retrievedAt: entry.retrievedAt,
    },
  });
  console.log(`  ${rel(file)} <- corpus (${entry.width}x${entry.height}, ${(bytes.length / 1024).toFixed(0)} KB)`);
}

// Source-document rungs are a real production class. Qualification must exercise that class rather
// than silently coercing it to an ordinary photo or weakening the comparative floor. These PNGs are
// deterministic, visibly labelled source notes derived only from the synthetic scenario itself.
// They therefore prove document acquisition/review/materialization mechanics without pretending to
// be external evidence. Real episodes can never reach fixture-local (HARDCODED reserved-range guard).
const sourceDocuments = await materializeFixtureSourceDocuments({ root: ROOT, mediaDir, episode: EP, spec, lines });
assets.push(...sourceDocuments);
console.log(`  wrote ${sourceDocuments.length} synthetic source-document fixture artifact(s)`);

// ── 4. The manifest and review ledger the sourcing/review stages would have written ──
// RIGHTS ARE PER ASSET, AND THEY ARE TRUE. Frozen provider media keeps its recorded provider
// licence; the deterministic source-note documents above are fixture-authored and explicitly CC0.
// Neither the episode's synthetic status nor a neighbouring asset can manufacture a rights claim.
//
// The EPISODE is synthetic: its narrative, its claims, its timings, its beats. SYNTHETIC_MARKER
// says exactly that, and still does. RIGHTS belong to an individual asset, and travel with it.
// Keeping them separate is what lets fixture asset classes coexist -- frozen provider media,
// scenario-bound documents, archive, vertical, deliberately-corrupt, near-duplicate -- without
// overloading one marker to mean provenance, licensing and scenario all at once.
writeJson(path.join(ROOT, "assets", "fixtures", EP, "history_manifest.json"), stampSynthetic({
  episode: EP,
  generatedAt: new Date(0).toISOString(),
  assets: assets.map((a) => ({
    id: a.id,
    file: a.file,
    mediaType: a.mediaType,
    source: a.provenance.provider,
    creator: a.provenance.creator,
    creatorUrl: a.provenance.creatorUrl,
    sourceUrl: a.provenance.sourceRecord,
    sourceId: a.provenance.sourceId,
    license: a.provenance.license,
    licenseVerifiedAt: a.provenance.retrievedAt,
    sha256: a.sha256,
    width: a.width,
    height: a.height,
    durationSec: a.durationSec,
    // What the asset depicts, in words. The fixture-local provider ranks candidates by term
    // overlap against this; without it every candidate scores zero and the "search" degrades to
    // alphabetical order, which would hand each beat the same list and make the downstream review
    // inert -- the exact condition verify_media_review.mjs refuses.
    subject: a.subject,
  })),
}, { episode: EP, note: "synthetic EPISODE (fabricated narrative, claims and timings) built on a mixed fixture corpus: frozen real provider media plus visibly labelled synthetic source-document artifacts derived only from this scenario; every asset records its own truthful provenance and rights basis" }));

writeJson(path.join(ROOT, "assets", "fixtures", EP, "media_review_ledger.json"), stampSynthetic({
  episode: EP,
  entries: assets.map((a) => ({
    assetId: a.id,
    file: a.file,
    mediaType: a.mediaType,
    reviewedAt: new Date(0).toISOString(),
    reviewer: "synthetic-fixture-generator",
    // Scores sit above the strict floor (semantic >= 8, weighted >= 75) so the fixture exercises
    // the accepted path. A fixture that only ever produced rejects would never reach the stages
    // that consume a selection.
    scorecard: { semantic: 9, action: 8, tone: 8, audienceFit: 8, editability: 9, quality: 8 },
    reviewTier: "strict",
    mustShowEvidence: `synthetic asset depicts: ${a.subject}`,
    mustAvoidEvidence: "synthetic asset contains no real people, logos or protected work",
    rightsVerdict: "synthetic-fixture-no-rights",
    selected: true,
  })),
}, { episode: EP, note: "fabricated review verdicts -- no human or model actually judged these files" }));

// ── 5. What the operator must do next ─────────────────────────────────────────
writeJson(path.join(ROOT, "build", "fixtures", `${EP}_manifest.json`), stampSynthetic({
  specId: spec.id,
  specSha256: sha(fs.readFileSync(specPath)),
  episode: EP,
  title: spec.title || spec.id,
  durationSec,
  transcript: rel(transcriptPath),
  audio: rel(audioPath),
  mediaDir: rel(mediaDir),
  assetCount: assets.length,
  // The cue each item must resolve to. Downstream stages derive their own timings from the
  // transcript; this records what the fixture INTENDED so a test can tell a wrong answer from a
  // changed fixture.
  expectedCues: (spec.items || []).map((item) => {
    const line = lines.find((l) => l.item === item.n && l.role === "item");
    return { n: item.n, name: item.name, cue: item.cue, expectedAnnounceSec: line ? line.startSec : null };
  }),
  expectedChapters: (spec.chapters || []).map((ch) => {
    const line = lines.find((l) => l.id === ch.opensOn);
    return { id: ch.id, opensOn: ch.opensOn, expectedStartSec: line ? line.startSec : null };
  }),
}, { episode: EP, note: "index of the generated fixture; expected* fields are the fixture's intent, not a stage's output" }));

// ── 6. Invalidate cached provider searches for this fixture ───────────────────
// searchProvider caches by (provider, query, options) with a TTL, and knows nothing about the
// fixture being regenerated underneath it. Regenerating changes what the adapter should return, so
// a stale entry serves the OLD answer -- which cost real time once already: the missing-`subject`
// ranking defect above looked unfixed after the fix, because every probe was answered from cache.
// Regeneration is exactly the event that invalidates them, so clear them here rather than leaving
// it as a step to remember.
{
  const cacheDir = path.join(ROOT, "build", "task_cache", "provider_search");
  let cleared = 0;
  if (fs.existsSync(cacheDir)) {
    for (const entry of fs.readdirSync(cacheDir)) {
      if (!entry.startsWith("fixture-local-")) continue;
      fs.rmSync(path.join(cacheDir, entry), { force: true });
      cleared += 1;
    }
  }
  if (cleared) console.log(`  cleared ${cleared} cached fixture-local provider search(es)`);
}

console.log(`\nfixture ${EP} ready: ${assets.length} assets, ${durationSec}s.`);
console.log(`Next: declare the episode, then run the local stages against it --`);
console.log(`  npm run mode -- claude-only --episode ${EP}`);
