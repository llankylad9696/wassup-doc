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
ff(["-f", "lavfi", "-i", `sine=frequency=180:duration=${durationSec}`, "-af", "volume=0.08", "-codec:a", "libmp3lame", "-q:a", "6", audioPath], "audio");
console.log(`  wrote ${rel(audioPath)} (${(fs.statSync(audioPath).size / 1024).toFixed(0)} KB)`);

// ── 3. Media files the providers would have delivered ─────────────────────────
// Real encoded files at the spec's real dimensions, including non-16:9 ones. The geometry stage
// measures these for real, so a framing defect on a portrait source is reachable here.
const mediaDir = path.join(ROOT, "assets", "fixtures", EP);
fs.mkdirSync(mediaDir, { recursive: true });
const HUES = ["0x2E4A62", "0x6B3F2A", "0x3B5F3B", "0x5A3A5F", "0x7A6320", "0x27556B", "0x63324A"];
const assets = [];
for (const [i, item] of (spec.media || []).entries()) {
  const colour = HUES[i % HUES.length];
  const isVideo = item.kind === "video";
  const file = path.join(mediaDir, `${item.id}.${isVideo ? "mp4" : "png"}`);
  const size = `${item.width}x${item.height}`;
  // A visible label burned into the frame: when a beat shows the wrong asset, the extracted frame
  // says which one it actually is, instead of leaving a colour to be guessed at.
  const label = item.id.replace(/[^a-zA-Z0-9 ]/g, " ");
  const draw = `drawtext=text='${label}':fontcolor=white:fontsize=${Math.max(18, Math.round(item.width / 22))}:x=(w-text_w)/2:y=(h-text_h)/2`;
  if (isVideo) {
    const dur = Number(item.durationSec) || 6;
    ff(["-f", "lavfi", "-i", `color=c=${colour}:s=${size}:d=${dur}:r=30`, "-vf", draw,
       "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", file], item.id);
  } else {
    ff(["-f", "lavfi", "-i", `color=c=${colour}:s=${size}`, "-vf", draw, "-frames:v", "1", file], item.id);
  }
  const bytes = fs.readFileSync(file);
  assets.push({
    id: item.id,
    file: rel(file),
    mediaType: isVideo ? "video" : "image",
    width: item.width,
    height: item.height,
    durationSec: isVideo ? (Number(item.durationSec) || 6) : null,
    subject: item.subject,
    forLine: item.for,
    sha256: sha(bytes),
    bytes: bytes.length,
  });
  console.log(`  wrote ${rel(file)} (${size}, ${(bytes.length / 1024).toFixed(0)} KB)`);
}

// ── 4. The manifest and review ledger the sourcing/review stages would have written ──
// The rights fields are fabricated and say so. They are shaped like the real ones so downstream
// gates parse them, but licence is recorded as the fixture's own terms rather than a real CC
// string -- claiming CC0 here would put a false licence claim in the record, and a gate that later
// learns to check licences against a provider would be right to reject it.
writeJson(path.join(ROOT, "assets", "fixtures", EP, "history_manifest.json"), stampSynthetic({
  episode: EP,
  generatedAt: new Date(0).toISOString(),
  assets: assets.map((a) => ({
    id: a.id,
    file: a.file,
    mediaType: a.mediaType,
    source: "synthetic-fixture-generator",
    creator: "synthetic-fixture-generator",
    sourceUrl: null,
    license: "synthetic-fixture-no-rights",
    licenseVerifiedAt: null,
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
}, { episode: EP, note: "fabricated provider identity and licence -- these assets carry NO rights and must never be published" }));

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
