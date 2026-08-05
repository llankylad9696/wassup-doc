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

const ROOT = process.cwd();
import { autoLogInvocation } from "./lib/invocation_log.mjs";
autoLogInvocation("study_competitor.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const urls = argv.filter(a => /^https?:/.test(a));
const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
if (!urls.length) { console.error('usage: study_competitor.mjs <youtube-url> [<url2> ...] [--slug name] [--i-have-permission]'); process.exit(2); }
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
for (const url of urls) {
  console.log(`\n━━━ fetching metadata + auto-subs: ${url}`);
  const meta = JSON.parse(yt(["-J", "--no-download", url]));
  slug ||= (meta.channel || meta.uploader || "channel").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 32);
  const base = path.join(OUT, `study_${slug}`, (meta.id || String(videos.length)));
  fs.mkdirSync(base, { recursive: true });
  try {
    yt(["--skip-download", "--write-auto-subs", "--write-subs", "--sub-langs", "en.*,de.*", "--sub-format", "vtt", "-o", path.join(base, "subs"), url], { stdio: "pipe" });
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
        const SECTIONS = [["hook_0_30s", 0, 30], ["build_30_120s", 30, 120], ["body", 120, Math.max(120, D - 60)], ["final_60s", Math.max(120, D - 60), D]];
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
const dnaPath = path.join(OUT, "edit_dna_v2.json");
fs.writeFileSync(dnaPath, JSON.stringify(dna, null, 2));
console.log(`\nmaterial → briefs/study_${slug}/`);
console.log(`EDIT_DNA v2 template → ${path.relative(ROOT, dnaPath)}  (agent completes the nulls, storyboard consumes)`);
if (!PERMITTED) console.log("(no reference downloads — section cut metrics need user-supplied reference files or --i-have-permission)");
