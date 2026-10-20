import fs from "node:fs";
import path from "node:path";

export const SHOT_SECTIONS = Object.freeze(["hook_0_30s", "build_30_120s", "body", "final_60s"]);
export const SHOT_LABELS = Object.freeze([
  "archival-film", "archival-photo", "modern-footage", "aerial-drone", "map",
  "diagram-or-3d", "text-card", "talking-head", "ai-generated-look", "other",
]);

function positiveDuration(durationMs) {
  const duration = Number(durationMs);
  if (!Number.isFinite(duration) || duration <= 0) throw new TypeError("durationMs must be positive");
  return duration;
}

function sectionBounds(durationMs) {
  const duration = positiveDuration(durationMs);
  const finalStart = Math.max(120_000, duration - 60_000);
  return {
    hook_0_30s: [0, Math.min(30_000, duration)],
    build_30_120s: [Math.min(30_000, duration), Math.min(120_000, duration)],
    body: [Math.min(120_000, duration), Math.min(finalStart, duration)],
    final_60s: [Math.min(finalStart, duration), duration],
  };
}

function cleanCuts(cutsMs, durationMs) {
  const duration = positiveDuration(durationMs);
  if (!Array.isArray(cutsMs)) throw new TypeError("cutsMs must be an array");
  return [...new Set(cutsMs.map(Number).filter(value => Number.isFinite(value) && value > 0 && value < duration))]
    .sort((a, b) => a - b);
}

function quantile(values, probability) {
  const sorted = [...values].filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const position = (sorted.length - 1) * probability;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return Math.round(sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower));
}

function shotLengths(startMs, endMs, cutsMs) {
  if (endMs <= startMs) return [];
  const points = [startMs, ...cutsMs.filter(value => value > startMs && value < endMs), endMs];
  return points.slice(1).map((point, index) => point - points[index]).filter(value => value > 0);
}

function ffmpegResult(runFfmpeg, args) {
  if (typeof runFfmpeg !== "function") throw new TypeError("runFfmpeg must be a function");
  const result = runFfmpeg(args);
  if (result?.error) throw result.error;
  if (result && Number.isInteger(result.status) && result.status !== 0) {
    throw new Error(`ffmpeg failed with status ${result.status}`);
  }
  return result || {};
}

/** Detect scene changes using the legacy study_competitor ffmpeg scene threshold and pts_time output. */
export function detectCuts({refPath, runFfmpeg, threshold = 0.30} = {}) {
  if (typeof refPath !== "string" || !refPath) throw new TypeError("refPath is required");
  if (!Number.isFinite(Number(threshold)) || Number(threshold) <= 0 || Number(threshold) >= 1) {
    throw new TypeError("threshold must be between zero and one");
  }
  const result = ffmpegResult(runFfmpeg, [
    "-hide_banner", "-i", refPath,
    "-vf", `select='gt(scene,${Number(threshold).toFixed(2)})',metadata=print`,
    "-f", "null", "-",
  ]);
  const output = `${result.stderr || ""}\n${result.stdout || ""}`;
  const cuts = [...output.matchAll(/pts_time:([\d.]+)/gu)]
    .map(match => Math.round(Number(match[1]) * 1000))
    .filter(Number.isFinite);
  return [...new Set(cuts)].sort((a, b) => a - b);
}

/** Measure section cut cadence and clipped shot lengths, plus whole-video shot count and median. */
export function shotStats({cutsMs, durationMs} = {}) {
  const duration = positiveDuration(durationMs);
  const cuts = cleanCuts(cutsMs, duration);
  const bounds = sectionBounds(duration);
  const sections = Object.fromEntries(SHOT_SECTIONS.map(section => {
    const [startMs, endMs] = bounds[section];
    const inSection = endMs > startMs ? cuts.filter(cut => cut >= startMs && cut < endMs) : [];
    const lengths = shotLengths(startMs, endMs, cuts);
    return [section, {
      cuts: inSection.length,
      cutsPerMinute: endMs > startMs ? Math.round((inSection.length * 60_000 / (endMs - startMs)) * 10) / 10 : null,
      shotLenMs: {
        p25: quantile(lengths, 0.25),
        p50: quantile(lengths, 0.50),
        p75: quantile(lengths, 0.75),
      },
    }];
  }));
  const allLengths = shotLengths(0, duration, cuts);
  return {
    sections,
    wholeVideo: {shots: allLengths.length, medianShotMs: quantile(allLengths, 0.50)},
  };
}

function normalizeFrameSections(durationMs, timeMs) {
  const bounds = sectionBounds(durationMs);
  return SHOT_SECTIONS.find(section => timeMs >= bounds[section][0] && timeMs < bounds[section][1]) || null;
}

function intervalForTime(intervals, timeMs) {
  const index = intervals.findIndex(interval => timeMs >= interval.startMs && timeMs < interval.endMs);
  return index < 0 ? intervals.length - 1 : index;
}

/** Sample evenly-spaced video times at their containing shot's midpoint into a disposable directory. */
export function sampleShotFrames({refPath, cutsMs, durationMs, runFfmpeg, outDir, maxFrames = 48} = {}) {
  const duration = positiveDuration(durationMs);
  if (typeof refPath !== "string" || !refPath) throw new TypeError("refPath is required");
  if (typeof outDir !== "string" || !outDir) throw new TypeError("outDir is required");
  if (!Number.isInteger(maxFrames) || maxFrames < 1) throw new TypeError("maxFrames must be a positive integer");
  const cuts = cleanCuts(cutsMs, duration);
  const points = [0, ...cuts, duration];
  const intervals = points.slice(1).map((endMs, index) => ({startMs: points[index], endMs}));
  const sampleCount = Math.min(maxFrames, intervals.length);
  const chosen = [];
  const seen = new Set();
  for (let index = 0; index < sampleCount; index++) {
    const targetMs = duration * (index + 0.5) / sampleCount;
    const shotIndex = intervalForTime(intervals, targetMs);
    if (seen.has(shotIndex)) continue;
    seen.add(shotIndex);
    const interval = intervals[shotIndex];
    chosen.push({shotIndex, timeMs: Math.round((interval.startMs + interval.endMs) / 2)});
  }

  fs.mkdirSync(outDir, {recursive: true});
  return chosen.map((sample, index) => {
    const framePath = path.join(outDir, `shot-${String(index).padStart(3, "0")}.jpg`);
    ffmpegResult(runFfmpeg, [
      "-hide_banner", "-loglevel", "error", "-ss", (sample.timeMs / 1000).toFixed(3),
      "-i", refPath, "-frames:v", "1", "-vf", "scale=320:-1", "-q:v", "2", "-y", framePath,
    ]);
    if (!fs.existsSync(framePath) || fs.statSync(framePath).size === 0) throw new Error("ffmpeg did not write a sampled JPEG frame");
    return {
      index,
      shotIndex: sample.shotIndex,
      timeMs: sample.timeMs,
      section: normalizeFrameSections(duration, sample.timeMs),
      path: framePath,
    };
  });
}

function modelPayload(result) {
  if (result && Array.isArray(result.labels)) return result;
  const text = typeof result === "string" ? result : result?.text;
  if (typeof text !== "string") throw new Error("shot classifier returned no JSON text");
  const normalized = text.trim().replace(/^```(?:json)?\s*/iu, "").replace(/\s*```$/u, "");
  try { return JSON.parse(normalized); }
  catch {
    // A reply with prose around the object still carries it: parse the outermost {...} once before failing.
    const start = normalized.indexOf("{"), end = normalized.lastIndexOf("}");
    if (start >= 0 && end > start) { try { return JSON.parse(normalized.slice(start, end + 1)); } catch { /* fall through */ } }
    throw new Error(`shot classifier returned malformed JSON (starts: ${JSON.stringify(normalized.slice(0, 120))})`);
  }
}

/** Classify sampled JPEGs in batches of twelve; unrecognized labels normalize to other. */
export const SHOT_CLASSIFY_ATTEMPTS = 3;
// Free-tier Gemini sheds load with brief 503s; llm_client then holds the model for its retryAfterMs (60 s). A retryable
// provider failure waits that long (5 s - 180 s) and tries again, up to this many times per batch (2026-10-20: three
// immediate retries into the cooldown failed the whole benchmark while the provider was healthy).
export const SHOT_TRANSIENT_ATTEMPTS = 5;
const transientWaitMs = error => Math.min(180_000, Math.max(5_000, Number(error?.retryAfterMs) || 60_000));

export async function classifyShots({frames, callModel, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
  if (!Array.isArray(frames)) throw new TypeError("frames must be an array");
  if (typeof callModel !== "function") throw new TypeError("callModel must be a function");
  const output = [];
  const seenIndexes = new Set();
  for (let offset = 0; offset < frames.length; offset += 12) {
    const batch = frames.slice(offset, offset + 12);
    const indexes = batch.map((frame, localIndex) => Number.isInteger(frame?.index) ? frame.index : offset + localIndex);
    if (indexes.some(index => index < 0 || seenIndexes.has(index))) throw new Error("sampled frame indexes must be unique non-negative integers");
    const media = batch.map((frame, localIndex) => {
      const base64 = frame?.base64 || (frame?.path ? fs.readFileSync(frame.path).toString("base64") : null);
      if (typeof base64 !== "string" || !base64) throw new Error(`sampled frame ${indexes[localIndex]} has no JPEG bytes`);
      return {mimeType: "image/jpeg", base64, label: `Frame index ${indexes[localIndex]}`};
    });
    const userText = [
      `Classify every supplied frame exactly once. Frames and their indexes: ${indexes.join(", ")}.`,
      `Return JSON only in this shape: {"labels":[{"index":0,"label":"other"}]}.`,
      `Use one exact label from: ${SHOT_LABELS.join(", ")}. Preserve each supplied index. Use "other" when uncertain.`,
    ].join("\n");
    // A malformed or incomplete reply is retried (up to SHOT_CLASSIFY_ATTEMPTS calls per batch) before the measurement fails.
    let byIndex = null, lastError = null;
    let transientFailures = 0;
    for (let attempt = 1; attempt <= SHOT_CLASSIFY_ATTEMPTS && !byIndex; attempt++) {
      try {
        const parsed = modelPayload(await callModel({
          systemText: "Classify documentary video shots from their visual content. Do not infer factual provenance from appearance. Return only the requested JSON.",
          userText,
          media,
          jsonMode: true,
          // The LLM response cache is keyed by prompt + media: a retry must request a fresh answer, not replay the bad one.
          ...(attempt > 1 ? {disableCache: true} : {}),
        }));
        if (!Array.isArray(parsed.labels)) throw new Error("shot classifier JSON must include labels[]");
        const labels = new Map();
        for (const item of parsed.labels) {
          if (!Number.isInteger(item?.index) || !indexes.includes(item.index) || labels.has(item.index) || typeof item.label !== "string") {
            throw new Error("shot classifier returned a missing, duplicate, or unexpected frame index");
          }
          const candidate = item.label.trim().toLowerCase();
          labels.set(item.index, SHOT_LABELS.includes(candidate) ? candidate : "other");
        }
        const missing = indexes.find(index => !labels.has(index));
        if (missing !== undefined) throw new Error(`shot classifier omitted frame index ${missing}`);
        byIndex = labels;
      } catch (error) {
        lastError = error;
        console.error(`shot classifier attempt ${attempt}/${SHOT_CLASSIFY_ATTEMPTS} for frames ${indexes[0]}-${indexes.at(-1)}: ${String(error?.message || error).slice(0, 200)}`);
        if (error?.retryable === true && ++transientFailures < SHOT_TRANSIENT_ATTEMPTS) {
          const waitMs = transientWaitMs(error);
          console.error(`shot classifier: provider temporarily unavailable; waiting ${Math.round(waitMs / 1000)} s before retrying (${transientFailures}/${SHOT_TRANSIENT_ATTEMPTS - 1})`);
          await sleep(waitMs);
          attempt--; // a transient provider failure does not use up a malformed-reply attempt
        }
      }
    }
    if (!byIndex) throw lastError;
    for (const index of indexes) {
      seenIndexes.add(index);
      output.push({index, label: byIndex.get(index)});
    }
  }
  return output;
}

function normalizedLabel(value) {
  const candidate = String(value || "").trim().toLowerCase();
  return SHOT_LABELS.includes(candidate) ? candidate : "other";
}

/** Return each sampled label's share within its section and across the complete sample. */
export function shotTypeMix(labels, frameSections) {
  if (!Array.isArray(labels) || !Array.isArray(frameSections) || labels.length !== frameSections.length) {
    throw new TypeError("labels and frameSections must be same-length arrays");
  }
  const normalized = labels.map(row => normalizedLabel(typeof row === "string" ? row : row?.label));
  const sectionRows = Object.fromEntries(SHOT_SECTIONS.map(section => [section, []]));
  normalized.forEach((label, index) => {
    const section = typeof frameSections[index] === "string" ? frameSections[index] : frameSections[index]?.section;
    if (!Object.hasOwn(sectionRows, section)) throw new TypeError(`invalid frame section at index ${index}`);
    sectionRows[section].push(label);
  });
  const shares = sample => Object.fromEntries(SHOT_LABELS.map(label => [
    label,
    sample.length ? Math.round(sample.filter(value => value === label).length / sample.length * 10000) / 10000 : null,
  ]));
  return {
    ...Object.fromEntries(SHOT_SECTIONS.map(section => [section, shares(sectionRows[section])])),
    overall: shares(normalized),
  };
}
