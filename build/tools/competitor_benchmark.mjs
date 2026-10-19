#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {bands, parseVttWords, transcriptMetrics} from "./lib/transcript_metrics.mjs";

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{1,64}$/u;
const METRIC_PATHS = Object.freeze([
  "wpm.overall", "wpm.hook_0_30s", "wpm.build_30_120s", "wpm.body", "wpm.final_60s",
  "hook.wordsFirst30s", "hook.firstQuestionMs", "hook.promiseCount60s", "hook.specificsFirst60s", "hook.firstNamedEntityMs",
  "openLoopsPerMin", "patternInterruptsPerMin", "sentenceWords.p25", "sentenceWords.p50", "sentenceWords.p75",
  "chapters.count", "chapters.meanMs", "durationMs",
]);
const CUT_SECTIONS = Object.freeze(["hook_0_30s", "build_30_120s", "body", "final_60s"]);

function parseArgs(argv) {
  const result = {};
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (!["--set", "--out", "--limit"].includes(flag)) throw new Error(`unknown argument: ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    result[flag] = value;
  }
  if (!result["--set"] || !result["--out"]) throw new Error("usage: competitor_benchmark.mjs --set <competitor_set.json> --out <dir> [--limit N]");
  if (result["--limit"] !== undefined && (!/^\d+$/u.test(result["--limit"]) || Number(result["--limit"]) < 1)) {
    throw new Error("--limit must be a positive integer");
  }
  return {setPath: result["--set"], outDir: result["--out"], limit: result["--limit"] === undefined ? null : Number(result["--limit"])};
}

function defaultYtDlpRunner() {
  const bare = spawnSync("yt-dlp", ["--version"], {shell: false, windowsHide: true, encoding: "utf8"});
  const yt = bare.status === 0 ? {cmd: "yt-dlp", pre: []} : {cmd: "python", pre: ["-m", "yt_dlp"]};
  if (yt.cmd === "python") {
    const check = spawnSync("python", ["-m", "yt_dlp", "--version"], {shell: false, windowsHide: true, encoding: "utf8"});
    if (check.status !== 0) throw new Error("yt-dlp is unavailable");
  }
  return args => execFileSync(yt.cmd, [...yt.pre, ...args], {
    shell: false,
    windowsHide: true,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "ignore", "pipe"],
  });
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function findVttFiles(rawDir) {
  return fs.readdirSync(rawDir, {withFileTypes: true})
    .filter(entry => entry.isFile() && entry.name.toLowerCase().endsWith(".vtt"))
    .map(entry => path.join(rawDir, entry.name))
    .sort((a, b) => a.localeCompare(b));
}

function chooseEnglishVtt(files) {
  // Prefer human captions (punctuated, no rolling repeats): an English file without inline word timestamps, then auto captions,
  // never the "-orig" duplicate when another English file exists (2026-10-20).
  const english = files.filter(file => /(?:\.en(?:[-_.][^.]*)?)\.vtt$/iu.test(path.basename(file)));
  const isAuto = file => /<\d{2}:\d{2}:\d{2}\.\d{3}>|<c>/u.test(fs.readFileSync(file, "utf8").slice(0, 20000));
  const manual = english.filter(file => !isAuto(file));
  const auto = english.filter(file => isAuto(file) && !/-orig\.vtt$/iu.test(file));
  return manual[0] || auto[0] || english[0] || files[0] || null;
}

function chaptersFromInfo(info) {
  return Array.isArray(info?.chapters) ? info.chapters : [];
}

function metricAt(metrics, dottedPath) {
  return dottedPath.split(".").reduce((value, part) => value?.[part], metrics);
}

function makeCutCadence(visualMeasurements) {
  const aggregate = visualMeasurements?.aggregate;
  if (!aggregate || typeof aggregate !== "object") throw new Error("visual_measurements.json is missing aggregate section cadence");
  return Object.fromEntries(CUT_SECTIONS.map(section => {
    const source = aggregate[section]?.cutsPerMinute;
    if (!source || ![source.p25, source.median, source.p75, source.n].every(Number.isFinite)) {
      throw new Error(`visual_measurements.json is missing ${section}.cutsPerMinute bands`);
    }
    return [section, {p25: source.p25, median: source.median, p75: source.p75, n: source.n, source: "W49-VISCOMP"}];
  }));
}

function printTables(videos, metricBands, cutCadence) {
  console.log("Video status");
  console.log("videoId | status | views | title");
  for (const video of videos) console.log(`${video.videoId} | ${video.status} | ${video.views ?? ""} | ${video.title}`);
  console.log("Transcript metric bands");
  console.log("metric | n | p25 | p50 | p75");
  for (const [metric, row] of Object.entries(metricBands)) console.log(`${metric} | ${row.n} | ${row.p25 ?? "null"} | ${row.p50 ?? "null"} | ${row.p75 ?? "null"}`);
  console.log("Cut cadence bands (source W49-VISCOMP)");
  console.log("section | n | p25 | median | p75");
  for (const [section, row] of Object.entries(cutCadence)) console.log(`${section} | ${row.n} | ${row.p25} | ${row.median} | ${row.p75}`);
}

/** Execute the CLI workflow; runner injection keeps tests fully offline. */
export function runCli(argv = process.argv.slice(2), {ytDlpRunner = null, now = () => new Date()} = {}) {
  const options = parseArgs(argv);
  const setPath = path.resolve(options.setPath);
  const setBytes = fs.readFileSync(setPath);
  const competitorSet = JSON.parse(setBytes.toString("utf8"));
  if (!Array.isArray(competitorSet.videos) || !competitorSet.videos.length) throw new Error("competitor set must contain a non-empty videos array");
  const rows = options.limit === null ? competitorSet.videos : competitorSet.videos.slice(0, options.limit);
  const outDir = path.resolve(options.outDir);
  const rawRoot = path.join(outDir, "raw");
  fs.mkdirSync(rawRoot, {recursive: true});
  let runner = ytDlpRunner;
  const invokeYtDlp = args => {
    if (!runner) runner = defaultYtDlpRunner();
    runner(args);
  };
  const videos = [];

  for (const row of rows) {
    const videoId = String(row?.id ?? "");
    if (!VIDEO_ID_RE.test(videoId)) throw new Error(`competitor set contains an invalid video id: ${videoId.slice(0, 80)}`);
    const rawDir = path.join(rawRoot, videoId);
    const infoPath = path.join(rawDir, `${videoId}.info.json`);
    try {
      const cacheExists = fs.existsSync(rawDir) && fs.readdirSync(rawDir).length > 0;
      if (!cacheExists) {
        fs.mkdirSync(rawDir, {recursive: true});
        const outputTemplate = path.join(rawDir, `${videoId}.%(ext)s`);
        invokeYtDlp([
          "--skip-download", "--write-auto-subs", "--write-subs", "--sub-langs", "en.*", "--sub-format", "vtt",
          "--write-info-json", "--no-playlist", "--output", outputTemplate,
          `https://www.youtube.com/watch?v=${videoId}`,
        ]);
      }

      const info = readJson(infoPath);
      const vttPath = chooseEnglishVtt(findVttFiles(rawDir));
      const fallbackDurationMs = Number(row.dur) > 0 ? Math.round(Number(row.dur) * 1000) : null;
      const durationMs = Number(info?.duration) > 0 ? Math.round(Number(info.duration) * 1000) : fallbackDurationMs;
      const title = String(info?.title || row.title || videoId);
      const rawViews = info?.view_count ?? row.views;
      const views = Number.isFinite(Number(rawViews)) ? Number(rawViews) : null;
      if (!vttPath) {
        videos.push({videoId, title, views, status: "no-subtitles", metrics: null});
        continue;
      }
      if (!durationMs) throw new Error("video duration is unavailable");
      const words = parseVttWords(fs.readFileSync(vttPath, "utf8"));
      if (!words.length) {
        videos.push({videoId, title, views, status: "no-subtitles", metrics: null});
        continue;
      }
      videos.push({videoId, title, views, status: "ok", metrics: transcriptMetrics({words, durationMs, chapters: chaptersFromInfo(info)})});
    } catch {
      videos.push({videoId, title: String(row.title || videoId), views: Number.isFinite(Number(row.views)) ? Number(row.views) : null, status: "error", metrics: null});
    }
  }

  const validMetrics = videos.filter(video => video.status === "ok" && video.metrics).map(video => video.metrics);
  const metricBands = Object.fromEntries(METRIC_PATHS.map(metric => [metric, bands(validMetrics.map(metrics => metricAt(metrics, metric)))]));
  const visualPath = path.resolve(path.dirname(setPath), "..", "visual_measurements.json");
  const visualMeasurements = readJson(visualPath);
  if (!visualMeasurements) throw new Error(`visual measurements file is missing: ${visualPath}`);
  const cutCadence = makeCutCadence(visualMeasurements);
  const result = {
    schemaVersion: "BenchmarkV1",
    createdAt: now().toISOString(),
    competitorSet: {path: options.setPath, sha256: crypto.createHash("sha256").update(setBytes).digest("hex")},
    videos,
    bands: metricBands,
    cutCadence,
  };
  fs.mkdirSync(outDir, {recursive: true});
  fs.writeFileSync(path.join(outDir, "benchmark.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  printTables(videos, metricBands, cutCadence);
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try { runCli(); }
  catch (error) {
    console.error(`competitor benchmark failed: ${String(error?.message || error).split("\n")[0]}`);
    process.exitCode = 1;
  }
}
