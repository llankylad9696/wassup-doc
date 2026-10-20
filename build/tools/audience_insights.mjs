#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildInsights } from "./lib/audience_insights.mjs";
import { collectChannelComments, normalizeChannelUrl } from "./lib/comments_learn.mjs";
import { redactSecretText } from "./lib/secret_redaction.mjs";

const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function parseArgs(argv) {
  const values = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!flag.startsWith("--")) throw new Error(`unexpected argument: ${flag}`);
    if (values.has(flag)) throw new Error(`duplicate argument: ${flag}`);
    if (flag === "--help") { values.set(flag, "true"); continue; }
    if (!argv[index + 1] || argv[index + 1].startsWith("--")) throw new Error(`missing value for ${flag}`);
    values.set(flag, argv[++index]);
  }
  return values;
}

function readJsonl(file) {
  return fs.readFileSync(file, "utf8").split(/\r?\n/)
    .map((line, index) => ({ line: line.trim(), number: index + 1 }))
    .filter(entry => entry.line)
    .map(entry => {
      try { return JSON.parse(entry.line); }
      catch { throw new Error(`${path.basename(file)} line ${entry.number} is not valid JSON`); }
    });
}

function writeJsonl(file, rows) {
  const content = rows.length ? `${rows.map(row => JSON.stringify(row)).join("\n")}\n` : "";
  fs.writeFileSync(file, content, "utf8");
}

function boundedInteger(values, flag, fallback, maximum) {
  const value = values.has(flag) ? Number(values.get(flag)) : fallback;
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${flag} must be an integer from 1 to ${maximum}`);
  }
  return value;
}

function nonzeroCounts(buckets) {
  return Object.fromEntries(Object.entries(buckets).filter(([, row]) => row.count > 0).map(([id, row]) => [id, row.count]));
}

export async function runAudienceInsightsCli({
  argv = process.argv.slice(2),
  root = process.cwd(),
  env = process.env,
  now,
  collector = collectChannelComments,
  printSummary = true,
} = {}) {
  const values = parseArgs(argv);
  if (values.has("--help")) {
    if (printSummary) console.log("Usage: node build/tools/audience_insights.mjs --channel-slug <slug> (--raw <comments.jsonl> | --channel-url <url> [--max-videos N] [--max-comments N]) --source competitor|own --out <insights.json>");
    return null;
  }
  const allowed = new Set(["--channel-slug", "--raw", "--channel-url", "--max-videos", "--max-comments", "--source", "--out"]);
  for (const flag of values.keys()) if (!allowed.has(flag)) throw new Error(`unknown argument: ${flag}`);
  if (!values.get("--channel-slug")?.trim()) throw new Error("--channel-slug is required");
  if (!values.has("--source") || !["competitor", "own"].includes(values.get("--source"))) throw new Error("--source must be competitor or own");
  if (!values.get("--out")?.trim()) throw new Error("--out is required");
  if (values.has("--raw") === values.has("--channel-url")) throw new Error("provide exactly one of --raw or --channel-url");
  if (values.has("--raw") && (values.has("--max-videos") || values.has("--max-comments"))) {
    throw new Error("--max-videos and --max-comments require --channel-url");
  }

  const outputPath = path.resolve(root, values.get("--out"));
  let rows;
  let rawPath = null;
  let rawCacheReused = false;
  if (values.has("--raw")) {
    const rawPathInput = path.resolve(root, values.get("--raw"));
    if (rawPathInput === outputPath) throw new Error("--raw and --out must be different files");
    rows = readJsonl(rawPathInput);
  } else {
    const channelUrl = normalizeChannelUrl(values.get("--channel-url"));
    const maxVideos = boundedInteger(values, "--max-videos", 100, 1000);
    const maxComments = boundedInteger(values, "--max-comments", 100, 500);
    rawPath = path.join(path.dirname(outputPath), "comments_raw.jsonl");
    const clock = now === undefined ? Date.now() : new Date(now).getTime();
    if (!Number.isFinite(clock)) throw new Error("now must be a valid date");
    if (fs.existsSync(rawPath)) {
      const ageMs = clock - fs.statSync(rawPath).mtimeMs;
      if (ageMs >= 0 && ageMs < CACHE_MAX_AGE_MS) {
        rows = readJsonl(rawPath);
        rawCacheReused = true;
      }
    }
    if (!rawCacheReused) {
      const batch = await collector({
        channelUrl,
        maxVideos,
        maxComments,
        apiKey: env.YOUTUBE_DATA_API_KEY || "",
        root,
        env,
      });
      if (!batch || !Array.isArray(batch.comments)) throw new Error("comment collector returned an invalid comments list");
      rows = batch.comments;
      fs.mkdirSync(path.dirname(rawPath), { recursive: true });
      writeJsonl(rawPath, rows);
    }
  }

  const insights = buildInsights({ rows, source: values.get("--source"), channelSlug: values.get("--channel-slug"), now });
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, `${JSON.stringify(insights, null, 2)}\n`, "utf8");
  const counts = {
    source: insights.source,
    channelSlug: insights.channelSlug,
    commentCount: insights.commentCount,
    videoCount: insights.videoCount,
    questionCount: insights.questions.length,
    correctionCount: insights.corrections.length,
    complaints: nonzeroCounts(insights.complaints),
    praise: nonzeroCounts(insights.praise),
    topicRequestCount: insights.topicRequests.length,
  };
  if (printSummary) console.log(JSON.stringify(counts, null, 2));
  return { insights, counts, rawCacheReused, rawPath, outputPath };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runAudienceInsightsCli().catch(error => {
    console.error(`audience-insights: ${redactSecretText(error?.message || error)}`);
    process.exitCode = 1;
  });
}
