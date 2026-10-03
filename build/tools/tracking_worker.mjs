import crypto from "node:crypto";
import fs from "node:fs";
import { trackSubject } from "./lib/subject_tracking.mjs";

export const TRACKING_RESULT_SCHEMA_VERSION = "1.0.0";
export const TRACKING_THRESHOLDS = Object.freeze({ minimumConfidence: 0.65, minimumCoverage: 0.8 });

const finite = value => typeof value === "number" && Number.isFinite(value);
const isHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const exactKeys = (value, allowed) => value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).every(key => allowed.includes(key));
const identityTransform = Object.freeze({ sourceToRender: { cropX: 0, cropY: 0, cropW: 1, cropH: 1 }, timeScale: 1, timeOffsetSec: 0 });

function sourceHash(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])]));
  return value;
}

function normalizeAnchor(anchor) {
  const bbox = anchor?.bbox || anchor?.target;
  const startTime = anchor?.startSec ?? anchor?.startTime;
  const endTime = anchor?.endSec ?? anchor?.endTime;
  const fps = anchor?.fps === undefined ? 15 : anchor.fps;
  if (!bbox || typeof bbox !== "object" || Array.isArray(bbox) || ["x", "y", "w", "h"].some(key => !finite(bbox[key])) || bbox.x < 0 || bbox.y < 0 || bbox.w <= 0 || bbox.h <= 0 || bbox.x + bbox.w > 1 || bbox.y + bbox.h > 1) throw new Error("tracking worker anchor bbox must be a normalized positive rectangle");
  if (!finite(startTime) || !finite(endTime) || startTime < 0 || endTime <= startTime) throw new Error("tracking worker anchor requires bbox and a positive startSec/endSec interval");
  if (!finite(fps) || fps <= 0 || fps > 240) throw new Error("tracking worker anchor fps must be in the range (0, 240]");
  return {bbox: {x: bbox.x, y: bbox.y, w: bbox.w, h: bbox.h}, startTime, endTime, fps};
}

/** Content address the source, tracking interval, render transform, algorithm and tracker build. */
export function trackingCacheKey({sourceMediaHash, transform, anchor, algorithm, trackerVersion} = {}) {
  if (!isHash(sourceMediaHash) || typeof algorithm !== "string" || !algorithm.trim() || typeof trackerVersion !== "string" || !trackerVersion.trim()) throw new TypeError("tracking cache identity requires source hash, algorithm and tracker version");
  const mappingErrors = validateTransformMapping(transform);
  if (mappingErrors.length) throw new TypeError(`tracking cache transform invalid: ${mappingErrors.join("; ")}`);
  const normalized = normalizeAnchor(anchor);
  const identity = {sourceMediaHash, ...normalized, transformMapping: transform, algorithm, trackerVersion};
  return crypto.createHash("sha256").update(JSON.stringify(stable(identity))).digest("hex");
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
  if (!exactKeys(value, ["schemaVersion", "algorithm", "trackerVersion", "cacheKey", "keyframes", "sourceMediaHash", "transformMapping", "confidence", "coverage", "lostFraction"])) errors.push("tracking result contains unexpected fields");
  if (value.schemaVersion !== TRACKING_RESULT_SCHEMA_VERSION) errors.push("tracking result schemaVersion is unsupported");
  if (typeof value.algorithm !== "string" || !value.algorithm.trim()) errors.push("tracking result algorithm is required");
  if (typeof value.trackerVersion !== "string" || !value.trackerVersion.trim()) errors.push("tracking result trackerVersion is required");
  if (!isHash(value.cacheKey)) errors.push("tracking result cacheKey must be a SHA-256 hash");
  if (!isHash(value.sourceMediaHash)) errors.push("tracking result sourceMediaHash must be a SHA-256 hash");
  if (sourceMediaHash && value.sourceMediaHash !== sourceMediaHash) errors.push("tracking result sourceMediaHash does not match selected media");
  if (!exactKeys(value.transformMapping, ["sourceToRender", "timeScale", "timeOffsetSec"]) || !exactKeys(value.transformMapping?.sourceToRender, ["cropX", "cropY", "cropW", "cropH"])) errors.push("tracking result transformMapping contains unexpected fields");
  errors.push(...validateTransformMapping(value.transformMapping));
  if (!Array.isArray(value.keyframes) || value.keyframes.length < 2) errors.push("tracking result needs at least two keyframes");
  else {
    let priorTime = -Infinity;
    value.keyframes.forEach((row, index) => {
      if (!exactKeys(row, ["t", "x", "y", "w", "h", "confidence", "lost"])) errors.push(`keyframes[${index}] contains unexpected fields`);
      for (const key of ["t", "x", "y", "w", "h", "confidence"]) if (!finite(row?.[key])) errors.push(`keyframes[${index}].${key} must be finite`);
      if (row?.lost !== undefined && typeof row.lost !== "boolean") errors.push(`keyframes[${index}].lost must be boolean`);
      if (["t", "x", "y", "w", "h", "confidence"].every(key => finite(row?.[key]))) {
        if (row.t <= priorTime) errors.push("tracking result keyframes must have strictly increasing times");
        priorTime = row.t;
        if (row.t < 0 || row.x < 0 || row.y < 0 || row.w <= 0 || row.h <= 0 || row.x + row.w > 1.000001 || row.y + row.h > 1.000001) errors.push(`keyframes[${index}] must be a normalized box inside render space`);
        if (row.confidence < 0 || row.confidence > 1) errors.push(`keyframes[${index}].confidence must be between zero and one`);
      }
    });
  }
  for (const key of ["confidence", "coverage"]) if (!finite(value[key]) || value[key] < 0 || value[key] > 1) errors.push(`tracking result ${key} must be between zero and one`);
  if (!finite(value.lostFraction) || value.lostFraction < 0 || value.lostFraction > 1) errors.push("tracking result lostFraction must be between zero and one");
  if (finite(value.confidence) && value.confidence < minimumConfidence) errors.push(`tracking confidence ${value.confidence} is below ${minimumConfidence}`);
  if (finite(value.coverage) && value.coverage < minimumCoverage) errors.push(`tracking coverage ${value.coverage} is below ${minimumCoverage}`);
  if (finite(value.lostFraction) && value.lostFraction > 1 - minimumCoverage) errors.push("tracking lost fraction exceeds coverage threshold");
  if (Array.isArray(value.keyframes) && value.keyframes.length) {
    const usable = value.keyframes.filter(row => row?.lost !== true && finite(row?.confidence) && row.confidence >= 0.43);
    const expectedCoverage = usable.length / value.keyframes.length;
    const expectedLostFraction = 1 - expectedCoverage;
    const expectedConfidence = usable.length ? usable.reduce((sum, row) => sum + row.confidence, 0) / usable.length : 0;
    if (finite(value.coverage) && Math.abs(value.coverage - Number(expectedCoverage.toFixed(6))) > 0.000001) errors.push("tracking coverage does not match usable keyframes");
    if (finite(value.lostFraction) && Math.abs(value.lostFraction - Number(expectedLostFraction.toFixed(6))) > 0.000001) errors.push("tracking lostFraction does not match unusable keyframes");
    if (finite(value.confidence) && Math.abs(value.confidence - Number(expectedConfidence.toFixed(6))) > 0.000001) errors.push("tracking confidence does not match usable keyframes");
  }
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
  const {bbox, startTime, endTime, fps} = normalizeAnchor(anchor);
  const tracked = tracker({ video: file, startTime, endTime, bbox, fps });
  const digest = sourceHash(file);
  if (tracked.videoSha256 && tracked.videoSha256 !== digest) throw new Error("tracker returned a source hash that does not match media");
  const algorithm = String(tracked.algorithm || "").trim();
  const trackerBuild = String(tracked.trackerVersion || tracked.provenance?.opencv || tracked.provenance?.cv2 || "").trim();
  if (!algorithm || !trackerBuild || /^(?:unknown|n\/a)$/i.test(algorithm) || /^(?:unknown|n\/a)$/i.test(trackerBuild)) throw new Error("tracker must report its algorithm and version");
  if (!Array.isArray(tracked.keyframes) || tracked.keyframes.length < 2 || tracked.keyframes.some(row => !row || ["t", "x", "y", "w", "h", "confidence"].some(key => !finite(row[key])) || row.lost !== undefined && typeof row.lost !== "boolean")) throw new Error("tracker returned malformed keyframes");
  if (tracked.lostFraction !== undefined && (!finite(tracked.lostFraction) || tracked.lostFraction < 0 || tracked.lostFraction > 1)) throw new Error("tracker returned an invalid lostFraction");
  const rows = tracked.keyframes.map(row => mapKeyframe(row, mapping));
  const measuredLostFraction = rows.length ? rows.filter(row => row.lost || row.confidence < 0.43).length / rows.length : 1;
  const lostFraction = tracked.lostFraction ?? measuredLostFraction;
  const usable = rows.filter(row => !row.lost && row.confidence >= 0.43);
  const trackerVersion = `${algorithm}/${trackerBuild}`;
  const result = {
    schemaVersion: TRACKING_RESULT_SCHEMA_VERSION,
    algorithm,
    trackerVersion,
    cacheKey: trackingCacheKey({sourceMediaHash: digest, transform: mapping, anchor: {...anchor, bbox, startSec: startTime, endSec: endTime, fps}, algorithm, trackerVersion}),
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
