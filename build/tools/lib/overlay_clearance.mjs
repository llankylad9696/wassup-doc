import {runRenderedReviewSnapshot} from "./rendered_beat_timing.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — snapshot --at/--zoom JSON reports selector crop boxes for rendered-time measurement.

function frameBoxFromCrop(crop, frame, padding) {
  if (!crop || ![crop.x, crop.y, crop.width, crop.height, frame?.width, frame?.height, padding].every(value => Number.isFinite(Number(value))) || crop.width <= 0 || crop.height <= 0) return null;
  const x = Number(crop.x) === 0 ? 0 : Number(crop.x) + padding;
  const y = Number(crop.y) === 0 ? 0 : Number(crop.y) + padding;
  const rightPad = Number(crop.x) + Number(crop.width) >= Number(frame.width) ? 0 : padding;
  const bottomPad = Number(crop.y) + Number(crop.height) >= Number(frame.height) ? 0 : padding;
  const leftPad = Number(crop.x) === 0 ? 0 : padding, topPad = Number(crop.y) === 0 ? 0 : padding;
  const width = Number(crop.width) - leftPad - rightPad;
  const height = Number(crop.height) - topPad - bottomPad;
  if (!(width > 0) || !(height > 0)) return null;
  return {x, y, width, height};
}

function toPixels(rect, frame) {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(value => Number.isFinite(Number(value))) || rect.width <= 0 || rect.height <= 0) return null;
  const normalized = rect.coordinateSpace === "normalized" || rect.normalized === true;
  return normalized ? {x: rect.x * frame.width, y: rect.y * frame.height, width: rect.width * frame.width, height: rect.height * frame.height} : {x: rect.x, y: rect.y, width: rect.width, height: rect.height};
}

export function intersectionArea(a, b) {
  if (!a || !b) return null;
  return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
}

export async function auditOverlayClearance({root, chapterDir, chapterInput, overlays = [], frame, policy, snapshotRunner = runRenderedReviewSnapshot} = {}) {
  if (!chapterInput || !Array.isArray(overlays) || !Number.isFinite(Number(frame?.width)) || !Number.isFinite(Number(frame?.height)) || !policy || typeof snapshotRunner !== "function") throw new TypeError("rendered overlay clearance requires current overlay intent, frame geometry and snapshot runner");
  const findings = [], windows = [], duration = (chapterInput.presentationEndMs - chapterInput.presentationStartMs) / 1000;
  const padding = Number(policy.overlayClearance.snapshotZoomPaddingPixels.value), maximum = Number(policy.overlayClearance.maxIntersectionAreaPixels.value), offset = 1 / Number(frame.fps || 30);
  for (const overlay of overlays.filter(row => row?.kind === "overlay" || row?.overlay === true || row?.treatmentParameters?.requiresTracking !== undefined || row?.renderedReviewIntent?.overlay === true)) {
    const intent = overlay.renderedReviewIntent || overlay.treatmentParameters?.complianceEvidence?.renderedReviewIntent;
    const nodeId = overlay.nodeId || intent?.nodeId;
    const startMs = Number(intent?.entranceStartMs), endMs = Number(intent?.exitMs);
    if (!intent || typeof nodeId !== "string" || !Number.isInteger(startMs) || !Number.isInteger(endMs) || endMs <= startMs) {
      findings.push({code: "OVERLAY_CLEARANCE_INTENT_MISSING", window: {startMs: Number.isFinite(startMs) ? startMs : null, endMs: Number.isFinite(endMs) ? endMs : null}}); continue;
    }
    const refs = Array.isArray(intent.protectedRegionRefs) ? intent.protectedRegionRefs : [], protectedRegions = Array.isArray(intent.protectedRegions) ? intent.protectedRegions : [];
    if (!protectedRegions.length) {
      findings.push({code: "OVERLAY_CLEARANCE_PROTECTED_REGION_MISSING", nodeId, window: {startMs, endMs}, protectedRegionRefs: refs}); continue;
    }
    const localStart = (startMs - chapterInput.presentationStartMs) / 1000, localEnd = (endMs - chapterInput.presentationStartMs) / 1000;
    const samples = [...new Set([localStart + offset, (localStart + localEnd) / 2, Math.max(localStart, localEnd - offset)].map(value => Number(Math.max(0, Math.min(duration, value)).toFixed(4))))];
    let snapshot;
    try { snapshot = await snapshotRunner({root, chapterDir, selector: `#${nodeId}`, times: samples}); }
    catch (error) { findings.push({code: "OVERLAY_CLEARANCE_MEASUREMENT_FAILED", nodeId, window: {startMs, endMs}, reason: String(error?.message || "snapshot failed")}); continue; }
    const byTime = new Map((snapshot?.artifacts || []).map(row => [Number(Number(row.time).toFixed(4)), row]));
    for (const time of samples) {
      const artifact = byTime.get(time), measured = frameBoxFromCrop(artifact?.metadata?.crop, frame, padding);
      if (snapshot?.ok !== true || !measured) { findings.push({code: "OVERLAY_CLEARANCE_BOX_MISSING", nodeId, window: {atSec: time, startMs, endMs}}); continue; }
      const absoluteMs = chapterInput.presentationStartMs + time * 1000;
      const activeRegions = protectedRegions.filter(region => {
        const from = Number(region.startMs ?? startMs), to = Number(region.endMs ?? endMs);
        return absoluteMs >= from && absoluteMs <= to;
      });
      if (!activeRegions.length) { findings.push({code: "OVERLAY_CLEARANCE_PROTECTED_REGION_MISSING", nodeId, window: {atSec: time, startMs, endMs}, protectedRegionRefs: refs}); continue; }
      for (const region of activeRegions) {
        const protectedBox = toPixels(region.rect, frame), area = intersectionArea(measured, protectedBox);
        if (area === null) findings.push({code: "OVERLAY_CLEARANCE_REGION_INVALID", nodeId, protectedRegionId: region.regionId || null, window: {atSec: time, startMs, endMs}});
        else if (area > maximum) findings.push({code: "OVERLAY_CLEARANCE_INTERSECTION", nodeId, protectedRegionId: region.regionId || null, protectedRegionKind: region.kind || null,
          window: {atSec: time, startMs, endMs}, overlayBox: measured, protectedBox, intersectionAreaPixels: Number(area.toFixed(3))});
      }
      windows.push({nodeId, atSec: time, startMs, endMs, overlayBox: measured, protectedRegionCount: activeRegions.length});
    }
  }
  return {schemaVersion: "OverlayClearanceReportV1", status: findings.length ? "FAIL" : "PASS", ok: findings.length === 0, findings, windows};
}
