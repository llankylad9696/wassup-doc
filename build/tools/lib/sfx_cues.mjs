/**
 * SFX cue contract (relative treatment timing)
 *
 * A treatment renderer may return `cues` alongside `html`, `css`, `timeline`,
 * `assets`, and `qa`:
 *   [{ atSec, kind, intensity, anchor }]
 *
 * `atSec` is seconds from the beginning of the beat, not an episode timecode.
 * `kind` is one of hit, whoosh, riser, tick, pop, swell, or impact. `intensity`
 * is a 0..1 editorial strength and `anchor` names the visual element/role that
 * caused the cue. The helpers below copy and sort input; they never mutate a
 * renderer result. When a treatment declares no cues, `deriveDefaultCues`
 * uses this deterministic table and the renderer's explicit reveal timestamps.
 * Defaults are a conservative planning aid, not evidence that audio was heard;
 * the normal S20 owned/provider/generated review gates still apply.
 */

export const CUE_KINDS = Object.freeze([
  "hit", "whoosh", "riser", "tick", "pop", "swell", "impact",
  "map-ping", "sonar-ping", "paper-rustle", "radio-static", "register-beep", "telemetry-blip", "archival-projector",
]);
const KIND_SET = new Set(CUE_KINDS);

/** Default, exported for the registry/director without editing treatment modules. */
export const DEFAULT_CUE_RULES = Object.freeze({
  callout: Object.freeze({ kind: "hit", anchor: "callout-target", max: 2, strategy: "reveal" }),
  chart: Object.freeze({ kind: "tick", anchor: "chart-series", max: 4, strategy: "points" }),
  comparison: Object.freeze({ kind: "hit", anchor: "comparison-card", max: 2, strategy: "points" }),
  diagram: Object.freeze({ kind: "tick", anchor: "diagram-item", max: 4, strategy: "points" }),
  "map-locator": Object.freeze({ kind: "whoosh", anchor: "map-camera", max: 1, strategy: "reveal" }),
  "map-route": Object.freeze({ kind: "whoosh", anchor: "map-route", max: 1, strategy: "reveal" }),
  "map-choropleth": Object.freeze({ kind: "whoosh", anchor: "map-camera", max: 1, strategy: "reveal" }),
  "globe-corridor": Object.freeze({ kind: "whoosh", anchor: "globe-camera", max: 1, strategy: "reveal" }),
  "object-3d": Object.freeze({ kind: "swell", anchor: "object-reveal", max: 1, strategy: "reveal" }),
  "stat-callout": Object.freeze({ kind: "hit", anchor: "stat-number", max: 1, strategy: "reveal" }),
  "text-reveal": Object.freeze({ kind: "pop", anchor: "text-reveal", max: 1, strategy: "reveal" }),
  "number-reveal": Object.freeze({ kind: "tick", anchor: "number-reveal", max: 1, strategy: "reveal" }),
  "document-stamp": Object.freeze({ kind: "paper-rustle", anchor: "document-stamp", max: 1, strategy: "reveal" }),
  document: Object.freeze({ kind: "paper-rustle", anchor: "document", max: 1, strategy: "reveal" }),
  "archival-film": Object.freeze({ kind: "radio-static", anchor: "archival-film", max: 1, strategy: "reveal" }),
  "3d-rotate": Object.freeze({ kind: "swell", anchor: "object-rotate", max: 1, strategy: "reveal" }),
  "tracked-annotation": Object.freeze({ kind: "hit", anchor: "tracked-target", max: 1, strategy: "reveal" }),
  atmosphere: Object.freeze({ kind: "swell", anchor: "atmosphere-entry", max: 1, strategy: "reveal" }),
  "still-motion": Object.freeze({ kind: "swell", anchor: "still-motion-entry", max: 1, strategy: "reveal" }),
});
export const TREATMENT_CUE_RULES = DEFAULT_CUE_RULES;

const SEMANTIC_RULES = Object.freeze([
  { kinds: ["ocean-deep-sea", "underwater", "marine", "sonar", "submarine", "deep sea"], cue: { kind: "sonar-ping", anchor: "deep-sea-semantic" } },
  { kinds: ["document", "paper", "filing", "report", "label", "courtroom", "stamp"], cue: { kind: "paper-rustle", anchor: "document-semantic" } },
  { kinds: ["archival", "archive", "radio", "broadcast", "film reel", "newsreel"], cue: { kind: "radio-static", anchor: "archival-semantic" } },
  { kinds: ["retail", "store", "supermarket", "grocery", "checkout", "register", "cashier"], cue: { kind: "register-beep", anchor: "retail-semantic" } },
  { kinds: ["space", "orbit", "telemetry", "mission control", "satellite", "probe"], cue: { kind: "telemetry-blip", anchor: "space-semantic" } },
  { kinds: ["map", "route", "location", "globe", "locator"], cue: { kind: "map-ping", anchor: "map-semantic" } },
]);

/** Map a locked render transition to a conservative, density-capped sound role. */
export function transitionCueRule(transition = {}, { allowHardCutImpact = true } = {}) {
  const type = String(transition?.type || transition?.kind || transition?.transitionType || "hard-cut").toLowerCase().replaceAll("_", "-");
  if (type.includes("slice") || type.includes("glitch")) return { kind: "whoosh", assetRole: "glitch-whoosh", peakOffsetSec: 0, reason: "slice/glitch-cut" };
  if (type.includes("map") || type.includes("camera") || type.includes("pan") || type.includes("route")) return { kind: "whoosh", assetRole: "low-pass-whoosh", peakOffsetSec: 0, reason: "map/camera-move" };
  if (type.includes("ui") || type.includes("click") || type.includes("reveal")) return { kind: "pop", assetRole: "ui-click-pop", peakOffsetSec: 0, reason: "ui-reveal" };
  if (type === "hard-cut" || type === "hard" || type === "cut") return allowHardCutImpact ? { kind: "impact", assetRole: "sub-bass-impact", peakOffsetSec: 0, reason: "hard-cut-impact" } : { kind: null, assetRole: null, peakOffsetSec: 0, reason: "hard-cut-silent" };
  return { kind: null, assetRole: null, peakOffsetSec: 0, reason: "unmapped-transition" };
}

/** Return editorial event targets from explicit storyboard timing and the beat's own role. */
export function storyboardSfxTargets({ beat = {}, durationSec = 0, existingCues = [], editorialPolicy = {} } = {}) {
  if (editorialPolicy.enabled === false) return [];
  const kind = text(beat.kind || beat.beatKind || beat.role).toLowerCase().replaceAll("_", "-");
  const treatment = text(beat.treatmentId || beat.treatment).toLowerCase().replaceAll("_", "-");
  const reveal = /(?:^|[- ])(?:reveal|payoff|stat-callout|number-reveal)(?:$|[- ])/.test(`${kind} ${treatment}`) || kind === "stat";
  const chapter = Boolean(beat.chapterStart || beat.sectionStart || beat.chapterTurn || ["chapter-turn", "chapter-reveal", "section-turn"].includes(kind));
  const sot = kind === "sot" || Boolean(beat.sotId || beat.sot?.sotId);
  const targets = [];
  const explicitHit = [beat.revealAtSec, beat.hitAtSec, beat.landingAtSec, beat.statLandingAtSec, beat.timing?.revealAtSec, beat.timing?.landingAtSec].map(Number).find(Number.isFinite);
  const existingHit = existingCues.find(cue => ["hit", "impact"].includes(String(cue.kind).toLowerCase()));
  if (reveal) {
    const atSec = explicitHit ?? Number(existingHit?.atSec ?? Math.max(0, durationSec * 0.72));
    if (atSec >= 0 && atSec <= durationSec) targets.push({ event: "reveal-hit", atSec, impact: true, anchor: treatment || kind || "reveal" });
  }
  if (chapter) targets.push({ event: "chapter-turn", atSec: 0, anchor: "chapter-turn" });
  if (sot) targets.push({ event: "sot-lead-in", atSec: 0, anchor: text(beat.sotId || beat.sot?.sotId) || "sot-lead-in" });
  return targets;
}

/** Place a riser by measured peak offset, then land the impact on the reveal. */
export function alignPeakCue({ revealAtSec, durationSec, peakOffsetSec = null, kind = "riser", cueId = null } = {}) {
  const reveal = Number(revealAtSec), duration = Number(durationSec), peak = Number(peakOffsetSec);
  if (!Number.isFinite(reveal) || reveal < 0 || !Number.isFinite(duration) || duration <= 0) throw new Error("peak cue requires finite revealAtSec and durationSec");
  const offset = peakOffsetSec !== null && peakOffsetSec !== undefined && Number.isFinite(peak) && peak >= 0 ? peak : duration;
  return { cueId, kind, startSec: Number(Math.max(0, reveal - offset).toFixed(4)), peakAtSec: Number(reveal.toFixed(4)), durationSec: Number(Math.min(offset, duration).toFixed(4)), alignment: "measured-peak-to-reveal" };
}

const text = value => String(value ?? "").trim();
const finite = value => Number.isFinite(Number(value));
const round = value => Number(Number(value).toFixed(4));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function ruleFor(treatmentId) {
  return DEFAULT_CUE_RULES[text(treatmentId)] || null;
}

function semanticText(beat = {}) {
  return [beat.subject, beat.entity, beat.entities, beat.location, beat.era, beat.chapter, beat.text, beat.narration, beat.description, beat.intent, beat.mediaSubject, beat.treatmentId, beat.treatment].flat().filter(value => value !== undefined && value !== null).join(" ").toLowerCase();
}

/** Derive one conservative, scene-semantic cue from the visible/narrated
 * subject. Explicit treatment cues remain higher priority in autoplace. */
export function deriveSemanticCues({ beat = {}, durationSec = 1 } = {}) {
  const haystack = semanticText(beat);
  const found = SEMANTIC_RULES.find(rule => rule.kinds.some(term => haystack.includes(term)));
  if (!found) return [];
  return normalizeCues([{ ...found.cue, atSec: Math.max(0, Math.min(Number(durationSec) * 0.35, Number(durationSec) - 0.001)), intensity: 0.35 }], { durationSec });
}

export const sceneSemanticCues = deriveSemanticCues;

/** Normalize one contract row, throwing on an untrustworthy kind/time. */
export function normalizeCue(cue = {}, { durationSec = null } = {}) {
  if (!cue || typeof cue !== "object" || Array.isArray(cue)) throw new Error("SFX cue must be an object");
  const kind = text(cue.kind).toLowerCase();
  if (!KIND_SET.has(kind)) throw new Error(`SFX cue kind must be one of: ${CUE_KINDS.join(", ")}`);
  const atSec = Number(cue.atSec ?? cue.revealAtSec ?? cue.revealSec);
  if (!Number.isFinite(atSec) || atSec < 0) throw new Error("SFX cue atSec must be a finite non-negative number");
  if (durationSec !== null && Number.isFinite(Number(durationSec)) && atSec > Number(durationSec) + 0.001) {
    throw new Error("SFX cue atSec must remain inside its beat");
  }
  const intensity = finite(cue.intensity) ? clamp(Number(cue.intensity), 0, 1) : 0.5;
  const anchor = text(cue.anchor);
  return {
    atSec: round(atSec),
    kind,
    intensity: round(intensity),
    ...(anchor ? { anchor: anchor.slice(0, 80) } : {}),
  };
}

/** Normalize, deterministically sort, and de-duplicate a treatment cue list. */
export function normalizeCues(cues, options = {}) {
  if (cues === undefined || cues === null) return [];
  if (!Array.isArray(cues)) throw new Error("SFX cues must be an array");
  const rows = cues.map(cue => normalizeCue(cue, options));
  rows.sort((a, b) => a.atSec - b.atSec || a.kind.localeCompare(b.kind) || (a.anchor || "").localeCompare(b.anchor || ""));
  const out = [];
  for (const row of rows) {
    const previous = out.at(-1);
    if (previous && Math.abs(previous.atSec - row.atSec) < 0.001 && previous.kind === row.kind && previous.anchor === row.anchor) {
      if (row.intensity > previous.intensity) previous.intensity = row.intensity;
      continue;
    }
    out.push({ ...row });
  }
  return out;
}

function timelineText(renderOutput) {
  if (!renderOutput || typeof renderOutput !== "object") return "";
  const timeline = renderOutput.timeline;
  if (typeof timeline === "string") return timeline;
  if (timeline && typeof timeline === "object") return text(timeline.script || timeline.source || timeline.code);
  return "";
}

function revealPoints(renderOutput, durationSec) {
  const source = timelineText(renderOutput);
  const points = [];
  const expression = /t0\s*\+\s*(\d+(?:\.\d+)?)/g;
  for (const match of source.matchAll(expression)) {
    const at = Number(match[1]);
    if (Number.isFinite(at) && at >= 0 && at <= durationSec + 0.001) points.push(at);
  }
  const unique = [];
  for (const at of points.sort((a, b) => a - b)) if (!unique.length || at - unique.at(-1) >= 0.05) unique.push(at);
  return unique;
}

function fallbackPoint(durationSec) {
  return round(clamp(Math.min(0.24, durationSec * 0.18), 0, Math.max(0, durationSec - 0.001)));
}

/**
 * Derive conservative defaults when a renderer omitted `cues`. Explicit cues
 * always win. `renderOutput` is only inspected for deterministic timeline
 * reveal points; no DOM, browser, audio, or network work occurs here.
 */
export function deriveDefaultCues({ treatmentId, renderOutput = {}, beat = {}, durationSec = null } = {}) {
  const duration = durationSec !== null && durationSec !== undefined && Number.isFinite(Number(durationSec)) ? Number(durationSec) : Number(beat?.durationSec);
  const total = Number.isFinite(duration) && duration > 0 ? duration : 1;
  if (Array.isArray(renderOutput?.cues) && renderOutput.cues.length) return normalizeCues(renderOutput.cues, { durationSec: total });
  const rule = ruleFor(treatmentId);
  if (!rule) return [];
  const points = revealPoints(renderOutput, total);
  const selected = (points.length ? points : [fallbackPoint(total)]).slice(0, Math.max(1, Number(rule.max) || 1));
  const rows = selected.map((at, index) => ({
    atSec: at,
    kind: rule.kind,
    intensity: rule.strategy === "points" ? Math.max(0.25, 0.55 - index * 0.06) : 0.65,
    anchor: rule.anchor,
  }));
  return normalizeCues(rows, { durationSec: total });
}

export const defaultCueDerivation = deriveDefaultCues;
export const cuesFromRender = deriveDefaultCues;
