export const SECTION_NAMES = Object.freeze(["coldOpen", "hook", "build", "body", "climax", "finale"]);

const ALIASES = Object.freeze({
  coldopen: "coldOpen", "cold-open": "coldOpen", intro: "coldOpen", opening: "coldOpen",
  hook: "hook", "hook_0_30s": "hook", "hook-0-30s": "hook",
  build: "build", "build_30_120s": "build", setup: "build",
  body: "body", main: "body", middle: "body",
  climax: "climax", reveal: "climax", payoff: "climax",
  finale: "finale", final: "finale", "final_60s": "finale", outro: "finale", resolution: "finale",
});

const DEFAULT_PORTIONS = Object.freeze([
  [0, 0.05], [0.05, 0.14], [0.14, 0.28], [0.28, 0.72], [0.72, 0.9], [0.9, 1],
]);

export function normalizeSectionName(value) {
  const key = String(value ?? "").trim().toLowerCase().replace(/\s+/g, "-").replace(/_/g, "-");
  return ALIASES[key] || ALIASES[key.replaceAll("-", "")] || null;
}

function explicitIntervals(rows, durationSec) {
  const result = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = normalizeSectionName(row?.section || row?.sectionName || row?.id || row?.name || row?.role);
    if (!name) continue;
    const start = Number(row.startSec ?? row.start ?? row.timelineStartSec);
    const end = Number(row.endSec ?? row.end ?? row.timelineEndSec);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      const prior = result.get(name);
      result.set(name, { name, startSec: Math.max(0, Math.min(durationSec, prior ? Math.min(prior.startSec, start) : start)), endSec: Math.max(0, Math.min(durationSec, prior ? Math.max(prior.endSec, end) : end)), source: "explicit-section-timing" });
    }
  }
  return result;
}

/** Return one ordered, episode-time boundary per canonical editorial section. */
export function buildSectionBoundaries({ durationSec, sections = [], beats = [], overrides = {} } = {}) {
  const duration = Number(durationSec);
  if (!(Number.isFinite(duration) && duration > 0)) throw new Error("section-boundaries: durationSec must be positive");
  const explicit = explicitIntervals([...sections, ...beats], duration);
  const boundaries = SECTION_NAMES.map((name, index) => {
    const supplied = explicit.get(name) || overrides[name];
    if (supplied) {
      const startSec = Math.max(0, Math.min(duration, Number(supplied.startSec ?? supplied.start)));
      const endSec = Math.max(startSec, Math.min(duration, Number(supplied.endSec ?? supplied.end)));
      return { name, startSec, endSec, source: supplied.source || (explicit.has(name) ? "explicit-section-timing" : "shared-default-window") };
    }
    const [startRatio, endRatio] = DEFAULT_PORTIONS[index];
    return { name, startSec: duration * startRatio, endSec: duration * endRatio, source: "shared-default-window" };
  });

  // Keep explicit ranges, but make the returned sequence monotonic and non-overlapping.
  let cursor = 0;
  for (const row of boundaries) {
    row.startSec = Math.max(cursor, row.startSec);
    row.endSec = Math.max(row.startSec, row.endSec);
    cursor = row.endSec;
  }
  if (cursor < duration) boundaries.at(-1).endSec = duration;
  return boundaries;
}

export function sectionAtTime(timeSec, boundaries) {
  const time = Number(timeSec);
  const rows = Array.isArray(boundaries) && boundaries.length ? boundaries : [];
  if (!Number.isFinite(time) || !rows.length) return null;
  return rows.find((row, index) => time >= row.startSec && (time < row.endSec || index === rows.length - 1 && time <= row.endSec))?.name || null;
}

export function sectionNameFor(item = {}, timeSec = null, boundaries = null) {
  const explicit = normalizeSectionName(item.section || item.sectionName || item.sectionId || item.editorialSection || item.narrativeRole || item.role);
  return explicit || sectionAtTime(timeSec ?? item.timelineStartSec ?? item.startSec, boundaries);
}
