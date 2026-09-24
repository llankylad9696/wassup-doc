#!/usr/bin/env node
// COMPETITOR STUDY → EDIT_DNA v2 (2026-07-13 architecture upgrade, doc §10). Given ONE OR MORE
// competitor YouTube URLs, extract the raw material the agent needs to quantify that channel's
// edit SYSTEM into briefs/edit_dna_v2.json, which the storyboard stage inherits as
// floors/ceilings. Replicate the SYSTEM (pacing logic, density, shot-type distribution,
// evidence structure), NEVER the identity (footage, wording, voice, branded graphics, music,
// recurring characters, exact title cards) — YouTube treats inauthentic/repetitious reuse as a
// monetization problem; originality is a hard requirement, not a style preference.
//
// ToS COMPLIANCE (2026-07-13): DEFAULT IS METADATA + TRANSCRIPT ONLY. YouTube's terms prohibit
// downloading content except where authorized or with permission. Any video download now
// requires the explicit --i-have-permission flag (user attests permission/authorization); the
// flag use is recorded in the invocation ledger. --video alone is REFUSED.
//
// Usage:
//   node build/tools/study_competitor.mjs <url> [<url2> <url3> ...] [--slug channelname]
//     [--i-have-permission]   (per-section cut-cadence measurement needs a reference copy;
//                              without permission, fill section metrics from user-supplied
//                              reference files or manual viewing notes)
// Output: briefs/study_<slug>/ material per video + briefs/edit_dna_v2.json (distributions,
// per-section: 0-30s / 30-120s / body / final-60s, p25/median/p75 — never single rigid numbers).
import fs from "node:fs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("study_competitor.mjs");
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { buildSectionBoundaries } from "./lib/section_boundaries.mjs";

const ROOT = process.cwd();
import { autoLogInvocation } from "./lib/invocation_log.mjs";
autoLogInvocation("study_competitor.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const urls = argv.filter(a => /^https?:/.test(a));
const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
if (!urls.length) { console.error('usage: study_competitor.mjs <youtube-url> [<url2> ...] [--slug name] [--sub-langs "en.*,de.*"] [--i-have-permission]'); process.exit(2); }
if (argv.includes("--video") && !argv.includes("--i-have-permission")) {
  console.error("REFUSED: --video without --i-have-permission. YouTube ToS prohibit downloading content except where authorized or with the rights-holder's permission. If the user has permission, re-run with --i-have-permission (logged to the invocation ledger); otherwise study via metadata + transcript + the vidIQ/Nexlev watch tools.");
  process.exit(1);
}
const PERMITTED = argv.includes("--i-have-permission");
if (PERMITTED) console.error("NOTE: --i-have-permission attested by the user — reference downloads enabled, recorded in build/tool_invocation_log.json.");

// yt-dlp availability is a hard precondition — no fallback scraping.
const bare = spawnSync("yt-dlp", ["--version"], { shell: false, windowsHide: true, encoding: "utf8" });
const YT = bare.status === 0 ? { cmd: "yt-dlp", pre: [] } : { cmd: "python", pre: ["-m", "yt_dlp"] };
if (YT.cmd === "python") {
  const chk = spawnSync("python", ["-m", "yt_dlp", "--version"], { shell: false, windowsHide: true, encoding: "utf8" });
  if (chk.status !== 0) { console.error("yt-dlp not installed — run: pip install yt-dlp"); process.exit(2); }
}
const yt = (args, opts = {}) => execFileSync(YT.cmd, [...YT.pre, ...args], { shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 64e6, ...opts });

const OUT = path.join(ROOT, "briefs");
fs.mkdirSync(OUT, { recursive: true });
const dist = (arr) => {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b);
  const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { p25: +q(0.25).toFixed(2), median: +q(0.5).toFixed(2), p75: +q(0.75).toFixed(2), n: s.length };
};

const videos = [];
// Sanitize --slug the same way the meta.channel-derived fallback is sanitized below: it is
// interpolated straight into filesystem paths (path.join(OUT, `study_${slug}`, ...)), so an
// unsanitized value (e.g. "../../etc") would let a caller write outside briefs/.
let slug = get("--slug", null);
if (slug) slug = slug.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32);
// Subtitle languages are a per-study input, not a property of this tool: studying a French or
// Japanese channel used to require editing the code. Default keeps the previous behaviour.
const SUB_LANGS = get("--sub-langs", "en.*,de.*");
for (const url of urls) {
  console.log(`\n━━━ fetching metadata + auto-subs: ${url}`);
  const meta = JSON.parse(yt(["-J", "--no-download", url]));
  slug ||= (meta.channel || meta.uploader || "channel").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32);
  // meta.id comes from third-party metadata and is interpolated straight into a filesystem path,
  // exactly like --slug above -- sanitize it the same way so a hostile/odd id can never write
  // outside briefs/study_<slug>/.
  // (case is preserved: YouTube ids are case-sensitive, so lowercasing could collide two videos.)
  const videoDir = String(meta.id || "").replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || String(videos.length);
  const base = path.join(OUT, `study_${slug}`, videoDir);
  fs.mkdirSync(base, { recursive: true });
  try {
    yt(["--skip-download", "--write-auto-subs", "--write-subs", "--sub-langs", SUB_LANGS, "--sub-format", "vtt", "-o", path.join(base, "subs"), url], { stdio: "pipe" });
  } catch { console.error("WARN: no subtitles available"); }

  // per-section scene-cut measurement (needs a permitted reference copy)
  let sections = null;
  if (PERMITTED) {
    const ref = path.join(base, "reference.mp4");
    console.log("downloading 360p reference copy (research only, user-attested permission)…");
    yt(["-f", "bv*[height<=360]+ba/b[height<=360]", "--merge-output-format", "mp4", "-o", ref, url], { stdio: "inherit" });
    try {
      const probe = spawnSync("ffmpeg", ["-i", ref, "-vf", "select='gt(scene,0.30)',metadata=print", "-f", "null", "-"], { shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 64e6 });
      const times = [...(probe.stderr || "").matchAll(/pts_time:([\d.]+)/g)].map(m => +m[1]);
      if (times.length > 3 && typeof meta.duration === "number" && Number.isFinite(meta.duration)) {
        const D = meta.duration;
        // EDIT_DNA v2 (doc §10): section-scoped, not whole-video averages — a 2.1s hook shot
        // length and a 6s body shot length average into a number true of neither. final_60s'
        // start is floored at 120 (not just 0) so short videos (D<180) can't push it earlier
        // than build_30_120s ends, which would double-count the overlap in both sections.
        const finaleStart = Math.max(120, D - 60);
        const boundaries = buildSectionBoundaries({ durationSec: D, overrides: {
          coldOpen: { startSec: 0, endSec: Math.min(6, D) },
          hook: { startSec: Math.min(6, D), endSec: Math.min(30, D) },
          build: { startSec: Math.min(30, D), endSec: Math.min(120, D) },
          body: { startSec: Math.min(120, D), endSec: finaleStart },
          climax: { startSec: finaleStart, endSec: finaleStart },
          finale: { startSec: finaleStart, endSec: D },
        } });
        const byName = Object.fromEntries(boundaries.map(row => [row.name, row]));
        const SECTIONS = [
          ["hook_0_30s", byName.coldOpen.startSec, byName.hook.endSec],
          ["build_30_120s", byName.build.startSec, byName.build.endSec],
          ["body", byName.body.startSec, byName.body.endSec],
          ["final_60s", byName.finale.startSec, byName.finale.endSec],
        ];
        sections = {};
        for (const [name, a, b] of SECTIONS) {
          const inSec = times.filter(t => t >= a && t < b);
          const gaps = inSec.slice(1).map((t, i) => t - inSec[i]);
          sections[name] = { cuts: inSec.length, cutsPerMinute: b > a ? +((inSec.length / (b - a)) * 60).toFixed(1) : null, shotLen: dist(gaps) };
        }
      }
    } catch (e) { console.error("scene detection failed:", e.message.split("\n")[0]); }
  }
  videos.push({ url, title: meta.title, id: meta.id, durationSec: meta.duration, views: meta.view_count,
    uploadDate: meta.upload_date, chapters: (meta.chapters || []).map(c => ({ title: c.title, start: c.start_time })),
    sections });
}

// aggregate distributions across the reference set
const agg = {};
for (const sec of ["hook_0_30s", "build_30_120s", "body", "final_60s"]) {
  const cpm = videos.map(v => v.sections?.[sec]?.cutsPerMinute).filter(x => typeof x === "number");
  agg[sec] = { cutsPerMinute: dist(cpm) };
}

const dna = {
  _template: "EDIT_DNA v2 — AGENT: fill every null after studying subs + (permitted) references + vidIQ/Nexlev watch tools. DISTRIBUTIONS not rigid numbers (p25/median/p75). Storyboard consumes this as floors/ceilings. REPLICATE THE SYSTEM, NOT THE IDENTITY: never copy footage, wording, voice, branded graphics, music, characters, or exact layouts.",
  channel: null, slug, videosStudied: videos.map(v => ({ url: v.url, title: v.title, views: v.views, durationSec: v.durationSec })),
  referenceSetNote: videos.length < 5 ? `only ${videos.length} video(s) studied — doc §10 recommends 5-15 (high performers / typical / recent / outliers)` : null,
  measured: { perVideo: videos.map(v => ({ id: v.id, sections: v.sections })), aggregate: agg },
  perSection: {
    hook_0_30s: { deviceDescription: null, firstPayoffSec: null, shotLength: null, textDensity: null },
    build_30_120s: { retentionDevices: [], visualMix: null },
    body: { visualMix: { brollPct: null, talkingHeadPct: null, graphicsPct: null }, reHookDevices: [], infoDensity: null },
    final_60s: { ctaPlacement: null, outroStructure: null },
  },
  visualGrammar: { aRollVsBRoll: null, brollVsStills: null, transitionMix: null, textCardsPerMinute: null, mapInfographicFreq: null, hostFraming: null, motionTreatmentFreq: null, palette: null, captionStyle: null, recurringMotifs: [] },
  audioGrammar: { bgmEnergyCurve: null, sfxPerMinute: null, sfxCategories: [], silenceUse: null, duckingDepth: null },
  narrativeMapping: { duringClaims: null, duringExamples: null, duringEmotionalLines: null, duringStatistics: null, firstVisualProofSec: null, literalVsContextualRatio: null },
  styleProfileBase: null,
  originality: { improvements: "what we will do BETTER than this channel", copyNever: ["footage", "script wording", "narrator voice", "branded graphics", "music", "recurring character designs", "exact title-card layouts"] },
};
// The per-channel copy is the durable one: briefs/edit_dna_v2.json is a fixed path, so studying a
// second channel used to overwrite (and permanently lose) the first channel's completed DNA. Keep
// writing the fixed path — the storyboard stage and PRODUCTION_MASTER.md both name it — but treat
// it as "the channel most recently studied" and keep the authoritative copy beside that channel's
// material. An already-completed per-channel file is never clobbered by a fresh empty template.
const channelDnaPath = path.join(OUT, `study_${slug}`, "edit_dna_v2.json");
const dnaPath = path.join(OUT, "edit_dna_v2.json");
fs.mkdirSync(path.dirname(channelDnaPath), { recursive: true });
if (fs.existsSync(channelDnaPath)) console.error(`NOTE: ${path.relative(ROOT, channelDnaPath)} already exists and was left untouched — delete it to re-template this channel.`);
else fs.writeFileSync(channelDnaPath, JSON.stringify(dna, null, 2));
// Preserve whatever the fixed path currently holds: if it is a DIFFERENT channel's study (the
// agent completes the nulls in place, so it may be finished work), park it under that channel's
// own directory before this run overwrites it.
if (fs.existsSync(dnaPath)) {
  let priorSlug = null;
  try { priorSlug = JSON.parse(fs.readFileSync(dnaPath, "utf8")).slug || null; } catch { /* unparseable — fall through, nothing identifiable to preserve */ }
  if (priorSlug && priorSlug !== slug) {
    const priorPath = path.join(OUT, `study_${priorSlug}`, "edit_dna_v2.json");
    fs.mkdirSync(path.dirname(priorPath), { recursive: true });
    fs.copyFileSync(dnaPath, priorPath);
    console.error(`NOTE: preserved the previous study (${priorSlug}) at ${path.relative(ROOT, priorPath)} before overwriting ${path.relative(ROOT, dnaPath)}.`);
  }
}
fs.writeFileSync(dnaPath, JSON.stringify(dna, null, 2));
console.log(`\nmaterial → briefs/study_${slug}/`);
console.log(`EDIT_DNA v2 template → ${path.relative(ROOT, dnaPath)} (current study) + ${path.relative(ROOT, channelDnaPath)} (per-channel, kept across studies)  (agent completes the nulls, storyboard consumes)`);
if (!PERMITTED) console.log("(no reference downloads — section cut metrics need user-supplied reference files or --i-have-permission)");
