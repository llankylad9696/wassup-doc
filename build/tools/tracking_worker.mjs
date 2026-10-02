import crypto from "node:crypto";
import fs from "node:fs";
import { trackSubject } from "./lib/subject_tracking.mjs";

export const TRACKING_RESULT_SCHEMA_VERSION = "1.0.0";
export const TRACKING_THRESHOLDS = Object.freeze({ minimumConfidence: 0.65, minimumCoverage: 0.8 });

const finite = value => typeof value === "number" && Number.isFinite(value);
const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const identityTransform = Object.freeze({ sourceToRender: { cropX: 0, cropY: 0, cropW: 1, cropH: 1 }, timeScale: 1, timeOffsetSec: 0 });

function sourceHash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function validateTransformMapping(value) {
  const errors = [];
  const crop = value?.sourceToRender;
  if (!value || typeof value !== "object" || Array.isArray(value)) return ["transformMapping must be an object"];
  if (!crop || typeof crop !== "object" || Array.isArray(crop)) errors.push("transformMapping.sourceToRender is required");
  else {
    for (const key of ["cropX", "cropY", "cropW", "cropH"]) if (!finite(crop[key])) errors.push(`transformMapping.sourceToRender.${key} must be finite`);
    if (["cropX", "cropY", "cropW", "cropH"].every(key => finite(crop[key]))) {
      if (crop.cropX < 0 || crop.cropY < 0 || crop.cropW <= 0 || crop.cropH <= 0 || crop.cropX + crop.cropW > 1 || crop.cropY + crop.cropH > 1) errors.push("transformMapping crop must be a positive normalized rectangle inside source media");
    }
  }
  if (!finite(value.timeScale) || value.timeScale <= 0) errors.push("transformMapping.timeScale must be positive and finite");
  if (!finite(value.timeOffsetSec)) errors.push("transformMapping.timeOffsetSec must be finite");
  return errors;
}

export function validateTrackingResult(value, { minimumConfidence = TRACKING_THRESHOLDS.minimumConfidence, minimumCoverage = TRACKING_THRESHOLDS.minimumCoverage, sourceMediaHash } = {}) {
  const errors = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) return { valid: false, errors: ["tracking result must be an object"] };
  if (value.schemaVersion !== TRACKING_RESULT_SCHEMA_VERSION) errors.push("tracking result schemaVersion is unsupported");
  if (typeof value.algorithm !== "string" || !value.algorithm.trim()) errors.push("tracking result algorithm is required");
  if (typeof value.trackerVersion !== "string" || !value.trackerVersion.trim()) errors.push("tracking result trackerVersion is required");
  if (!isHash(value.cacheKey)) errors.push("tracking result cacheKey must be a SHA-256 hash");
  if (!isHash(value.sourceMediaHash)) errors.push("tracking result sourceMediaHash must be a SHA-256 hash");
  if (sourceMediaHash && value.sourceMediaHash !== sourceMediaHash) errors.push("tracking result sourceMediaHash does not match selected media");
  errors.push(...validateTransformMapping(value.transformMapping));
  if (!Array.isArray(value.keyframes) || value.keyframes.length < 2) errors.push("tracking result needs at least two keyframes");
  else {
    let priorTime = -Infinity;
    value.keyframes.forEach((row, index) => {
      for (const key of ["t", "x", "y", "w", "h", "confidence"]) if (!finite(row?.[key])) errors.push(`keyframes[${index}].${key} must be finite`);
      if (["t", "x", "y", "w", "h", "confidence"].every(key => finite(row?.[key]))) {
        if (row.t <= priorTime) errors.push("tracking result keyframes must have strictly increasing times");
        priorTime = row.t;
        if (row.x < 0 || row.y < 0 || row.w <= 0 || row.h <= 0 || row.x + row.w > 1.000001 || row.y + row.h > 1.000001) errors.push(`keyframes[${index}] must be a normalized box inside render space`);
        if (row.confidence < 0 || row.confidence > 1) errors.push(`keyframes[${index}].confidence must be between zero and one`);
      }
    });
  }
  for (const key of ["confidence", "coverage"]) if (!finite(value[key]) || value[key] < 0 || value[key] > 1) errors.push(`tracking result ${key} must be between zero and one`);
  if (!finite(value.lostFraction) || value.lostFraction < 0 || value.lostFraction > 1) errors.push("tracking result lostFraction must be between zero and one");
  if (finite(value.confidence) && value.confidence < minimumConfidence) errors.push(`tracking confidence ${value.confidence} is below ${minimumConfidence}`);
  if (finite(value.coverage) && value.coverage < minimumCoverage) errors.push(`tracking coverage ${value.coverage} is below ${minimumCoverage}`);
  if (finite(value.lostFraction) && value.lostFraction > 1 - minimumCoverage) errors.push("tracking lost fraction exceeds coverage threshold");
  return { valid: errors.length === 0, errors };
}

function mapKeyframe(row, mapping) {
  const crop = mapping.sourceToRender;
  const x = (Number(row.x) - crop.cropX) / crop.cropW;
  const y = (Number(row.y) - crop.cropY) / crop.cropH;
  const w = Number(row.w) / crop.cropW;
  const h = Number(row.h) / crop.cropH;
  return {
    t: Number(((Number(row.t) - mapping.timeOffsetSec) / mapping.timeScale).toFixed(6)),
    x: Number(x.toFixed(8)), y: Number(y.toFixed(8)), w: Number(w.toFixed(8)), h: Number(h.toFixed(8)),
    confidence: Number(Number(row.confidence).toFixed(6)), ...(row.lost === true ? { lost: true } : {}),
  };
}

/** Track a reviewed source clip and bind its result to the crop/speed mapping used by render. */
export function trackOverlay({ media, transform, anchor, tracker = trackSubject, thresholds = TRACKING_THRESHOLDS } = {}) {
  const file = typeof media === "string" ? media : media?.file || media?.path || media?.src;
  if (typeof file !== "string" || !file.trim() || !fs.existsSync(file)) throw new Error("tracking worker requires an existing reviewed media file");
  const mapping = transform || identityTransform;
  const mappingErrors = validateTransformMapping(mapping);
  if (mappingErrors.length) throw new Error(`tracking worker transform invalid: ${mappingErrors.join("; ")}`);
  const bbox = anchor?.bbox || anchor?.target;
  const startTime = Number(anchor?.startSec ?? anchor?.startTime);
  const endTime = Number(anchor?.endSec ?? anchor?.endTime);
  if (!bbox || !finite(startTime) || !finite(endTime) || startTime < 0 || endTime <= startTime) throw new Error("tracking worker anchor requires bbox and a positive startSec/endSec interval");
  const tracked = tracker({ video: file, startTime, endTime, bbox, fps: anchor.fps || 15 });
  const digest = sourceHash(file);
  if (tracked.videoSha256 && tracked.videoSha256 !== digest) throw new Error("tracker returned a source hash that does not match media");
  const rows = tracked.keyframes.map(row => mapKeyframe(row, mapping));
  const lostFraction = Number(tracked.lostFraction ?? (rows.filter(row => row.lost || row.confidence < 0.43).length / rows.length));
  const usable = rows.filter(row => !row.lost && row.confidence >= 0.43);
  const result = {
    schemaVersion: TRACKING_RESULT_SCHEMA_VERSION,
    algorithm: String(tracked.algorithm || "unknown"),
    trackerVersion: `${String(tracked.algorithm || "unknown")}/${String(tracked.provenance?.opencv || tracked.provenance?.cv2 || "unknown")}`,
    cacheKey: String(tracked.cacheKey || crypto.createHash("sha256").update(JSON.stringify({ digest, startTime, endTime, bbox, mapping })).digest("hex")),
    keyframes: rows,
    sourceMediaHash: digest,
    transformMapping: structuredClone(mapping),
    confidence: usable.length ? Number((usable.reduce((sum, row) => sum + row.confidence, 0) / usable.length).toFixed(6)) : 0,
    coverage: Number((usable.length / rows.length).toFixed(6)),
    lostFraction: Number(lostFraction.toFixed(6)),
  };
  const checked = validateTrackingResult(result, { ...thresholds, sourceMediaHash: digest });
  if (!checked.valid) {
    const error = new Error(`tracking worker rejected result: ${checked.errors.join("; ")}`);
    error.code = "TRACKING_RESULT_REJECTED";
    error.details = checked.errors;
    throw error;
  }
  return result;
}
