// One-off competitor/render analysis via TwelveLabs (Marengo search + Pegasus analyze).
// Indexes the 5 downloaded reference_videos + our own EP001 chapter renders, runs one
// identical structured "fundamentals" prompt against every video, plus timestamped pattern
// searches for specific idioms, and writes a comparison report.
//
// Two phases, split so the multi-GB uploads never have to ride the VPN this session needs
// only for TwelveLabs' own (geo-blocked) endpoint:
//   node build/tools/analyze_competitors_twelvelabs.mjs --stage   (no VPN -- local -> S3 only)
//   node build/tools/analyze_competitors_twelvelabs.mjs --index   (VPN required -- TwelveLabs calls)
// Add --only <label-substring> to either phase to scope to one file.
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {createTwelveLabsClient} from "./lib/twelvelabs_client.mjs";
import {s3Upload, s3Presign, s3Delete} from "./lib/s3_stage.mjs";

const ROOT = process.cwd();
const STAGE_REGISTRY_PATH = path.join(ROOT, "build/analysis/twelvelabs_stage_registry.json");
const REGISTRY_PATH = path.join(ROOT, "build/analysis/twelvelabs_index_registry.json");
const OUT_JSON = path.join(ROOT, "build/analysis/twelvelabs_competitor_comparison.json");
const OUT_MD = path.join(ROOT, "build/analysis/TWELVELABS_COMPETITOR_ANALYSIS.md");
const INDEX_NAME = "grocery-verdict-competitor-analysis";
const RUN_ID = new Date().toISOString().replace(/[:.]/g, "-");

const MODE = process.argv.includes("--stage") ? "stage" : "index";
const onlyArgIdx = process.argv.indexOf("--only");
const ONLY = onlyArgIdx >= 0 ? process.argv[onlyArgIdx + 1] : null;

function discoverTargets() {
  const competitorDir = path.join(ROOT, "research/reference_videos");
  const competitors = fs.readdirSync(competitorDir)
    .filter((f) => f.endsWith(".mp4"))
    .map((f) => ({file: path.join(competitorDir, f), label: f.replace(/\.mp4$/, ""), group: "competitor"}));

  const chaptersDir = path.join(ROOT, "videos/EP001/chapters");
  const own = fs.readdirSync(chaptersDir)
    .filter((d) => fs.existsSync(path.join(chaptersDir, d, "render.mp4")))
    .sort()
    .map((d) => ({file: path.join(chaptersDir, d, "render.mp4"), label: `EP001_${d}`, group: "own"}));

  const all = [...competitors, ...own];
  return ONLY ? all.filter((t) => t.label.includes(ONLY)) : all;
}

function getDurationSec(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], {encoding: "utf8"});
  return parseFloat(out.trim());
}

function loadJson(p, fallback) {
  if (!fs.existsSync(p)) return fallback;
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return fallback; }
}
function saveJson(p, data) {
  fs.mkdirSync(path.dirname(p), {recursive: true});
  fs.writeFileSync(p, JSON.stringify(data, null, 2) + "\n");
}

const FUNDAMENTALS_SCHEMA = {
  type: "object",
  properties: {
    hookStructure: {type: "string", description: "How the first 15-30s are built: cold-open technique (archival/broadcast excerpt vs direct host cut), pacing, approx shot count in first 30s, any pattern interrupt"},
    cutStyle: {type: "string", description: "Dominant edit idiom: hard cuts vs soft fades vs whip pans, and how consistently"},
    cutFrequencyPerMinute: {type: "number"},
    medianShotLengthSec: {type: "number"},
    shotLengthRange: {type: "string"},
    takeoverStyle: {type: "string", description: "How section/item transitions are staged (full-screen card takeover, wipe, etc.) and typical duration"},
    treatmentVariety: {type: "array", items: {type: "string"}, description: "Distinct still/video motion treatments observed (e.g. parallax, push-in, collage, static hold)"},
    transitionAccents: {type: "array", items: {type: "string"}, description: "Named transition idioms observed between shots (radial blur, light leak, whip, glitch, none)"},
    textCaptionStyle: {type: "string"},
    captionSizeAndPosition: {type: "string"},
    typographyImpression: {type: "string"},
    motionGraphicsStyle: {type: "string"},
    sfxMusicUsage: {type: "string"},
    ctaPlacementAndWording: {type: "string"},
    retentionDevices: {type: "array", items: {type: "string"}, description: "Specific retention techniques (open loops, countdowns, teasers, recaps)"},
    mediaVariety: {type: "string", description: "How varied the visual sourcing feels (stock vs real product vs documents vs archival)"},
    brandingElements: {type: "string"},
    notableDistinctiveTechniques: {type: "array", items: {type: "string"}},
  },
};

const FUNDAMENTALS_PROMPT = `You are a video editor doing shot-by-shot forensic analysis of a YouTube listicle/documentary-style video for a competitor study. Analyze the ENTIRE video (not just the opening) and describe, concretely and specifically (with approximate timestamps where useful), its editorial fundamentals: hook/cold-open structure, cut style and frequency, shot length variety, section/item takeover style, motion-treatment variety on still images, transition accents between shots, on-screen text/caption style and size/position, typography impression, motion-graphics/animation style, SFX and music usage, CTA placement and wording, retention devices, media variety, and branding elements. Be specific and concrete, not generic -- name exact techniques you actually observe, not a generic checklist. Respond ONLY in the given JSON schema.`;

const SEARCH_QUERIES = [
  "radial blur transition between shots",
  "light leak flash accent",
  "collage of multiple photos shown at once on screen",
  "close-up push into a document or product label",
  "parallax floating layered photo with foreground and background moving separately",
  "real news broadcast or headline footage",
  "product package close-up",
  "bold on-screen text callout",
  "rank or comparison card graphic",
  "host or narrator talking to camera",
];

// Phase 1 (no VPN): local -> S3 only. Idempotent -- skips files already staged.
function stageTarget(stageRegistry, target) {
  const norm = path.relative(ROOT, target.file).replace(/\\/g, "/");
  if (stageRegistry.files[norm]?.s3Uri) {
    console.log(`  already staged: ${stageRegistry.files[norm].s3Uri}`);
    return stageRegistry.files[norm];
  }
  const durationSec = getDurationSec(target.file);
  const key = `${RUN_ID}/${norm.replace(/\//g, "_")}`;
  console.log(`  uploading to S3 (${(fs.statSync(target.file).size / 1e6).toFixed(0)}MB)...`);
  const s3Uri = s3Upload(target.file, key);
  stageRegistry.files[norm] = {s3Uri, durationSec, label: target.label, group: target.group, stagedAt: new Date().toISOString()};
  saveJson(STAGE_REGISTRY_PATH, stageRegistry);
  console.log(`  staged: ${s3Uri}`);
  return stageRegistry.files[norm];
}

// Phase 2 (VPN required): presign (cheap, no VPN needed either, done fresh here to avoid
// expiry issues) -> TwelveLabs task-from-url -> poll -> delete the S3 object once ready.
async function ensureIndexed(client, registry, stageRegistry, target) {
  const norm = path.relative(ROOT, target.file).replace(/\\/g, "/");
  const existing = registry.videos[norm];
  if (existing?.videoId && existing?.status === "ready") return existing;

  const staged = stageRegistry.files[norm];
  if (!staged?.s3Uri) throw new Error(`${target.label} was not staged yet -- run with --stage first`);
  const minutes = staged.durationSec / 60;
  client.requireBudget(minutes, target.label);

  let index = await client.findIndexByName(INDEX_NAME);
  if (!index) index = await client.createIndex(INDEX_NAME);
  const indexId = index._id || index.id;

  // Cleanup (S3 delete + stage-registry removal) only runs after indexing is CONFIRMED ready --
  // a bare finally here previously deleted the staged S3 object and registry entry even when
  // createTaskFromUrl/pollTask threw (e.g. a transient AbortError), silently destroying the
  // "staged" state on a failure and forcing a full re-upload on retry.
  const url = s3Presign(staged.s3Uri);
  const task = await client.createTaskFromUrl(indexId, url, {userMetadata: {label: target.label, group: target.group}});
  const taskId = task._id || task.id;
  const done = await client.pollTask(taskId, {intervalMs: 15000, timeoutMs: 90 * 60 * 1000});

  client.recordUsage(minutes, target.label, {file: norm, videoId: done.video_id, indexId});
  registry.videos[norm] = {indexId, videoId: done.video_id, durationSec: staged.durationSec, label: target.label, group: target.group, status: "ready", indexedAt: new Date().toISOString()};
  saveJson(REGISTRY_PATH, registry);

  s3Delete(staged.s3Uri);
  delete stageRegistry.files[norm];
  saveJson(STAGE_REGISTRY_PATH, stageRegistry);

  return registry.videos[norm];
}

async function analyzeVideo(client, entry) {
  const res = await client.analyze(entry.videoId, FUNDAMENTALS_PROMPT, {
    responseFormat: {type: "json_schema", json_schema: FUNDAMENTALS_SCHEMA},
    maxTokens: 4000,
  });
  try { return JSON.parse(res.data); } catch { return {raw: res.data}; }
}

async function searchPatterns(client, entry) {
  const hits = {};
  for (const q of SEARCH_QUERIES) {
    try {
      const res = await client.search(entry.indexId, q, {filterVideoIds: [entry.videoId], pageLimit: 10});
      hits[q] = (res.data || []).map((h) => ({start: h.start, end: h.end, score: h.score ?? h.rank}));
    } catch (e) {
      hits[q] = {error: String(e.message || e)};
    }
  }
  return hits;
}

function writeMarkdownReport(results) {
  const lines = [`# TwelveLabs competitor/render analysis`, ``, `Generated: ${results.generatedAt}`, ``];
  const entries = Object.entries(results.videos);
  for (const group of ["competitor", "own"]) {
    lines.push(`## ${group === "competitor" ? "Competitors" : "Our EP001 chapters"}`, ``);
    for (const [norm, v] of entries.filter(([, v]) => v.group === group)) {
      lines.push(`### ${v.label}`, ``);
      if (v.fundamentals) {
        for (const [k, val] of Object.entries(v.fundamentals)) {
          lines.push(`- **${k}**: ${Array.isArray(val) ? val.join("; ") : val}`);
        }
      }
      if (v.patternHits) {
        lines.push(``, `Pattern hit counts:`);
        for (const [q, hits] of Object.entries(v.patternHits)) {
          lines.push(`- ${q}: ${Array.isArray(hits) ? hits.length : "error"}`);
        }
      }
      lines.push(``);
    }
  }
  fs.mkdirSync(path.dirname(OUT_MD), {recursive: true});
  fs.writeFileSync(OUT_MD, lines.join("\n") + "\n");
}

async function main() {
  const targets = discoverTargets();
  console.log(`Mode: ${MODE}. Targets: ${targets.length}`, targets.map((t) => t.label));

  if (MODE === "stage") {
    const stageRegistry = loadJson(STAGE_REGISTRY_PATH, {files: {}});
    for (const target of targets) {
      console.log(`\n=== ${target.label} (${target.group}) ===`);
      stageTarget(stageRegistry, target);
    }
    console.log("\nStaging done. All files uploaded to S3, no TwelveLabs calls made -- VPN was not needed for this phase.");
    console.log("Next: reconnect the VPN and run with --index.");
    return;
  }

  const client = createTwelveLabsClient(ROOT);
  const registry = loadJson(REGISTRY_PATH, {videos: {}});
  const stageRegistry = loadJson(STAGE_REGISTRY_PATH, {files: {}});
  const results = loadJson(OUT_JSON, {generatedAt: null, videos: {}});

  for (const target of targets) {
    const norm = path.relative(ROOT, target.file).replace(/\\/g, "/");
    console.log(`\n=== ${target.label} (${target.group}) ===`);
    const entry = await ensureIndexed(client, registry, stageRegistry, target);
    console.log(`  indexed: videoId=${entry.videoId}`);

    if (!results.videos[norm]?.fundamentals) {
      console.log("  analyzing fundamentals...");
      const fundamentals = await analyzeVideo(client, entry);
      results.videos[norm] = {...(results.videos[norm] || {}), label: target.label, group: target.group, fundamentals};
      saveJson(OUT_JSON, results);
    }
    if (!results.videos[norm]?.patternHits) {
      console.log("  searching patterns...");
      const patternHits = await searchPatterns(client, entry);
      results.videos[norm].patternHits = patternHits;
      saveJson(OUT_JSON, results);
    }
    console.log(`  usage: ${JSON.stringify(client.usage())}`);
  }

  results.generatedAt = new Date().toISOString();
  saveJson(OUT_JSON, results);
  writeMarkdownReport(results);
  console.log("\nDone. Wrote", OUT_JSON, "and", OUT_MD);
}

main().catch((e) => { console.error("FAILED:", e); process.exit(1); });
