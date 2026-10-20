#!/usr/bin/env node
import {resolveHyperframesBinaries} from "./lib/hyperframes_binaries.mjs";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {execFileSync, spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {bands, parseVttWords, transcriptMetrics} from "./lib/transcript_metrics.mjs";
import {authoringCallCeiling} from "./lib/authoring_call_ceilings.mjs";
import {classifyShots, detectCuts, shotStats, shotTypeMix, SHOT_LABELS, SHOT_SECTIONS, sampleShotFrames} from "./lib/shot_measure.mjs";
import {runLlmTask} from "./lib/llm_client.mjs";
import {withYtDlpJsRuntime} from "./lib/yt_dlp_args.mjs";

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
    if (flag === "--cuts" || flag === "--i-have-permission") {
      result[flag] = true;
      continue;
    }
    if (!["--set", "--out", "--limit", "--episode"].includes(flag)) throw new Error(`unknown argument: ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    result[flag] = value;
  }
  if (result["--cuts"] && !result["--i-have-permission"]) {
    throw Object.assign(new Error("--cuts requires --i-have-permission; downloading reference videos may violate YouTube's Terms of Service."), {exitCode: 2});
  }
  if (result["--i-have-permission"] && !result["--cuts"]) throw new Error("--i-have-permission is only valid with --cuts");
  // Frames go to Gemini under the standing media-review authorization, which needs the episode the benchmark serves.
  if (result["--cuts"] && !/^EP\d{3}$/u.test(String(result["--episode"] || ""))) throw new Error("--cuts requires --episode EP### (media transmission is scoped to an episode)");
  if (!result["--set"] || !result["--out"]) throw new Error("usage: competitor_benchmark.mjs --set <competitor_set.json> --out <dir> [--limit N]");
  if (result["--limit"] !== undefined && (!/^\d+$/u.test(result["--limit"]) || Number(result["--limit"]) < 1)) {
    throw new Error("--limit must be a positive integer");
  }
  return {
    setPath: result["--set"], outDir: result["--out"],
    limit: result["--limit"] === undefined ? null : Number(result["--limit"]),
    cuts: Boolean(result["--cuts"]), permissionAttested: Boolean(result["--i-have-permission"]), episode: result["--episode"] || null,
  };
}

function defaultYtDlpRunner() {
  const bare = spawnSync("yt-dlp", ["--version"], {shell: false, windowsHide: true, encoding: "utf8"});
  const yt = bare.status === 0 ? {cmd: "yt-dlp", pre: []} : {cmd: "python", pre: ["-m", "yt_dlp"]};
  if (yt.cmd === "python") {
    const check = spawnSync("python", ["-m", "yt_dlp", "--version"], {shell: false, windowsHide: true, encoding: "utf8"});
    if (check.status !== 0) throw new Error("yt-dlp is unavailable");
  }
  return args => execFileSync(yt.cmd, [...yt.pre, ...withYtDlpJsRuntime(args)], {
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

function quantileBands(values) {
  const rows = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!rows.length) return {n: 0, p25: null, p50: null, p75: null};
  const at = probability => {
    const position = (rows.length - 1) * probability;
    const lower = Math.floor(position), upper = Math.ceil(position);
    return Math.round(rows[lower] + (rows[upper] - rows[lower]) * (position - lower));
  };
  return {n: rows.length, p25: at(0.25), p50: at(0.5), p75: at(0.75)};
}

function makeMeasuredCutCadence(measured, inherited) {
  return Object.fromEntries(SHOT_SECTIONS.map(section => {
    const sample = measured.map(row => row.stats.sections[section].cutsPerMinute).filter(Number.isFinite);
    if (sample.length < 5) return [section, inherited[section]];
    const row = quantileBands(sample);
    return [section, {p25: row.p25, median: row.p50, p75: row.p75, n: row.n, source: "W692-measured"}];
  }));
}

function makeShotLenBands(measured) {
  const sections = Object.fromEntries(SHOT_SECTIONS.map(section => [section, quantileBands(
    measured.map(row => row.stats.sections[section].shotLenMs.p50).filter(Number.isFinite),
  )]));
  return {
    ...sections,
    wholeVideo: quantileBands(measured.map(row => row.stats.wholeVideo.medianShotMs).filter(Number.isFinite)),
  };
}

function makeShotTypeMixBands(measured) {
  return Object.fromEntries([...SHOT_SECTIONS, "overall"].map(section => [section, Object.fromEntries(SHOT_LABELS.map(label => [
    label,
    bands(measured.map(row => row.mix[section]?.[label])),
  ]))]));
}

function printTables(videos, metricBands, cutCadence, shotLenMs = null, shotTypeMixBands = null) {
  console.log("Video status");
  console.log("videoId | status | views | title");
  for (const video of videos) console.log(`${video.videoId} | ${video.status} | ${video.views ?? ""} | ${video.title}`);
  console.log("Transcript metric bands");
  console.log("metric | n | p25 | p50 | p75");
  for (const [metric, row] of Object.entries(metricBands)) console.log(`${metric} | ${row.n} | ${row.p25 ?? "null"} | ${row.p50 ?? "null"} | ${row.p75 ?? "null"}`);
  console.log("Cut cadence bands");
  console.log("section | n | p25 | median | p75 | source");
  for (const [section, row] of Object.entries(cutCadence)) console.log(`${section} | ${row.n} | ${row.p25} | ${row.median} | ${row.p75} | ${row.source}`);
  if (shotLenMs) {
    console.log("Shot length bands (milliseconds)");
    console.log("section | n | p25 | p50 | p75");
    for (const [section, row] of Object.entries(shotLenMs)) console.log(`${section} | ${row.n} | ${row.p25 ?? "null"} | ${row.p50 ?? "null"} | ${row.p75 ?? "null"}`);
  }
  if (shotTypeMixBands) {
    console.log("Shot type mix bands (share)");
    console.log("section | label | n | p25 | p50 | p75");
    for (const [section, labels] of Object.entries(shotTypeMixBands)) {
      for (const [label, row] of Object.entries(labels)) console.log(`${section} | ${label} | ${row.n} | ${row.p25 ?? "null"} | ${row.p50 ?? "null"} | ${row.p75 ?? "null"}`);
    }
  }
}

function defaultFfmpegRunner(args) {
  const result = spawnSync(resolveHyperframesBinaries().ffmpegPath, args, {shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024});
  if (result.error) throw result.error;
  return result;
}

function defaultShotModel(root, episode) {
  const policy = JSON.parse(fs.readFileSync(path.join(root, "production", "SUPERVISOR_POLICY.json"), "utf8"));
  const ceiling = authoringCallCeiling(policy, "benchmark-shot-classify");
  if (ceiling === null) throw new Error("benchmark-shot-classify has no configured authoring call ceiling");
  let calls = 0;
  return async input => {
    if (calls >= ceiling) throw new Error("benchmark-shot-classify reached its per-episode call ceiling");
    calls++;
    const result = await runLlmTask(root, "benchmark-shot-classify", {...input, episode, transmissionPurpose: "competitor-shot-classification"});
    if (result?.ok === false) throw Object.assign(new Error(`benchmark-shot-classify ${String(result.errorClass || "failed")}: ${String(result.reason || "").slice(0, 200)}`),
      {retryable: result.retryable === true, retryAfterMs: result.retryAfterMs});
    if (typeof result?.text !== "string") throw new Error(`benchmark-shot-classify failed (${String(result?.errorClass || "provider failure")})`);
    return result.text;
  };
}

async function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(file);
    stream.on("data", chunk => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function cleanupMeasurement(refPath, framesDir) {
  const errors = [];
  for (const [target, options] of [[refPath, {force: true}], [framesDir, {recursive: true, force: true}]]) {
    try { fs.rmSync(target, options); }
    catch { errors.push(target); }
  }
  if (errors.length) throw new Error("failed to delete temporary competitor reference or sampled frames");
}

function cachedShotArtifact(file) {
  const artifact = readJson(file);
  if (!artifact || !Array.isArray(artifact.cutsMs) || !artifact.stats?.sections || !Array.isArray(artifact.labels)
    || !artifact.mix || !artifact.mix.overall || typeof artifact.measuredAt !== "string"
    || !/^[a-f0-9]{64}$/u.test(String(artifact.refSha256 || ""))) {
    throw new Error(`cached shot measurement is malformed: ${file}`);
  }
  return artifact;
}

async function measureShots({root, episode = null, videoId, row, durationMs, rawDir, evidenceRoot, invokeYtDlp, runFfmpeg, callModel, now}) {
  const refPath = path.join(evidenceRoot, "ref", `${videoId}.mp4`);
  const framesDir = path.join(evidenceRoot, "frames", videoId);
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  try {
    fs.mkdirSync(path.dirname(refPath), {recursive: true});
    invokeYtDlp([
      "--no-playlist", "-f", "bv*[height<=360]", "--remux-video", "mp4", "--output", refPath, url,
    ]);
    if (!fs.existsSync(refPath) || fs.statSync(refPath).size === 0) throw new Error("yt-dlp did not write the temporary 360p video reference");
    const refSha256 = await sha256File(refPath);
    const cutsMs = detectCuts({refPath, runFfmpeg});
    const stats = shotStats({cutsMs, durationMs});
    const frames = sampleShotFrames({refPath, cutsMs, durationMs, runFfmpeg, outDir: framesDir, maxFrames: 48});
    const model = callModel || defaultShotModel(root, episode);
    const labels = await classifyShots({frames, callModel: model});
    const mix = shotTypeMix(labels, frames.map(frame => frame.section));
    const artifact = {cutsMs, stats, labels, mix, measuredAt: now().toISOString(), refSha256};
    fs.mkdirSync(rawDir, {recursive: true});
    fs.writeFileSync(path.join(rawDir, "shots.json"), `${JSON.stringify(artifact, null, 2)}\n`, "utf8");
    return artifact;
  } finally {
    cleanupMeasurement(refPath, framesDir);
  }
}

function finishBenchmark({options, outDir, videos, metricBands, cutCadence, setBytes, now, shotData = null}) {
  const result = {
    schemaVersion: "BenchmarkV1",
    createdAt: now().toISOString(),
    competitorSet: {path: options.setPath, sha256: crypto.createHash("sha256").update(setBytes).digest("hex")},
    videos,
    bands: metricBands,
    cutCadence,
  };
  if (shotData) {
    result.permissionAttestedBy = "user (DECISIONS 2026-10-20)";
    result.shotLenMs = shotData.shotLenMs;
    result.shotTypeMix = shotData.shotTypeMix;
  }
  fs.mkdirSync(outDir, {recursive: true});
  fs.writeFileSync(path.join(outDir, "benchmark.json"), `${JSON.stringify(result, null, 2)}\n`, "utf8");
  printTables(videos, metricBands, cutCadence, shotData?.shotLenMs || null, shotData?.shotTypeMix || null);
  return result;
}

/** Execute the CLI workflow; injected runners keep tests fully offline. */
export function runCli(argv = process.argv.slice(2), {ytDlpRunner = null, runFfmpeg = null, callModel = null, now = () => new Date()} = {}) {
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
  const videoMeta = new Map();

  for (const row of rows) {
    const videoId = String(row?.id ?? "");
    if (!VIDEO_ID_RE.test(videoId)) throw new Error(`competitor set contains an invalid video id: ${videoId.slice(0, 80)}`);
    const rawDir = path.join(rawRoot, videoId);
    const infoPath = path.join(rawDir, `${videoId}.info.json`);
    const fallbackDurationMs = Number(row.dur) > 0 ? Math.round(Number(row.dur) * 1000) : null;
    let durationMs = fallbackDurationMs;
    let info = null;
    videoMeta.set(videoId, {row, rawDir, get info() { return info; }, get durationMs() { return durationMs; }});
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

      info = readJson(infoPath);
      if (Number(info?.duration) > 0) durationMs = Math.round(Number(info.duration) * 1000);
      const vttPath = chooseEnglishVtt(findVttFiles(rawDir));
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
  const inheritedCutCadence = makeCutCadence(visualMeasurements);
  if (!options.cuts) return finishBenchmark({options, outDir, videos, metricBands, cutCadence: inheritedCutCadence, setBytes, now});

  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
  const evidenceRoot = path.join(root, "build", "runtime", "evidence", "W692");
  const ffmpegRunner = runFfmpeg || defaultFfmpegRunner;
  const measureAll = async () => {
    const measured = [];
    for (const row of rows) {
      const videoId = String(row.id);
      const meta = videoMeta.get(videoId);
      const shotsPath = path.join(meta.rawDir, "shots.json");
      const shots = fs.existsSync(shotsPath)
        ? cachedShotArtifact(shotsPath)
        : await measureShots({
          root, episode: options.episode, videoId, row, durationMs: meta.durationMs, rawDir: meta.rawDir, evidenceRoot,
          invokeYtDlp, runFfmpeg: ffmpegRunner, callModel, now,
        });
      measured.push(shots);
    }
    const cutCadence = makeMeasuredCutCadence(measured, inheritedCutCadence);
    return finishBenchmark({
      options, outDir, videos, metricBands, cutCadence, setBytes, now,
      shotData: {shotLenMs: makeShotLenBands(measured), shotTypeMix: makeShotTypeMixBands(measured)},
    });
  };
  return measureAll();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  Promise.resolve().then(() => runCli()).catch(error => {
    console.error(`competitor benchmark failed: ${String(error?.message || error).split("\n")[0]}`);
    process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
  });
}
