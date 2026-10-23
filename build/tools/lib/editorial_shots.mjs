// W710 part D / W711 (user approved 2026-10-23): a script beat is not necessarily a shot. Consecutive allocation units that select
// the same footage with the same treatment inside one coverage section are ONE continuing shot (a hold), not a repeat: the source
// keeps playing across the beat boundary. A hold is admissible only because P07 offers each unit only pair-verified options, so the
// held footage passed the judge for every requirement it covers (never a blind section verdict). Cut reasons are recorded.
// v1 holds moving footage only: a still's camera move restarts per render node, so a held still would jump (stills keep cutting).
// Fair-use excerpts never hold: each excerpt window is validated per requirement and capped (credited_excerpt_policy.json).
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildCoverageSections} from "./coverage_sections.mjs";
import {isFallbackRightsBasis} from "./rights_licenses.mjs";

const CONFIG = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../config/editorial_hold_policy.json");
export const CUT_REASONS = Object.freeze(["first-shot", "new-media", "section-change", "hold-limit", "clip-end", "not-holdable", "gap"]);

export function loadEditorialHoldPolicy(file = CONFIG) {
  const policy = JSON.parse(fs.readFileSync(file, "utf8"));
  if (policy?.schemaVersion !== 1 || !Array.isArray(policy.holdableMediaTypes) || !(policy.maxHoldMs > 0) || !(policy.maxGapMs >= 0) || typeof policy.fairUseHolds !== "boolean")
    throw new TypeError("editorial_hold_policy.json is malformed");
  return policy;
}

/**
 * Plain, hashable hold context for P07 (part of the variety input): media facts per candidate and the coverage section of each
 * requirement. Built once per stage from the P06 candidates and the P03 requirements.
 */
export function buildHoldContext({candidates = [], requirements = [], policy = loadEditorialHoldPolicy()} = {}) {
  const media = {};
  for (const row of [...candidates].sort((a, b) => String(a.candidateId).localeCompare(String(b.candidateId)))) {
    if (!row?.candidateId) continue;
    const durationMs = Number(row.technical?.durationMs);
    media[row.candidateId] = {mediaType: String(row.mediaType || "").toLowerCase() || null, durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : null, fairUse: isFallbackRightsBasis(row.rights?.license)};
  }
  const sectionOf = {};
  for (const section of buildCoverageSections(requirements).sections) for (const id of section.requirementIds) sectionOf[id] = section.sectionId;
  return {policy, media, sectionOf};
}

const sectionOfRow = (row, holds) => {
  const ids = [...new Set((row.opportunityIds || []).map(id => holds.sectionOf[id]).filter(Boolean))];
  return ids.length === 1 ? ids[0] : null;
};
// A hold continues the same render node settings: identical treatment parameters (camera move included), so P07 variety and the
// P10 source continuation always agree on which units hold.
const parametersOf = row => JSON.stringify([...(row.parameterOptions || [])].sort((x, y) => String(x?.name).localeCompare(String(y?.name))));

/** Why b cannot continue a's shot, or null when it is a hold (b continues a). `elapsedMs` is the shot length before b. */
export function holdBreak(a, b, holds, elapsedMs = a.wordEndMs - a.wordStartMs) {
  if (!holds || a.candidateId !== b.candidateId || a.treatmentId !== b.treatmentId) return "new-media";
  if (parametersOf(a) !== parametersOf(b)) return "new-media";
  const media = holds.media[a.candidateId];
  if (!media || !holds.policy.holdableMediaTypes.includes(media.mediaType) || (media.fairUse && !holds.policy.fairUseHolds)) return "not-holdable";
  const sectionA = sectionOfRow(a, holds), sectionB = sectionOfRow(b, holds);
  if (!sectionA || sectionA !== sectionB) return "section-change";
  const gap = b.wordStartMs - a.wordEndMs;
  if (gap < 0 || gap > holds.policy.maxGapMs) return "gap";
  const total = elapsedMs + gap + (b.wordEndMs - b.wordStartMs);
  if (total > holds.policy.maxHoldMs) return "hold-limit";
  if (media.durationMs !== null && total > media.durationMs) return "clip-end";
  return null;
}

/**
 * Group allocation rows (timeline order) into editorial shots. Each shot: shotId, candidateId, treatmentId, unitKeys,
 * coveredBeatIds, timelineStartMs/EndMs, holdOffsets (unitKey -> ms since the shot started) and cutReason (why it starts).
 */
export function buildEditorialShots(rows = [], holds = null) {
  const ordered = [...rows].sort((a, b) => a.wordStartMs - b.wordStartMs || String(a.beatId).localeCompare(String(b.beatId)));
  const shots = [];
  let current = null;
  for (const row of ordered) {
    const unitKey = `${row.beatId}@${row.wordStartMs}`;
    const reason = current ? holdBreak(current.last, row, holds, current.last.wordEndMs - current.timelineStartMs) : "first-shot";
    if (reason === null) {
      current.unitKeys.push(unitKey);
      if (!current.coveredBeatIds.includes(row.beatId)) current.coveredBeatIds.push(row.beatId);
      current.holdOffsets[unitKey] = row.wordStartMs - current.timelineStartMs;
      current.timelineEndMs = row.wordEndMs;
      current.last = row;
      continue;
    }
    current = {shotId: `shot-${String(shots.length + 1).padStart(4, "0")}`, candidateId: row.candidateId, treatmentId: row.treatmentId, unitKeys: [unitKey],
      coveredBeatIds: [row.beatId], timelineStartMs: row.wordStartMs, timelineEndMs: row.wordEndMs, holdOffsets: {[unitKey]: 0}, cutReason: reason, last: row};
    shots.push(current);
  }
  return shots.map(({last, ...shot}) => shot);
}

/** unitKey -> {shotId, holdOffsetMs} for every unit that continues a shot (holdOffsetMs > 0). */
export function heldUnits(shots) {
  const out = new Map();
  for (const shot of shots) for (const [unitKey, offset] of Object.entries(shot.holdOffsets)) if (offset > 0) out.set(unitKey, {shotId: shot.shotId, holdOffsetMs: offset, firstUnitKey: shot.unitKeys[0], shotDurationMs: shot.timelineEndMs - shot.timelineStartMs});
  return out;
}

/** The P07 editor's hold rule, worded from the frozen policy so prompt and validator cannot drift. */
export function HOLD_PROMPT_TEXT(policy) {
  const types = policy.holdableMediaTypes.join(", ");
  return `Hold or cut (a beat is not a shot): when the previous unit shows ${types} footage and this unit has the same sectionId and offers the same candidateId, you may HOLD the shot by returning the same candidateId, treatmentId and identical parameterOptions; the footage keeps playing across the beat boundary as one shot (at most ${Math.round(policy.maxHoldMs / 1000)} s in total, never a fair-use excerpt). Cut when required (a new mandatory subject, person, document or place is introduced; the current shot would mislead; the clip ends; the hold limit is reached), cut when recommended (a new idea in the narration, the shot is exhausted, a clearly better shot exists), and otherwise prefer the hold over a cut made only because a beat boundary arrived. Say hold or cut and why in rationale.`;
}

/**
 * P10: a unit that continues a held video shot plays on from where the shot started in the source (first window offset + elapsed
 * timeline ms), so the footage never restarts at a beat boundary. W711: the continuation must lie inside source the judge approved
 * for THAT unit's own requirements (`approvedSpans(unitKey)`: merged P05 moments, null = the clip was judged whole) and inside the
 * clip. Otherwise the unit keeps its own judged window (a cut to another approved moment of the same film), never footage nobody
 * checked; the shot's start is never moved. Returns {windows, extended, notExtended}.
 */
export function continueHeldShots({renderGraph, assetManifest, heldUnitMap, windows, media = {}, approvedSpans = () => null}) {
  const out = new Map(windows), extended = [], notExtended = [], broken = new Set();
  const assets = new Map((assetManifest?.assets || []).map(row => [row.assetId, row]));
  const nodeByUnit = new Map((renderGraph?.nodes || []).filter(node => node.kind === "visual").map(node => [`${node.beatId}@${node.wordStartMs}`, node]));
  const ordered = [...heldUnitMap].sort((a, b) => a[1].holdOffsetMs - b[1].holdOffsetMs);
  for (const [unitKey, {shotId, holdOffsetMs, firstUnitKey}] of ordered) {
    const node = nodeByUnit.get(unitKey), first = nodeByUnit.get(firstUnitKey);
    if (!node || !first || node.assetId !== first.assetId) throw Object.assign(new Error(`held unit ${unitKey} has no render node continuing ${firstUnitKey}`), {code: "QA_BLOCK"});
    const asset = assets.get(first.assetId);
    if (!["video", "open-video"].includes(asset?.assetKind || asset?.kind)) throw Object.assign(new Error(`held unit ${unitKey} is not moving footage`), {code: "QA_BLOCK"});
    const base = out.get(first.nodeId), start = Number.isInteger(base?.sourceOffsetMs) ? base.sourceOffsetMs : Number(asset.sourceOffsetMs || 0);
    const span = node.wordEndMs - node.wordStartMs, sourceOffsetMs = start + holdOffsetMs, endMs = sourceOffsetMs + span;
    const durationMs = media[asset.candidateId]?.durationMs ?? null, approved = approvedSpans(unitKey);
    const inClip = durationMs === null || endMs <= durationMs;
    const inApproved = approved === null || approved.some(([from, to]) => from <= sourceOffsetMs && endMs <= to);
    if (broken.has(shotId) || !inClip || !inApproved) {
      broken.add(shotId);
      notExtended.push({unitKey, shotId, sourceOffsetMs, endMs, reason: !inClip ? "past-clip-end" : !inApproved ? "outside-approved-moment" : "earlier-unit-not-extended"});
      continue;
    }
    out.set(node.nodeId, {sourceOffsetMs, sourceStartMs: sourceOffsetMs, sourceEndMs: endMs, score: base?.score ?? null, source: "hold-continuation", shotFirstNodeId: first.nodeId});
    extended.push(unitKey);
  }
  return {windows: out, extended, notExtended};
}
