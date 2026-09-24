import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { loadDiskBudgetConfig, probeFreeSpace, recordDiskBudgetLedger } from "./disk_budget.mjs";
import { readSotPolicy } from "./sot_plan.mjs";

const require = createRequire(import.meta.url);

function defaultFfmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try { return require("ffmpeg-static") || null; }
  catch { return null; }
}

export class SotExtractError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = "SotExtractError"; this.code = code; this.details = details; }
}

function isYoutubeUrl(value) {
  try { return /(^|\.)youtube\.com$|(^|\.)youtu\.be$/i.test(new URL(value).hostname); }
  catch { return false; }
}

export function buildSotDownloadArgs({ sourceUrl, startSec, endSec, outputTemplate, audioOnly = false, maxAttempts = null, ffmpegPath = null, downloadPolicy = readSotPolicy().download } = {}) {
  const start = Number(startSec), end = Number(endSec), seconds = end - start;
  let parsedSource;
  try { parsedSource = new URL(sourceUrl); } catch { throw new SotExtractError("SOT_SOURCE_URL_INVALID", "SOT source URL must be absolute HTTPS"); }
  if (parsedSource.protocol !== "https:" || !Number.isFinite(start) || start < 0 || !Number.isFinite(end) || seconds <= 0 || seconds > Number(downloadPolicy.maxSectionSeconds)) throw new SotExtractError("SOT_WINDOW_INVALID", "SOT source window must be positive, finite, HTTPS, and within the configured section cap");
  if (!outputTemplate) throw new SotExtractError("SOT_OUTPUT_REQUIRED", "SOT section output template is required");
  const retryCount = Number(maxAttempts ?? downloadPolicy.maximumAttempts);
  if (!Number.isInteger(retryCount) || retryCount < 1 || retryCount > 5) throw new SotExtractError("SOT_RETRY_POLICY_INVALID", "SOT retry count must be an integer from 1 to 5");
  const internalRetryCount = isYoutubeUrl(sourceUrl) ? 0 : retryCount;
  const args = [
    "--ignore-config", "--no-warnings", "--no-playlist", "--max-downloads", "1",
    "--download-sections", "*" + start.toFixed(3) + "-" + end.toFixed(3),
    "--force-keyframes-at-cuts", "--output", outputTemplate,
    "--sleep-requests", String(downloadPolicy.sleepRequestsSeconds),
    "--sleep-interval", String(downloadPolicy.sleepIntervalSeconds), "--max-sleep-interval", String(downloadPolicy.maxSleepIntervalSeconds),
    "--retries", String(internalRetryCount), "--fragment-retries", String(internalRetryCount), "--extractor-retries", String(internalRetryCount),
    "--retry-sleep", "http:linear=" + downloadPolicy.retrySleepStartSeconds + ":" + downloadPolicy.retrySleepEndSeconds,
    "--retry-sleep", "fragment:linear=" + downloadPolicy.retrySleepStartSeconds + ":" + downloadPolicy.retrySleepEndSeconds,
  ];
  if (ffmpegPath) args.push("--ffmpeg-location", ffmpegPath);
  if (audioOnly) args.push("--format", "bestaudio/best", "--extract-audio", "--audio-format", "wav");
  else args.push(
    "--format", "bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a][acodec^=mp4a]/b[ext=mp4]",
    "--format-sort", "res,codec:h264,acodec:aac", "--merge-output-format", "mp4",
  );
  args.push(sourceUrl);
  return args;
}

function isChallenge(text) {
  return /sign in to confirm|not a bot|http error 429|too many requests|\b429\b/i.test(String(text || ""));
}

function sha256File(file) { return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"); }

function ensureSotDiskBudget({ root, seconds, audioOnly, expectedBytes = null } = {}) {
  const config = loadDiskBudgetConfig(root);
  const free = probeFreeSpace(root);
  const reserveBytes = Number(config.hardFloorBytes || 0);
  const estimate = Number(expectedBytes) > 0 ? Number(expectedBytes) : Math.ceil(Number(seconds) * (audioOnly ? 512_000 : 8_000_000));
  const available = Number(free.freeBytes ?? free.availableBytes ?? 0);
  if (!free.ok || available - reserveBytes < estimate) {
    recordDiskBudgetLedger(root, { operation: "sot-section-download", status: "blocked", projectedBytes: estimate, availableBytes: available, hardFloorBytes: reserveBytes, lifetimeClass: "transient-candidate" }, config);
    throw new SotExtractError("SOT_DISK_BUDGET", "SOT section download would cross the configured disk reserve", { estimateBytes: estimate, availableBytes: available, hardFloorBytes: reserveBytes });
  }
  return { config, estimate, available, reserveBytes };
}

export async function extractSotSection({
  root = process.cwd(), sourceUrl, startSec, endSec, audioOnly = false, outputDir = null,
  ytDlpPath = process.env.YT_DLP_PATH || path.join(root, "build", "runtime", "bin", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"),
  ffmpegPath = defaultFfmpegPath(),
  runner = spawnSync, cooldownRecorder = null, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)),
  expectedBytes = null, maxAttempts = null,
} = {}) {
  const downloadPolicy = readSotPolicy(root).download;
  const youtubeSource = isYoutubeUrl(sourceUrl);
  if (youtubeSource && typeof cooldownRecorder !== "function") {
    throw new SotExtractError("SOT_COOLDOWN_HANDLER_REQUIRED", "YouTube section extraction requires the persistent host cooldown adapter before network dispatch");
  }
  const retryCount = Number(maxAttempts ?? downloadPolicy.maximumAttempts);
  if (!Number.isInteger(retryCount) || retryCount < 1 || retryCount > Number(downloadPolicy.maximumAttempts)) {
    throw new SotExtractError("SOT_RETRY_POLICY_INVALID", "SOT retry count is outside the configured bounded policy");
  }
  const seconds = Number(endSec) - Number(startSec);
  const budget = ensureSotDiskBudget({ root, seconds, audioOnly, expectedBytes });
  const parent = outputDir || path.join(root, "build", "runtime", "media-cache", "sot");
  fs.mkdirSync(parent, { recursive: true });
  const workDir = fs.mkdtempSync(path.join(parent, "window-"));
  const outputTemplate = path.join(workDir, "source.%(ext)s");
  const args = buildSotDownloadArgs({ sourceUrl, startSec, endSec, outputTemplate, audioOnly, maxAttempts: retryCount, ffmpegPath, downloadPolicy });
  let lastText = "";
  let completed = false;
  try {
    for (let attempt = 1; attempt <= retryCount; attempt++) {
      const result = runner(ytDlpPath, args, { encoding: "utf8", windowsHide: true, shell: false, timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
      lastText = String(result.stderr || result.error?.message || "");
      if (result.status === 0) {
        const files = fs.readdirSync(workDir).map(name => path.join(workDir, name)).filter(file => /\.(?:mp4|mkv|webm|wav|m4a|mp3)$/i.test(file));
        if (!files.length) throw new SotExtractError("SOT_DOWNLOAD_EMPTY", "yt-dlp reported success but no section file was written", { stdout: result.stdout, stderr: result.stderr });
        const file = files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
        const bytes = fs.statSync(file).size;
        if (bytes > budget.estimate) throw new SotExtractError("SOT_SECTION_OVER_BUDGET", "downloaded SOT section exceeded its reserved byte estimate", { bytes, estimate: budget.estimate });
        const sourceSha256 = sha256File(file);
        recordDiskBudgetLedger(root, { operation: "sot-section-download", status: "completed", path: path.relative(root, file).replaceAll("\\", "/"), bytes, sourceUrl, startSec: Number(startSec), endSec: Number(endSec), lifetimeClass: downloadPolicy.temporaryLifetime, sha256: sourceSha256 }, budget.config);
        completed = true;
        return {
          file, bytes, sha256: sourceSha256, startSec: Number(startSec), endSec: Number(endSec), durationSec: seconds,
          lifetimeClass: downloadPolicy.temporaryLifetime,
          dispose() {
            if (fs.existsSync(workDir)) {
              fs.rmSync(workDir, { recursive: true, force: true });
              recordDiskBudgetLedger(root, { operation: "sot-section-eviction", status: "completed", path: path.relative(root, file).replaceAll("\\", "/"), bytes, sourceUrl, sourceSha256, lifetimeClass: downloadPolicy.temporaryLifetime, retentionState: "evicted-with-recipe", refetchRecipe: { sourceUrl, startSec: Number(startSec), endSec: Number(endSec), audioOnly } }, budget.config);
            }
          },
        };
      }
      if (isChallenge(lastText)) {
        const isYoutube = youtubeSource;
        const reason = /429|too many requests/i.test(lastText) ? "http-429" : "youtube-challenge";
        if (isYoutube) {
          if (typeof cooldownRecorder === "function") {
            try { await cooldownRecorder({ hostClass: "youtube", sourceUrl, reason, text: lastText }); }
            catch (error) { throw new SotExtractError("SOT_COOLDOWN_PERSIST_FAILED", "YouTube cooldown could not be persisted", { cause: error, sourceUrl, hostClass: "youtube" }); }
          }
          recordDiskBudgetLedger(root, { operation: "sot-section-download", status: "cooldown", sourceUrl, startSec: Number(startSec), endSec: Number(endSec), attempt, hostClass: "youtube", reason }, budget.config);
          throw new SotExtractError("YOUTUBE_COOLDOWN", "YouTube returned a sign-in challenge or 429; request stopped", { attempt, sourceUrl, hostClass: "youtube", cooldownRecorded: typeof cooldownRecorder === "function", message: lastText.slice(0, 1200) });
        }
        recordDiskBudgetLedger(root, { operation: "sot-section-download", status: "cooldown", sourceUrl, startSec: Number(startSec), endSec: Number(endSec), attempt, reason, hostClass: new URL(sourceUrl).hostname }, budget.config);
        throw new SotExtractError("SOT_SOURCE_COOLDOWN", "Source returned a challenge or 429; request stopped", { attempt, sourceUrl, host: new URL(sourceUrl).hostname, message: lastText.slice(0, 1200) });
      }
      if (fs.existsSync(workDir)) fs.rmSync(workDir, { recursive: true, force: true });
      fs.mkdirSync(workDir, { recursive: true });
      if (attempt < retryCount) await sleep(Number(downloadPolicy.retryBaseMs) * (2 ** (attempt - 1)));
    }
    throw new SotExtractError("SOT_DOWNLOAD_FAILED", "yt-dlp failed after bounded retries: " + lastText.slice(0, 1000), { attempts: retryCount, sourceUrl });
  } catch (error) {
    if (!(error instanceof SotExtractError)) throw new SotExtractError("SOT_DOWNLOAD_FAILED", error.message, { cause: error });
    throw error;
  } finally {
    // On a failed download there is no deliverable raw source to retain.
    if (!completed && fs.existsSync(workDir)) fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export async function withSotSection(options, consume) {
  if (typeof consume !== "function") throw new TypeError("SOT section consumer callback is required");
  const section = await extractSotSection(options);
  try { return await consume(section); }
  finally { section.dispose(); }
}

export function classifySotDownloadFailure(error) {
  const message = String(error?.message || error || "");
  if (error?.code === "SOT_SOURCE_COOLDOWN") return { type: "provider-cooldown", host: error.details?.host || null, retryable: false, reason: "source-challenge-or-429" };
  if (error?.code === "YOUTUBE_COOLDOWN" || isChallenge(message)) return { type: "provider-cooldown", hostClass: "youtube", retryable: false, reason: "challenge-or-429" };
  if (error?.code === "SOT_DISK_BUDGET") return { type: "resource-deficit", retryable: false, reason: "disk-budget" };
  if (error?.code === "SOT_DOWNLOAD_FAILED") return { type: "transport-failure", retryable: false, reason: "bounded-retries-exhausted" };
  return { type: "source-failure", retryable: false, reason: error?.code || "unknown" };
}
