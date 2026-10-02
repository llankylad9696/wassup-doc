import { validateTrackingResult } from "../tracking_worker.mjs";

const finite = value => typeof value === "number" && Number.isFinite(value);
const sameTransform = (a, b) => Boolean(a && b && ["cropX", "cropY", "cropW", "cropH"].every(key => a.sourceToRender?.[key] === b.sourceToRender?.[key]) && a.timeScale === b.timeScale && a.timeOffsetSec === b.timeOffsetSec);

/** Validate overlay tracking, narration binding, simultaneous density and cooldown spacing. */
export function validateOverlayDensityReadability(overlays, {
  wordAlignment,
  maxSimultaneous = 2,
  cooldownMs = 3000,
  minimumReadabilityMs = 1000,
} = {}) {
  const errors = [];
  if (!Array.isArray(overlays)) return { valid: false, errors: ["overlays must be an array"] };
  if (!Number.isInteger(maxSimultaneous) || maxSimultaneous < 1) errors.push("maxSimultaneous must be a positive integer");
  if (!finite(cooldownMs) || cooldownMs < 0) errors.push("cooldownMs must be non-negative");
  if (!finite(minimumReadabilityMs) || minimumReadabilityMs <= 0) errors.push("minimumReadabilityMs must be positive");
  const words = new Map((Array.isArray(wordAlignment?.words) ? wordAlignment.words : []).map(word => [word.wordId, word]));
  const normalized = [];
  overlays.forEach((row, index) => {
    const label = `overlays[${index}]`;
    if (!row || typeof row !== "object" || Array.isArray(row)) { errors.push(`${label} must be an object`); return; }
    const start = row.wordStartMs, end = row.wordEndMs;
    if (!finite(start) || !finite(end) || start < 0 || end <= start) errors.push(`${label} must have a positive wordStartMs/wordEndMs interval`);
    else normalized.push({ ...row, start, end, index });
    const kind = String(row.kind || row.type || "").toLowerCase();
    if (["title", "title-card", "lower-third"].includes(kind)) {
      if (typeof row.entityId !== "string" || !row.entityId.trim()) errors.push(`${label} ${kind} requires entityId`);
      if (!finite(start) || !finite(end) || end - start < minimumReadabilityMs) errors.push(`${label} ${kind} does not meet minimum readable word duration of ${minimumReadabilityMs}ms`);
      if (!row.startWordId || !row.endWordId || !words.has(row.startWordId) || !words.has(row.endWordId)) errors.push(`${label} ${kind} must bind startWordId/endWordId from NarrationAlignmentV1`);
      else if (finite(start) && finite(end) && (words.get(row.startWordId).startMs !== start || words.get(row.endWordId).endMs !== end)) errors.push(`${label} ${kind} word interval does not match NarrationAlignmentV1`);
    }
    if (row.requiresTracking === true || kind === "tracked-annotation" || kind === "tracked-tag") {
      if (typeof row.selectedCandidateId !== "string" || !row.selectedCandidateId.trim()) errors.push(`${label} tracked overlay requires selectedCandidateId`);
      if (typeof row.sourceMediaHash !== "string" || !/^[a-f0-9]{64}$/.test(row.sourceMediaHash)) errors.push(`${label} tracked overlay requires sourceMediaHash`);
      const checked = validateTrackingResult(row.trackingResult, { sourceMediaHash: row.sourceMediaHash });
      if (!checked.valid) errors.push(...checked.errors.map(message => `${label}: ${message}`));
      if (row.trackingResult && row.trackerVersion !== row.trackingResult.trackerVersion) errors.push(`${label} trackerVersion must match TrackingResultV1`);
      if (row.trackingResult && row.confidence !== row.trackingResult.confidence) errors.push(`${label} confidence must match TrackingResultV1`);
      if (row.trackingResult && row.coverage !== row.trackingResult.coverage) errors.push(`${label} coverage must match TrackingResultV1`);
      if (row.trackingResult && !row.transformMapping) errors.push(`${label} tracked overlay requires transformMapping`);
      else if (row.trackingResult && !sameTransform(row.transformMapping, row.trackingResult.transformMapping)) errors.push(`${label} transformMapping must match TrackingResultV1`);
    }
  });
  const events = normalized.flatMap(row => [{ time: row.start, delta: 1, row }, { time: row.end, delta: -1, row }]).sort((a, b) => a.time - b.time || a.delta - b.delta);
  let active = 0;
  for (const event of events) {
    active += event.delta;
    if (active > maxSimultaneous) errors.push(`overlay density exceeds ${maxSimultaneous} simultaneous overlays near ${event.time}ms`);
  }
  const groups = new Map();
  for (const row of normalized) {
    const group = String(row.cooldownGroup || "").trim();
    if (!group) continue;
    const rows = groups.get(group) || [];
    rows.push(row);
    groups.set(group, rows);
  }
  for (const [group, rows] of groups) {
    rows.sort((a, b) => a.start - b.start || a.index - b.index);
    for (let index = 1; index < rows.length; index++) {
      if (rows[index].start - rows[index - 1].start < cooldownMs) errors.push(`cooldown group ${group} violates ${cooldownMs}ms spacing`);
    }
  }
  return { valid: errors.length === 0, errors };
}
