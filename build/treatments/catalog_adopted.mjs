/**
 * Engine port of the director-approved HyperFrames catalog set.  The registry
 * supplies the exact treatment id to this factory; all visible factual values
 * remain bound in params and are validated before the fragment is emitted.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import { validateDataTreatmentParams, formatDataValue } from "./data_treatment_params.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — catalog image looks use normalized data-color-grading and the documented blur animation control.
const mediaGradeAttribute=(grades,id)=>{const value=grades?.[id]||"";if(value&&(!/^data-color-grading="[^"]+"$/.test(value)))throw new TypeError(`normalized media grade ${id} is malformed`);return value;};

// A counter shows every frame at the precision of its target value (integer target -> integers, decimal target keeps its decimals).
export function counterFormatSpec(params = {}) {
  const base = { ...(params.numberFormat || {}) };
  if (Number.isInteger(base.minimumFractionDigits)) return { locale: params.locale, numberFormat: base }; // author-declared fixed precision wins
  delete base.minimumSignificantDigits; delete base.maximumSignificantDigits;
  const raw = String(Number(params.value));
  const targetDecimals = raw.includes("e") ? 0 : (raw.split(".")[1] || "").length;
  const configured = Number.isInteger(base.maximumFractionDigits) ? base.maximumFractionDigits : targetDecimals;
  const decimals = Math.min(targetDecimals, configured);
  return { locale: params.locale, numberFormat: { ...base, minimumFractionDigits: decimals, maximumFractionDigits: decimals } };
}
function formatCounterValue(value, params) {
  const spec = counterFormatSpec(params);
  return new Intl.NumberFormat(spec.locale || "en-US", spec.numberFormat).format(value);
}

// The marker sweeps over exactly the bound text line: box width = text width (+ fixed padding), height = one line.
export function markerHighlightGeometry(target = {}, value = "") {
  const lineText = String(value);
  const width = Math.max(1, Math.round((target.w ?? 0.28) * 1920));
  const fontPx = clamp(Math.round(width / (Math.max(1, lineText.length) * 0.56)), 36, 72);
  const pad = 14;
  const lineHeight = Math.round(fontPx * 1.5);
  const centerY = Math.round(((target.y ?? 0.34) + (target.h ?? 0.2) / 2) * 1080);
  return { textX: Math.round((target.x ?? 0.38) * 1920), textWidth: width, fontPx, pad, boxX: Math.round((target.x ?? 0.38) * 1920) - pad, boxWidth: width + pad * 2, boxY: centerY - Math.round(lineHeight / 2), boxHeight: lineHeight, centerY };
}

function counterTimeline(id, params, duration) {
  const key = id.replaceAll("-", "_");
  return `{const w69count_${key}={v:0};const w69fmt_${key}=${JSON.stringify(counterFormatSpec(params))};tl.to(w69count_${key},{v:${Number(params.value)},duration:${duration.toFixed(3)},ease:${JSON.stringify(params.easing)},onUpdate:function(){const e=document.querySelector('#catalog-${id} .catalog-value');if(e)e.textContent=new Intl.NumberFormat(w69fmt_${key}.locale,w69fmt_${key}.numberFormat).format(w69count_${key}.v);}},t0);}`;
}

// Edge seams: the outgoing shot pushes in slowly, the seam crosses at mid-beat, and the incoming shot settles from the matched scale.
// directional-wipe reveals the incoming shot behind the moving leading edge; light-sweep-pass hides the cut under the passing light band.
function edgeSeamTimeline(id, duration, windowSec) {
  const at = Math.max(0, duration / 2 - windowSec / 2), end = at + windowSec, root = `#catalog-${id}`;
  const push = `tl.fromTo('${root} .catalog-seam-outgoing',{scale:1},{scale:1.04,duration:${end.toFixed(3)},ease:'none'},t0);tl.fromTo('${root} .catalog-seam-incoming',{scale:1.04},{scale:1,duration:${(duration - at).toFixed(3)},ease:'power1.out'},t0+${at.toFixed(3)});`;
  if (id === "fade-through") {
    // Outgoing shot -> the through-colour card fills the frame -> the incoming shot appears under it -> the card clears.
    const half = windowSec / 2, mid = at + half;
    return push + `tl.fromTo('${root} .catalog-art',{autoAlpha:0},{autoAlpha:1,duration:${half.toFixed(3)},ease:'power1.in'},t0+${at.toFixed(3)});`
      + `tl.fromTo('${root} .catalog-seam-incoming',{autoAlpha:0},{autoAlpha:1,duration:.04,ease:'none'},t0+${mid.toFixed(3)});tl.set('${root} .catalog-seam-outgoing',{autoAlpha:0},t0+${(mid + .04).toFixed(3)});`
      + `tl.to('${root} .catalog-art',{autoAlpha:0,duration:${half.toFixed(3)},ease:'power1.out'},t0+${(mid + .04).toFixed(3)});`;
  }
  const band = `tl.fromTo('${root} .seam-shape',{x:-2200},{x:2200,duration:${windowSec.toFixed(3)},ease:'power1.inOut'},t0+${at.toFixed(3)});`;
  const reveal = id === "directional-wipe"
    ? `tl.fromTo('${root} .catalog-seam-incoming',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:${windowSec.toFixed(3)},ease:'power1.inOut'},t0+${at.toFixed(3)});`
    : `tl.fromTo('${root} .catalog-seam-incoming',{opacity:0},{opacity:1,duration:${(windowSec * .3).toFixed(3)},ease:'none'},t0+${(at + windowSec * .35).toFixed(3)});`;
  // Once the seam has crossed, the outgoing shot leaves the composition (no covered text lingers under the incoming shot).
  return push + reveal + band + `tl.set('${root} .catalog-seam-outgoing',{autoAlpha:0},t0+${end.toFixed(3)});`;
}

// Match cut: the scale-matched cut sits mid-beat so both shots are on screen long enough to read (2026-10-17: it cut 0.2 s into the
// beat, so the outgoing shot was gone before the first sample).
const matchCutAt = (duration, windowSec) => Math.max(0, duration / 2 - windowSec / 2);

// Text match cut: the bound text stays locked in place while the outgoing shot crosses into the incoming shot around the cut.
export function textMatchCutWindow(duration, windowSec, cutFraction) {
  const cut = duration * cutFraction;
  return { cut, start: cut - windowSec / 2, end: cut + windowSec / 2 };
}
function textMatchTimeline(id, duration, windowSec, cutFraction) {
  const w = textMatchCutWindow(duration, windowSec, cutFraction);
  const out = `#catalog-${id} .catalog-match-shot-outgoing`, inc = `#catalog-${id} .catalog-match-shot-incoming`;
  return `tl.fromTo('${out}',{opacity:1,scale:1},{opacity:0,scale:1.05,duration:${windowSec.toFixed(3)},ease:'none'},t0+${w.start.toFixed(3)});tl.fromTo('${inc}',{opacity:0,scale:1.05},{opacity:1,scale:1,duration:${windowSec.toFixed(3)},ease:'none'},t0+${w.start.toFixed(3)});`;
}

const STORY_WINDOW_H = 670;
const STORY_BAND_H = 150;
const STORY_PITCH = STORY_WINDOW_H + 20;

// Hold each chapter fully framed; move the camera only inside a short ease between chapters.
export function storyTransitions(count, duration) {
  const moves = Math.max(1, count - 1);
  const width = duration * .12;
  return Array.from({ length: count - 1 }, (_, index) => {
    const center = duration * .78 * (index + .5) / moves;
    return { index, start: center - width / 2, width, center };
  });
}

function storyTimeline(id, count, duration) {
  return storyTransitions(count, duration).map(move => `tl.fromTo('#catalog-${id} .catalog-story-track',{y:${-STORY_PITCH * move.index}},{y:${-STORY_PITCH * (move.index + 1)},duration:${move.width.toFixed(3)},ease:'power2.inOut'${move.index ? ",immediateRender:false" : ""}},t0+${move.start.toFixed(3)});tl.set('#catalog-${id} .catalog-story-caption-${move.index}',{opacity:0},t0+${move.center.toFixed(3)});tl.set('#catalog-${id} .catalog-story-caption-${move.index + 1}',{opacity:1},t0+${move.center.toFixed(3)});`).join("");
}

const ROOT = process.cwd();
const FONT_MANIFEST = JSON.parse(fs.readFileSync(`${ROOT}/fonts/catalog-adopted-fonts.json`, "utf8"));
const FONT_ASSETS = FONT_MANIFEST.fonts.map(row => ({ role: "font", file: row.file, sha256: row.sha256 }));
const FAMILY = Object.freeze({
  annotation: new Set(["hw-arrow", "hw-box-label", "hw-callout-circle", "outline-draw", "vox-annotate", "hw-path-text", "yt-circle-pointer", "freeze-frame-dressing"]),
  "still-camera": new Set(["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "push-in", "pull-back-reveal", "rack-focus", "camera-dolly-zoom"]),
  "data-viz": new Set(["decline-chart", "count-up", "number-wheel", "split-flap-board", "mk-line-graph", "animated-bar-chart", "nyt-graph", "bar-chart-race", "comparison-split", "before-after-wipe"]),
  map: new Set(["us-map-flow", "us-map"]),
  document: new Set(["marker-highlight", "strikethrough-replace"]),
  "archival-texture": new Set(["grain-overlay", "warm-grain", "vignette", "grade-split-reveal"]),
  structure: new Set(["pan-stations", "scroll-camera-story", "titlecard-calm", "vignelli", "swiss-grid", "lt-side-rule", "lt-accent-underline"]),
  "seam-transition": new Set(["cut-the-curve", "match-cut", "text-match-cut", "directional-wipe", "fade-through", "light-sweep-pass"]),
});
export const CATALOG_TREATMENT_IDS = Object.freeze(Object.values(FAMILY).flatMap(set => [...set]));
const TEXT_TREATMENTS = new Set(["hw-box-label", "vox-annotate", "hw-path-text", "split-flap-board", "number-wheel", "marker-highlight", "strikethrough-replace", "titlecard-calm", "vignelli", "swiss-grid", "lt-side-rule", "lt-accent-underline"]);
const DATA_TREATMENTS = FAMILY["data-viz"];
const CAMERA_TREATMENTS = FAMILY["still-camera"];
const DEPTH_TREATMENTS = new Set(["camera-rig-depth-stack", "parallax-zoom", "parallax-unzoom", "rack-focus", "camera-dolly-zoom"]);
const ARCHIVAL_TREATMENTS = FAMILY["archival-texture"];
const TRANSITIONS = FAMILY["seam-transition"];
// Seams whose own layers ARE the two shots (cut-the-curve, text-match-cut) always carry bound outgoing/incoming subjects. Edge seams
// (directional-wipe, light-sweep-pass) sit on a cut between two beats whose media are the shots; standalone (a qualification fixture)
// they carry optional subjects so the transition is visible and judgeable (2026-10-16: without them only a diagonal band rendered).
// match-cut takes the same optional complete pair; with one, its two scaled covers are the shots instead of the synthetic band (2026-10-17).
const SUBJECT_SEAMS = new Set(["cut-the-curve", "text-match-cut"]);
const EDGE_SEAMS = new Set(["directional-wipe", "light-sweep-pass", "fade-through"]);
const OPTIONAL_SUBJECT_SEAMS = new Set([...EDGE_SEAMS, "match-cut"]);
const seamSubjects = (id, seam) => SUBJECT_SEAMS.has(id) || (OPTIONAL_SUBJECT_SEAMS.has(id) && Boolean(seam?.outgoingSubject || seam?.incomingSubject));
const NO_RECONSTRUCTION = "Illustrative reconstruction";
export const COMPARISON_COLOR_SPACE = "srgb";
const esc = value => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
const number = value => typeof value === "number" && Number.isFinite(value);
const text = value => typeof value === "string" && value.trim().length > 0;
const clamp = (value, lo, hi) => Math.max(lo, Math.min(hi, value));
const sha256 = /^[a-f0-9]{64}$/i;
const digest = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const REF = /^[A-Za-z0-9][A-Za-z0-9._:/-]{1,159}$/;

export const PARAMS_SCHEMA = {
  type: "object", additionalProperties: true,
  properties: {
    title: { type: "string", maxLength: 80 }, label: { type: "string", maxLength: 80 },
    value: { type: "number" }, unit: { type: "string", maxLength: 24 }, date: { type: "string", maxLength: 40 },
    target: { type: "object" }, points: { type: "array", minItems: 2, maxItems: 12 }, states: { type: "array", minItems: 2, maxItems: 2 },
    rows: { type: "array", minItems: 2, maxItems: 12 }, source: { type: "object" }, provenance: { type: "object" },
    geometry: { type: "object" },
    depthMap: {
      type: "object", additionalProperties: false, required: ["file", "sha256", "maskConfidence"],
      properties: {
        file: { type: "string", minLength: 1 },
        sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        maskConfidence: { type: "number", minimum: 0.9, maximum: 1 },
      },
    },
    foregroundFile: { type: "string", minLength: 1 }, foregroundSha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
    focusPlanes: { type: "array", minItems: 2, maxItems: 2 }, heroMoment: { type: "boolean" },
    reconstruction: { type: "boolean" }, reconstructionLabel: { type: "string" },
    cameraFovDegrees: { type: "number", minimum: 20, maximum: 60 },
    frameMarginFraction: { type: "number", minimum: 0.08, maximum: 0.25 },
  },
};

function familyFor(id) { return Object.entries(FAMILY).find(([, ids]) => ids.has(id))?.[0] || null; }
function sourceErrors(params, errors, { factual = true } = {}) {
  const source = params.source || params.provenance || {};
  if (!text(source.sourceId) || !REF.test(source.sourceId)) errors.push("source.sourceId must be a bound source record id");
  if (!text(source.citation) || source.citation.length < 8) errors.push("source.citation must identify the factual source");
  if (factual && !sha256.test(source.sha256 || "")) errors.push("factual source must carry a SHA-256 digest");
  if (params.reconstruction === true && params.reconstructionLabel !== NO_RECONSTRUCTION) errors.push(`reconstructions must display the exact label ${JSON.stringify(NO_RECONSTRUCTION)}`);
  if (params.reconstructionLabel && params.reconstructionLabel !== NO_RECONSTRUCTION) errors.push(`reconstructionLabel must be ${JSON.stringify(NO_RECONSTRUCTION)}`);
}
function targetErrors(target, errors) {
  if (!target || typeof target !== "object" || Array.isArray(target)) { errors.push("target must be a source-bound normalized rectangle"); return; }
  for (const key of ["x", "y", "w", "h"]) if (!number(target[key])) errors.push(`target.${key} must be finite`);
  if (["x", "y", "w", "h"].every(key => number(target[key]))) {
    if (target.x < 0 || target.y < 0 || target.w <= 0 || target.h <= 0 || target.x + target.w > 1 || target.y + target.h > 1) errors.push("target must fit inside normalized source bounds");
  }
}
// Camera coverage (2026-10-17): a still-camera move must never show past the photo's real content - the edge of the image element
// (a dark void) or a border/letterbox/padding baked into the source. contentBounds is the normalized rectangle of real content
// (default: the whole frame). The visible window of a layer scaled by s about its centre and shifted by (x, y) px spans
// u in [0.5 - (0.5 + x/W)/s, 0.5 + (0.5 - x/W)/s] (same for v); keeping it inside contentBounds needs a minimum scale and clamps the pan.
const FULL_FRAME = Object.freeze({x: 0, y: 0, w: 1, h: 1});
function contentBoundsOf(params = {}) { return params.contentBounds || FULL_FRAME; }
export function minCoverScale(bounds = FULL_FRAME) {
  const axis = (start, extent) => { const room = Math.min(0.5 - start, start + extent - 0.5); return room > 0 ? 0.5 / room : Infinity; };
  // +0.0001 so the 4-decimal timeline scale never rounds below the cover scale.
  return Math.max(1, axis(bounds.x, bounds.w) + 1e-4, axis(bounds.y, bounds.h) + 1e-4);
}
export function coverWindow({scale, x = 0, y = 0, bounds = FULL_FRAME, width, height}) {
  const s = Math.max(scale, minCoverScale(bounds));
  const clampAxis = (value, size, start, extent) => {
    const low = (0.5 - s * (start + extent - 0.5)) * size, high = (s * (0.5 - start) - 0.5) * size;
    // Half a pixel inside the exact limit so the 2-decimal timeline values can never round past the content edge.
    const safeLow = Math.min(low + 0.5, (low + high) / 2), safeHigh = Math.max(high - 0.5, (low + high) / 2);
    return Math.min(safeHigh, Math.max(safeLow, value));
  };
  return {scale: s, x: clampAxis(x, width, bounds.x, bounds.w), y: clampAxis(y, height, bounds.y, bounds.h)};
}
function contentBoundsErrors(bounds, errors) {
  if (bounds === undefined) return;
  targetErrors(bounds, errors);
  if (errors.length) return;
  if (!Number.isFinite(minCoverScale(bounds)) || minCoverScale(bounds) > 2) errors.push("contentBounds must contain the frame centre with enough content to fill the frame at no more than 2x");
}
function validate(params, input = {}, id = "") {
  const errors = [];
  if (!params || typeof params !== "object" || Array.isArray(params)) return { valid: false, errors: ["params must be an object"] };
  const family = familyFor(id);
  if (!family) errors.push(`unknown catalog treatment ${id}`);
  const visibleCopy = [params.title, params.label, params.reconstructionLabel, ...(params.focusPlanes || []).map(row => row?.label), ...(params.stations || []).map(row => row?.label), ...(params.chapters || []).map(row => row?.title)].filter(text).join(" ");
  if (TEXT_TREATMENTS.has(id) && !visibleCopy) errors.push("visible text treatment requires a bound title or label");
  if (visibleCopy) {
    const words = visibleCopy.split(/\s+/).filter(Boolean).length;
    const minimumHold = Math.max(2.8, words * 60 / 150);
    const duration = Number(input?.beat?.durationSec);
    if (Number.isFinite(duration) && duration < minimumHold) errors.push(`visible copy requires at least ${minimumHold.toFixed(2)}s reading time`);
    const fontSize = Number(params.fontPxAt1080 ?? 42);
    if (!Number.isFinite(fontSize) || fontSize < 42) errors.push("visible text must be at least 42px at 1080p");
    const safe = params.safeArea || { left: 0.08, right: 0.08, top: 0.08, bottom: 0.08 };
    for (const key of ["left", "right", "top", "bottom"]) if (!number(safe[key]) || safe[key] < 0.06 || safe[key] > 0.18) errors.push(`safeArea.${key} must stay between 0.06 and 0.18 of frame`);
  }
  if (family === "annotation") { targetErrors(params.target, errors); sourceErrors(params, errors); }
  if (id === "marker-highlight" && !(text(params.quote) || text(params.label))) errors.push("marker-highlight requires exact visible source text");
  if (id === "strikethrough-replace" && (!text(params.quote) || !text(params.replacement))) errors.push("strikethrough-replace requires exact source text and an explicitly approved replacement");
  if (id === "outline-draw" && (!Array.isArray(params.target?.points) || params.target.points.length < 3 || params.target.points.some(point => !Array.isArray(point) || point.length < 2 || !number(point[0]) || !number(point[1]) || point[0] < 0 || point[0] > 1 || point[1] < 0 || point[1] > 1))) errors.push("outline-draw requires a source-bound normalized target.points path");
  if (id === "hw-path-text" && (!Array.isArray(params.pathPoints) || params.pathPoints.length < 2 || params.pathPoints.some(point => !Array.isArray(point) || point.length < 2 || !number(point[0]) || !number(point[1]) || point[0] < 0 || point[0] > 1 || point[1] < 0 || point[1] > 1))) errors.push("hw-path-text requires source-bound normalized pathPoints");
  if (CAMERA_TREATMENTS.has(id)) {
    contentBoundsErrors(params.contentBounds, errors);
    const media = input?.media || {};
    if (!text(media.file || media.sourceFile || media.path || params.imageFile)) errors.push("still-camera treatments require the currently bound image media file");
    sourceErrors(params, errors);
    if (media.sha256 && params.source?.sha256 && String(media.sha256).toLowerCase() !== String(params.source.sha256).toLowerCase()) errors.push("still-camera source hash must match the bound image media hash");
    if (params.cameraFovDegrees !== undefined && (!number(params.cameraFovDegrees) || params.cameraFovDegrees < 20 || params.cameraFovDegrees > 60)) errors.push("cameraFovDegrees must be finite and between 20 and 60 degrees");
    if (params.frameMarginFraction !== undefined && (!number(params.frameMarginFraction) || params.frameMarginFraction < 0.08 || params.frameMarginFraction > 0.25)) errors.push("frameMarginFraction must be finite and between 0.08 and 0.25");
    if (DEPTH_TREATMENTS.has(id)) {
      if (!params.depthMap || !text(params.depthMap.file) || !sha256.test(params.depthMap.sha256 || "")) errors.push("depth treatment requires a hash-bound depth map asset");
      if (!params.depthMap || !number(params.depthMap.maskConfidence) || params.depthMap.maskConfidence < 0.9) errors.push("depth treatment requires maskConfidence >= 0.9");
      if (!text(params.foregroundFile) || !sha256.test(params.foregroundSha256 || "")) errors.push("depth treatment requires a hash-bound foreground cutout");
    }
    if (id === "rack-focus" && (!Array.isArray(params.focusPlanes) || params.focusPlanes.length !== 2 || params.focusPlanes.some(row => !text(row?.label) || row.sourceId !== params.source?.sourceId))) errors.push("rack-focus requires two focus-plane labels bound to the reviewed image source");
    if (id === "camera-dolly-zoom" && !(params.heroMoment === true || input?.beat?.heroMoment === true)) errors.push("camera-dolly-zoom is restricted to an explicitly approved hero moment");
    if (id === "camera-dolly-zoom") {
      targetErrors(params.target, errors);
      if (params.target && ["x", "y", "w", "h"].every(key => number(params.target[key]))) {
        const margin = params.frameMarginFraction ?? 0.1;
        if (params.target.w > 1 - margin * 2 || params.target.h > 1 - margin * 2) errors.push("camera-dolly-zoom subject bbox must fit inside the requested object margin before motion");
        else if (minCoverScale(contentBoundsOf(params)) > (1 - margin * 2) / Math.max(params.target.w, params.target.h)) errors.push("camera-dolly-zoom cannot keep the subject inside its margin while the frame stays inside the source content");
      }
    }
  }
  if (DATA_TREATMENTS.has(id)) {
    if (id !== "before-after-wipe") errors.push(...validateDataTreatmentParams(id, params).errors);
    sourceErrors(params, errors);
    const values = id === "bar-chart-race" ? params.frames?.at(-1)?.rows || [] : Array.isArray(params.points) ? params.points : Array.isArray(params.rows) ? params.rows : [];
    if (id === "bar-chart-race") {
      if (!Array.isArray(params.frames) || params.frames.length < 2 || params.frames.length > 4) errors.push("bar-chart-race requires two to four dated source-bound frames");
      const labels = params.frames?.[0]?.rows?.map(row => row.label) || [];
      if (!labels.length || labels.length > 6) errors.push("bar-chart-race frames must contain one to six stable series");
      for (const [index, frame] of (params.frames || []).entries()) {
        if (!text(frame?.date) || frame.dateSourceId !== params.source?.dateSourceId || !Array.isArray(frame.rows) || frame.rows.length !== labels.length) errors.push(`bar-chart-race frame ${index + 1} needs a date source id and the stable series set`);
        else if (frame.rows.some((row, rowIndex) => row.label !== labels[rowIndex] || !number(row.value) || !text(row.unit) || !text(row.sourceId))) errors.push(`bar-chart-race frame ${index + 1} has unbound or inconsistent series rows`);
      }
    }
    if (id === "before-after-wipe") {
      if (!Array.isArray(params.states) || params.states.length !== 2) errors.push("before-after-wipe requires exactly two dated source image states");
      for (const [index, state] of (params.states || []).entries()) if (!text(state?.file) || !sha256.test(state?.sha256 || "") || !text(state?.label) || !text(state?.date) || !text(state?.dateSourceId) || !text(state?.sourceId) || !text(state?.citation) || state.citation.length < 8 || !sha256.test(state?.rightsReceipt || "")) errors.push(`before-after state ${index + 1} requires a local hash-bound, rights-bound image, label, date, dateSourceId, sourceId and citation`);
      if (params.samePlaceAndAngle !== true) errors.push("before-after-wipe must prove the same place and camera angle");
      if (!text(params.pairId) || params.states?.some(state => state?.pairId !== params.pairId)) errors.push("before-after-wipe states must bind the declared comparison pair");
      if (!text(params.colorSpace) || params.colorSpace.toLowerCase() !== "srgb" || params.states?.some(state => String(state?.colorSpace || "").toLowerCase() !== "srgb")) errors.push("before-after-wipe sources must use the declared sRGB comparison space");
      if (!number(params.transitionDurationSec) || params.transitionDurationSec < 0.25 || params.transitionDurationSec > 0.8) errors.push("before-after-wipe transitionDurationSec must stay between 0.25 and 0.8 seconds");
      if (params.transitionEasing !== "power1.inOut") errors.push("before-after-wipe requires the qualified power1.inOut transition easing");
      const beatDuration = Number(input?.beat?.durationSec);
      if (Number.isFinite(beatDuration) && params.transitionDurationSec > beatDuration) errors.push("before-after-wipe transition cannot exceed its beat duration");
      if (params.states?.length === 2) {
        const [before, after] = params.states;
        for (const key of ["placeId", "viewpointId", "subjectId"]) if (!text(before?.[key]) || before[key] !== after?.[key]) errors.push(`before-after-wipe sources must share the same ${key}`);
        for (const state of params.states) if (!Number.isInteger(state?.width) || state.width <= 0 || !Number.isInteger(state?.height) || state.height <= 0) errors.push("before-after-wipe sources require measured positive dimensions");
        if (Number.isInteger(before?.width) && Number.isInteger(before?.height) && Number.isInteger(after?.width) && Number.isInteger(after?.height)) {
          const beforeAspect = before.width / before.height, afterAspect = after.width / after.height;
          if (!(beforeAspect > 0) || !(afterAspect > 0) || Math.abs(beforeAspect - afterAspect) > 0.01) errors.push("before-after-wipe sources must have comparable aspect dimensions");
        }
        if (!text(before?.date) || !text(after?.date) || before.date === after.date) errors.push("before-after-wipe requires distinct source-bound eras");
      }
    }
    if (id === "comparison-split") {
      if (!Array.isArray(params.rows) || params.rows.length !== 2) errors.push("comparison-split requires exactly two paired values");
      if (!text(params.pairId) || params.rows?.some(row => row?.pairId !== params.pairId)) errors.push("comparison-split values must bind the same declared pair");
      if (String(params.colorSpace || "").toLowerCase() !== "srgb") errors.push("comparison-split requires sRGB compositing");
      for (const [index, row] of (params.rows || []).entries()) {
        if (!sha256.test(row?.sourceSha256 || "")) errors.push(`comparison-split value ${index + 1} requires a source SHA-256`);
        if (!sha256.test(row?.rightsReceipt || "")) errors.push(`comparison-split value ${index + 1} requires a hash-bound rights receipt`);
      }
      if (params.rows?.length === 2 && (params.rows[0].unit || params.unit) !== (params.rows[1].unit || params.unit)) errors.push("comparison-split values require one comparable unit");
      if (params.rows?.length === 2 && (params.rows[0].sourceId === params.rows[1].sourceId || params.rows.some(row => !text(row?.claimId || params.claimId)))) errors.push("comparison-split values require distinct source rows bound to the comparison claim");
    } else if (!["count-up", "number-wheel", "before-after-wipe"].includes(id) && (!values.length || values.length < 2)) errors.push("data treatment requires at least two source-bound rows");
    if (["mk-line-graph", "nyt-graph", "decline-chart"].includes(id) && values.length > 6) errors.push(`${id} supports at most six readable data points per treatment`);
    if (["animated-bar-chart", "split-flap-board"].includes(id) && values.length > 8) errors.push(`${id} supports at most eight readable rows per treatment`);
    if (["count-up", "number-wheel"].includes(id) && (!number(params.value) || !text(params.unit))) errors.push("numeric treatment requires a value and visible unit");
    for (const [index, row] of values.entries()) {
      if (!text(row?.label)) errors.push(`data row ${index + 1} requires a visible label`);
      if (!number(row?.value)) errors.push(`data row ${index + 1} requires a finite numeric value`);
      if (!text(row?.unit || params.unit)) errors.push(`data row ${index + 1} requires a unit`);
      if (!text(row?.sourceId)) errors.push(`data row ${index + 1} requires its own bound source id`);
      if (row?.date !== undefined && !text(row.dateSourceId || params.source?.dateSourceId)) errors.push(`data row ${index + 1} date requires a source id`);
    }
  }
  if (family === "map") {
    sourceErrors(params, errors);
    const geometry = params.geometry;
    const validPoint = point => Array.isArray(point) && point.length === 2 && point.every(value => number(value) && value >= 0 && value <= 1);
    if (!text(geometry?.sourceId) || !sha256.test(geometry?.sha256 || "") || !text(geometry?.credit)) errors.push("map geometry requires sourceId, SHA-256 and credit provenance");
    if (!Array.isArray(geometry?.states) || geometry.states.length < 7) errors.push("US map requires at least seven bound state outline records");
    for (const state of geometry?.states || []) {
      if (!text(state?.code) || !text(state?.name) || !text(state?.sourceId) || !sha256.test(state?.sha256 || "") || !Array.isArray(state?.rings) || !state.rings.length || state.rings.some(ring => !Array.isArray(ring) || ring.length < 3 || ring.some(point => !validPoint(point))) || !validPoint(state?.label)) errors.push("every state needs named normalized rings, label anchor and hash-bound source");
      else if (digest(state.rings) !== state.sha256) errors.push(`state ${state.code} outline hash does not match its rings`);
    }
    if (!Array.isArray(params.highlightedStates) || params.highlightedStates.length < 1 || params.highlightedStates.some(code => !geometry?.states?.some(state => state.code === code))) errors.push("highlighted states must name states in the bound geometry");
    if (id === "us-map-flow") {
      const flow = params.flow;
      if (!text(flow?.sourceId) || !sha256.test(flow?.sha256 || "") || !Array.isArray(flow?.coordinates) || flow.coordinates.length < 2 || flow.coordinates.some(point => !validPoint(point)) || !text(flow?.origin) || !text(flow?.destination)) errors.push("US map flow requires a source-bound polyline and endpoint labels");
      else if (digest(flow.coordinates) !== flow.sha256) errors.push("flow hash does not match its coordinates");
    }
  }
  if (family === "document") { targetErrors(params.target, errors); sourceErrors(params, errors); if (!text(params.quote || params.label)) errors.push("document treatment requires an exact source-text quote or label"); }
  if (family === "archival-texture") {
    sourceErrors(params, errors);
    const sourceType = String(params.source?.sourceType || input?.media?.sourceType || "").toLowerCase();
    if (!/archiv|histor|document|photo/.test(sourceType)) errors.push("archival texture treatments require a reviewed archival/document source class");
    if (id === "grade-split-reveal") {
      if (!Array.isArray(params.states) || params.states.length !== 2 || params.states.some(row => !text(row?.file) || !sha256.test(row?.sha256 || "") || !text(row?.label) || !text(row?.sourceId) || !text(row?.citation))) errors.push("grade-split-reveal requires two hash-bound, labelled source-derived grade plates");
      if (params.sameSourceId !== params.source?.sourceId) errors.push("grade-split-reveal states must bind to the same reviewed source id");
      if (!text(params.colorSpace) || params.colorSpace.toLowerCase() !== "srgb" || params.states?.some(row => String(row?.colorSpace || "").toLowerCase() !== params.colorSpace.toLowerCase())) errors.push("grade-split-reveal plates must preserve the declared sRGB color space");
      if (params.states?.some(row => row?.sourceId !== params.sameSourceId || !sha256.test(row?.rightsReceipt || ""))) errors.push("grade-split-reveal plates must bind the same source and hash-bound rights evidence");
    }
  }
  if (family === "structure") {
    if (!text(params.title || params.label)) errors.push("structure treatment requires a bound title or label");
    if (id === "pan-stations") {
      sourceErrors(params, errors);
      if (!Array.isArray(params.stations) || params.stations.length < 2 || params.stations.length > 5 || params.stations.some(row => !text(row?.label) || row.sourceId !== params.source?.sourceId || !text(row?.citation) || !number(row?.x) || !number(row?.y) || row.x < 0 || row.x > 1 || row.y < 0 || row.y > 1)) errors.push("pan-stations requires two to five source-bound labels and normalized positions");
    }
    if (id === "scroll-camera-story") {
      sourceErrors(params, errors);
      if (!Array.isArray(params.chapters) || params.chapters.length < 2 || params.chapters.length > 5 || params.chapters.some(row => !text(row?.title) || !text(row?.sourceId) || !text(row?.citation) || !text(row?.file) || !sha256.test(row?.sha256 || ""))) errors.push("scroll-camera-story requires two to five hash-bound, source-cited chapter panels");
      const hold = (params.chapters || []).length * 2.8;
      if (Number(input?.beat?.durationSec) > 0 && Number(input.beat.durationSec) < hold) errors.push(`scroll-camera-story needs ${hold.toFixed(1)}s to hold each chapter label`);
    }
    if (id === "lt-side-rule" || id === "lt-accent-underline") {
      if (!text(params.place || params.date)) errors.push("place/date lower third requires a bound place or date");
      sourceErrors(params, errors);
    }
  }
  if (TRANSITIONS.has(id)) {
    const seam = params.seam || {};
    if (!text(seam.incomingBeatId) || !text(seam.outgoingBeatId)) errors.push("transition treatment requires exact incoming/outgoing beat ids");
    if (!text(seam.matchAxis) || !["x", "y", "scale", "text", "direction"].includes(seam.matchAxis)) errors.push("transition requires an approved matchAxis");
    if (!number(seam.transitionWindowSec) || seam.transitionWindowSec < 0.25 || seam.transitionWindowSec > 0.8) errors.push("transitionWindowSec must stay between 0.25 and 0.8 seconds");
    const beatDuration = Number(input?.beat?.durationSec);
    if (Number.isFinite(beatDuration) && number(seam.transitionWindowSec) && seam.transitionWindowSec > beatDuration) errors.push("transition window cannot exceed its beat duration");
    if (["cut-the-curve", "directional-wipe"].includes(id) && (seam.motionAligned !== true || !number(seam.speedRatio) || seam.speedRatio < 0.8 || seam.speedRatio > 1.25)) errors.push("motion seam requires explicit alignment and a matched 0.8–1.25 speed ratio");
    if (["match-cut", "text-match-cut"].includes(id) && !text(seam.matchEvidence)) errors.push("match cut requires evidence describing the exact shared visual axis");
    if (id === "text-match-cut" && (seam.textMatch !== true || !text(seam.exactText))) errors.push("text-match-cut requires the exact repeated source-bound text");
    if (seamSubjects(id, seam)) for (const [role, subject] of [["outgoing", seam.outgoingSubject], ["incoming", seam.incomingSubject]]) if (!text(subject?.label) || !text(subject?.sourceId) || !text(subject?.file) || !sha256.test(subject?.sha256 || "")) errors.push(`${role} subject requires label, sourceId, file and SHA-256`);
    if (id === "cut-the-curve" || id === "text-match-cut") {
      if (!number(seam.cutAtMotionFraction) || seam.cutAtMotionFraction < 0.35 || seam.cutAtMotionFraction > 0.75) errors.push(`${id} must cut mid-motion between 35% and 75% of the source move`);
      if (id === "cut-the-curve" && (!["x", "y", "direction"].includes(seam.matchAxis) || !["forward", "reverse"].includes(seam.direction))) errors.push("cut-the-curve requires a bound movement axis and direction");
    }
    if (id === "fade-through" && !text(seam.resetReason)) errors.push("fade-through requires a clear time/place reset reason");
    if (id === "light-sweep-pass" && params.sparingApproval !== true) errors.push("light-sweep-pass requires explicit sparingApproval from the storyboard contract");
  }
  if (params.date && !text(params.source?.dateSourceId || params.provenance?.dateSourceId)) errors.push("visible date requires source.dateSourceId");
  if (Array.isArray(params.states)) {
    const words = params.states.flatMap(state => [state?.label, state?.date]).filter(text).join(" ").split(/\s+/).filter(Boolean).length;
    if (words && Number(input?.beat?.durationSec) > 0 && Number(input.beat.durationSec) < Math.max(2.8, words * 60 / 150)) errors.push("state labels and dates need a minimum 2.8 second read hold");
  }
  if (params.reconstruction === true && params.reconstructionLabel !== NO_RECONSTRUCTION) errors.push(`reconstructions must display the exact label ${JSON.stringify(NO_RECONSTRUCTION)}`);
  return { valid: errors.length === 0, errors: [...new Set(errors)] };
}

function gradeAttr(input,id){return mediaGradeAttribute(input?.context?.mediaTreatmentGrades,id);}
function sourceMedia(input, params, gradeId=null) {
  const raw = input?.media?.file || input?.media?.sourceFile || input?.media?.path || params.imageFile;
  const attr=gradeId?gradeAttr(input,gradeId):"";
  const blurStyle=gradeId==="catalog:rack-focus:blur"?'style="--hf-color-grading-blur:0" ':"";
  return text(raw) ? `<img class="catalog-photo" ${attr} ${blurStyle}src="${esc(raw)}" alt=""/>` : "";
}
function visibleLabel(params) { return String(params.label || params.title || params.quote || ""); }
function valuesOf(params) { return Array.isArray(params.points) ? params.points : Array.isArray(params.rows) ? params.rows : []; }
function renderSvg(id, params, palette) {
  const gold = palette.signal, paper = palette.paper, ink = palette.ink, muted = palette.muted;
  const label = esc(visibleLabel(params));
  if (FAMILY.annotation.has(id) || FAMILY.document.has(id)) {
    const b = params.target || { x: 0.38, y: 0.34, w: 0.22, h: 0.2 };
    const x = Math.round(b.x * 1920), y = Math.round(b.y * 1080), w = Math.round(b.w * 1920), h = Math.round(b.h * 1080);
    const points = params.target?.points;
    const shape = id === "outline-draw" && Array.isArray(points) ? `<polygon class="catalog-draw-path" points="${points.map(point => `${Math.round(point[0] * 1920)},${Math.round(point[1] * 1080)}`).join(" ")}"/>` : /circle|pointer/.test(id) ? `<ellipse class="catalog-draw-path" cx="${x + w / 2}" cy="${y + h / 2}" rx="${w / 2 + 18}" ry="${h / 2 + 18}"/>` : id === "marker-highlight" ? `<rect class="catalog-draw-path" x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${gold}" fill-opacity=".28"/>` : `<rect class="catalog-draw-path" x="${x}" y="${y}" width="${w}" height="${h}" rx="8"/>`;
    const line = `<path d="M ${x + w / 2} ${y} L ${x + w / 2 + 96} ${Math.max(108, y - 90)}"/>`;
    if (id === "hw-path-text" && Array.isArray(params.pathPoints)) {
      const d = params.pathPoints.map((point, index) => `${index ? "L" : "M"} ${Math.round(point[0] * 1920)} ${Math.round(point[1] * 1080)}`).join(" ");
      return `<svg viewBox="0 0 1920 1080"><defs><path id="catalog-path" d="${d}"/></defs><path d="${d}" fill="none" stroke="${gold}" stroke-width="6"/><text><textPath href="#catalog-path" startOffset="20%">${label}</textPath></text></svg>`;
    }
    if (id === "strikethrough-replace") return `<svg viewBox="0 0 1920 1080"><text x="${x}" y="${y + 80}">${esc(params.quote)}</text><path d="M${x} ${y + 60} H${x + w}" stroke="${gold}" stroke-width="8"/><text x="${x}" y="${y + 180}">${esc(params.replacement)}</text></svg>`;
    if (id === "marker-highlight") { const m = markerHighlightGeometry(params.target, params.quote || params.label); return `<svg viewBox="0 0 1920 1080"><rect class="catalog-marker-highlight-fill" x="${m.boxX}" y="${m.boxY}" width="${m.boxWidth}" height="${m.boxHeight}" rx="6" fill="${gold}" fill-opacity=".6"/><text class="catalog-marker-highlight-text" x="${m.textX}" y="${m.centerY}" dominant-baseline="central" style="font-size:${m.fontPx}px" textLength="${m.textWidth}" lengthAdjust="spacing">${esc(params.quote || params.label)}</text></svg>`; }
    return `<svg viewBox="0 0 1920 1080" aria-hidden="true"><g fill="none" stroke="${gold}" stroke-width="8">${shape}${id.includes("arrow") || id.includes("pointer") || id.includes("path") ? line : ""}</g><text x="${Math.max(154, Math.min(1510, x + w + 108))}" y="${Math.max(146, y - 44)}">${label}</text></svg>`;
  }
  if (DATA_TREATMENTS.has(id)) {
    if (["count-up", "number-wheel"].includes(id)) return `<svg viewBox="0 0 1920 1080" aria-hidden="true"></svg>`;
    const values = valuesOf(params); const rows = values;
    const max = Math.max(...(id === "bar-chart-race" ? params.frames.flatMap(frame => frame.rows) : rows).map(row => Math.abs(Number(row.value) || 0)), 1);
    if (id === "bar-chart-race") return `<svg viewBox="0 0 1920 1080"><text class="title" x="240" y="172">${label}</text>${params.frames.map((frame, frameIndex) => `<g class="catalog-race-frame catalog-race-frame-${frameIndex}" opacity="${frameIndex === 0 ? 1 : 0}"><text class="row-value" x="240" y="236">${esc(frame.date)}</text>${frame.rows.map((row, i) => { const y=300+i*92, width=clamp(Math.abs(Number(row.value)||0)/max*780,0,780);return `<text class="row-label" x="260" y="${y+27}">${esc(row.label)}</text><rect class="catalog-chart-bar" x="560" y="${y}" width="${width}" height="50" rx="4" fill="${i%2?muted:gold}"/><text class="row-value" x="${Math.min(1390,574+width)}" y="${y+35}">${esc(`${formatDataValue(row.value, params)} ${row.unit}`)}</text>`;}).join("")}</g>`).join("")}<text class="source" x="240" y="940">SOURCE | ${esc(params.source?.sourceId || "")}</text></svg>`;
    if (["mk-line-graph", "nyt-graph", "decline-chart"].includes(id)) {
      const step = 1300 / Math.max(1, rows.length - 1);
      const minValue = Math.min(...rows.map(row => Number(row.value)));
      const span = Math.max(1, max - Math.min(0, minValue));
      const coords = rows.map((row, i) => `${Math.round(270 + i * step)},${760 - (Number(row.value) - Math.min(0, minValue)) / span * 420}`).join(" ");
      const labels = rows.map((row, i) => { const x = Math.round(270 + i * step), y = 760 - (Number(row.value) - Math.min(0, minValue)) / span * 420; return `<text class="row-label" text-anchor="middle" x="${x}" y="820">${esc(row.label)}</text><g class="catalog-line-point"><circle cx="${x}" cy="${y}" r="10" fill="${gold}"/><text class="row-value" text-anchor="middle" x="${x}" y="${y - 22}">${esc(new Intl.NumberFormat(params.locale, params.numberFormat).format(Number(row.value)))} ${esc(row.unit || params.unit)}</text></g>`; }).join("");
      return `<svg viewBox="0 0 1920 1080"><text class="title" x="240" y="172">${label}</text><path d="M240 770 H1700" stroke="${muted}" stroke-width="3"/><polyline class="catalog-line-path" points="${coords}" fill="none" stroke="${gold}" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"/>${labels}<text class="source" x="240" y="940">${esc(params.unit || "")} · SOURCE ${esc(params.source?.sourceId || "")}</text></svg>`;
    }
    if (id === "split-flap-board") return `<svg viewBox="0 0 1920 1080"><text class="title" x="240" y="172">${label}</text>${rows.slice(0, 6).map((row, i) => { const y=250+i*112;return `<text class="row-label" x="250" y="${y+48}">${esc(row.label)}</text><rect x="800" y="${y}" width="680" height="76" rx="5" fill="${ink}" stroke="${muted}" stroke-width="3"/><text class="row-value" x="840" y="${y+52}">${esc(`${formatDataValue(row.value, params)} ${row.unit||params.unit||""}`.trim())}</text>`; }).join("")}<text class="source" x="240" y="940">SOURCE · ${esc(params.source?.sourceId || "")}</text></svg>`;
    if (id === "comparison-split") return `<svg viewBox="0 0 1920 1080"><text class="title" x="240" y="172">${label}</text>${rows.slice(0, 2).map((row, i) => {const x=i?1010:250;return `<rect x="${x}" y="280" width="650" height="540" fill="${i?muted:gold}" opacity=".18" stroke="${i?muted:gold}" stroke-width="4"/><text class="row-label" x="${x+40}" y="390">${esc(row.label)}</text><text class="comparison-value" x="${x+40}" y="570">${esc(formatDataValue(row.value, params))}</text><text class="row-value" x="${x+40}" y="660">${esc(row.unit||params.unit||"")}</text>`;}).join("")}<text class="source" x="240" y="940">SOURCE · ${esc(params.source?.sourceId || "")}</text></svg>`;
    const bars = rows.slice(0, 8).map((row, i) => { const y = 270 + i * 92, width = clamp(Math.abs(Number(row.value) || 0) / max * 780, 0, 780); return `<text class="row-label" x="260" y="${y + 27}">${esc(row.label)}</text><rect class="catalog-chart-bar" x="560" y="${y}" width="${width}" height="50" rx="4" fill="${i % 2 ? muted : gold}"/><text class="row-value" x="${Math.min(1390, 574 + width)}" y="${y + 35}">${esc(`${formatDataValue(row.value, params)} ${row.unit || params.unit || ""}`.trim())}</text>`; }).join("");
    return `<svg viewBox="0 0 1920 1080"><text class="title" x="240" y="172">${label}</text>${bars}<text class="source" x="240" y="940">SOURCE · ${esc(params.source?.sourceId || params.provenance?.sourceId || "")}</text></svg>`;
  }
  if (FAMILY.map.has(id)) {
    const project = point => `${Math.round(point[0] * 1480 + 220)},${Math.round(point[1] * 690 + 170)}`;
    const selected = new Set(params.highlightedStates);
    const states = params.geometry.states.map(state => {
      const paths = state.rings.map(ring => `M${ring.map(project).join(" L")} Z`).join(" ");
      const highlighted = selected.has(state.code);
      const stateLabel = highlighted ? `<text class="catalog-map-state-label" x="${Math.round(state.label[0] * 1480 + 220)}" y="${Math.round(state.label[1] * 690 + 170)}" text-anchor="middle">${esc(state.code)}</text>` : "";
      return `<path class="catalog-map-state" data-state="${esc(state.code)}" data-highlighted="${highlighted}" data-source-id="${esc(state.sourceId)}" d="${paths}" fill="${highlighted ? gold : paper}" fill-opacity="${highlighted ? ".58" : ".13"}" stroke="${highlighted ? paper : muted}" stroke-width="${highlighted ? 3 : 2}"/>${stateLabel}`;
    }).join("");
    const flow = id === "us-map-flow" ? `<polyline class="catalog-map-flow" points="${params.flow.coordinates.map(project).join(" ")}" fill="none" stroke="${gold}" stroke-width="13" stroke-linejoin="round" stroke-linecap="round"/><text class="catalog-map-endpoint" x="760" y="220">${esc(params.flow.origin)}</text><text class="catalog-map-endpoint" x="300" y="825">${esc(params.flow.destination)}</text>` : "";
    return `<svg viewBox="0 0 1920 1080"><text class="title" x="220" y="120">${label}</text>${states}${flow}<text class="source" x="220" y="935">HIGHLIGHTED | ${esc(params.highlightedStates.join("  "))}</text><text class="source" x="220" y="995">SOURCE | ${esc(params.geometry.credit)} | US state boundaries</text></svg>`;
  }
  if (FAMILY["still-camera"].has(id)) return `<svg viewBox="0 0 1920 1080" aria-hidden="true"></svg>`;
  if (FAMILY.structure.has(id)) {
    const place = esc(params.place || ""), date = esc(params.date || "");
    if (id === "pan-stations") return `<svg viewBox="0 0 1920 1080"><text class="title" x="220" y="150">${label}</text><path d="M${params.stations.map(row => `${Math.round(row.x * 1500 + 210)},${Math.round(row.y * 700 + 500)}`).join(" L")}" fill="none" stroke="${muted}" stroke-width="5"/>${params.stations.map(row => `<circle cx="${Math.round(row.x * 1500 + 210)}" cy="${Math.round(row.y * 700 + 500)}" r="18" fill="${gold}"/><text x="${Math.round(row.x * 1500 + 210)}" y="${Math.round(row.y * 700 + 440)}" text-anchor="middle">${esc(row.label)}</text>`).join("")}<text class="source" x="220" y="960">SOURCE · ${esc(params.source?.sourceId || "")}</text></svg>`;
    if (id === "scroll-camera-story") return `<svg viewBox="0 0 1920 1080"><defs><clipPath id="story-window"><rect x="220" y="180" width="1480" height="${STORY_WINDOW_H}"/></clipPath></defs><rect x="220" y="180" width="1480" height="${STORY_WINDOW_H}" fill="${ink}"/><g clip-path="url(#story-window)"><g class="catalog-story-track">${params.chapters.map((row, index) => `<image class="catalog-story-panel" href="${esc(row.file)}" x="220" y="${180 + index * STORY_PITCH}" width="1480" height="${STORY_WINDOW_H}" preserveAspectRatio="xMidYMid slice"/>`).join("")}</g></g><rect x="220" y="${180 + STORY_WINDOW_H}" width="1480" height="${STORY_BAND_H}" fill="${ink}" opacity=".96"/>${params.chapters.map((row, index) => `<g class="catalog-story-caption catalog-story-caption-${index}" opacity="${index ? 0 : 1}"><text class="catalog-story-title" x="270" y="${180 + STORY_WINDOW_H + 62}">${esc(row.title)}</text><text class="catalog-story-source" x="270" y="${180 + STORY_WINDOW_H + 122}">SOURCE: ${esc(row.sourceId)}</text></g>`).join("")}<text class="title" x="220" y="150">${label}</text></svg>`;
    const band = id === "swiss-grid" ? `<path d="M 220 220 H 1700 M 220 300 H 1700 M 220 820 H 1700" stroke="${muted}" stroke-width="2"/><path d="M220 300 H760" stroke="${gold}" stroke-width="6"/>` : id === "vignelli" || id === "lt-side-rule" ? `<rect x="220" y="200" width="12" height="660" fill="${gold}"/>` : id === "lt-accent-underline" ? `<path d="M250 570 H920" stroke="${gold}" stroke-width="8"/>` : "";
    return `<svg viewBox="0 0 1920 1080">${band}<text class="title" x="250" y="500">${label}</text><text class="source" x="250" y="620">${place}${date ? ` · ${date}` : ""}</text></svg>`;
  }
  if (FAMILY["archival-texture"].has(id)) return `<svg viewBox="0 0 1920 1080"><defs><radialGradient id="edge"><stop offset="58%" stop-color="transparent"/><stop offset="100%" stop-color="${ink}" stop-opacity=".34"/></radialGradient><filter id="grain"><feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="2" stitchTiles="stitch"/></filter></defs><rect width="1920" height="1080" fill="url(#edge)"/>${id === "grain-overlay" || id === "warm-grain" ? `<rect class="catalog-grain-noise" width="1920" height="1080" filter="url(#grain)" opacity="${id === "warm-grain" ? ".055" : ".012"}"/>` : ""}<path d="M0 860 Q480 770 960 840 T1920 780" fill="none" stroke="${id === "warm-grain" ? gold : paper}" opacity="${id === "warm-grain" ? ".08" : ".025"}" stroke-width="180"/></svg>`;
  if (id === "match-cut") return `<svg viewBox="0 0 1920 1080" data-subject-bbox="240 135 1440 810" preserveAspectRatio="xMidYMid meet"><defs><clipPath id="catalog-match-cut-cover"><rect x="240" y="135" width="1440" height="810"/></clipPath></defs><g class="catalog-match-cut-cover catalog-match-cut-outgoing" clip-path="url(#catalog-match-cut-cover)"><path class="catalog-match-cut-subject" d="M240 135 H510 L1680 945 H1410 Z" fill="${gold}" opacity=".92"/></g><g class="catalog-match-cut-cover catalog-match-cut-incoming" clip-path="url(#catalog-match-cut-cover)" opacity="0"><path class="catalog-match-cut-subject" d="M240 135 H510 L1680 945 H1410 Z" fill="${gold}" opacity=".92"/></g><path class="catalog-match-cut-safe-edge" d="M240 135 H1680 V945 H240 Z" fill="none" stroke="${muted}" stroke-opacity=".45" stroke-width="4"/></svg>`;
  if (id === "fade-through") return `<svg viewBox="0 0 1920 1080"><rect width="1920" height="1080" fill="${ink}"/><path d="M0 840 Q480 730 960 820 T1920 760" fill="none" stroke="${muted}" stroke-width="180" opacity=".22"/><path d="M0 420 H1920" stroke="${gold}" stroke-width="3" opacity=".55"/><text class="catalog-fade-incoming-label" x="240" y="560">${esc(params.label || params.title || params.seam.resetReason)}</text></svg>`;
  if (id === "text-match-cut") return `<svg viewBox="0 0 1920 1080"><text class="catalog-text-match" x="960" y="540" text-anchor="middle" dominant-baseline="central">${esc(params.seam.exactText)}</text></svg>`;
  if (TRANSITIONS.has(id)) return `<svg viewBox="0 0 1920 1080"><path class="seam-shape" d="M-240 0 H180 L2160 1080 H1740 Z" fill="${id === "light-sweep-pass" ? paper : gold}" opacity="${id === "light-sweep-pass" ? ".72" : ".9"}"/></svg>`;
  return `<svg viewBox="0 0 1920 1080"><rect x="210" y="170" width="1500" height="740" fill="${paper}" opacity=".05" stroke="${muted}" stroke-width="3"/><text class="title" x="250" y="470">${label}</text><text class="source" x="250" y="570">${esc(params.unit || "")}</text></svg>`;
}

function cameraScales(id, params = {}) {
  const fov = (params.cameraFovDegrees ?? 32) * Math.PI / 180;
  const margin = params.frameMarginFraction ?? 0.1;
  const amplitude = clamp(Math.tan(16 * Math.PI / 180) / Math.tan(fov / 2) * (0.8 / (1 - margin * 2)), 0.5, 1.5);
  const near = 1.02;
  const far = near + (id === "camera-dolly-zoom" ? 0.32 : 0.08) * amplitude;
  const pullBack = id === "pull-back-reveal" || id === "parallax-unzoom";
  const cover = minCoverScale(contentBoundsOf(params));
  let from = Math.max(cover, pullBack ? far : near);
  let to = Math.max(cover, pullBack ? near : far);
  if (id === "camera-dolly-zoom") {
    const margin = params.frameMarginFraction ?? 0.1;
    const maxScale = (1 - margin * 2) / Math.max(params.target.w, params.target.h);
    from = Math.max(cover, Math.min(from, maxScale));
    to = Math.max(cover, Math.min(to, maxScale));
    const foreground = Math.min(1.02, maxScale);
    return { from, to, foregroundFrom: foreground, foregroundTo: foreground, maxScale, amplitude };
  }
  return { from, to, amplitude };
}

function dollyZoomOffset(target, scale, width, height) {
  const centerX = target.x + target.w / 2;
  const centerY = target.y + target.h / 2;
  return {
    x: (0.5 - centerX) * width * scale,
    y: (0.5 - centerY) * height * scale,
  };
}

function renderFor(id, input = {}) {
  const params = input.params || {};
  const look = input.look || {};
  const palette = look.palette || {};
  const colors = { ink: palette.ink || "#071A2B", paper: palette.paper || "#E7F2F5", muted: palette.muted || "#6B8794", signal: palette.signal || "#F2A900" };
  const duration = Number(params.durationSec || input.beat?.durationSec || 4);
  const transitionDuration = TRANSITIONS.has(id) ? Number(params.seam?.transitionWindowSec) : duration;
  const beforeAfterDuration = id === "before-after-wipe" ? Number(params.transitionDurationSec) : duration;
  const imageTreatment = FAMILY.annotation.has(id) || CAMERA_TREATMENTS.has(id) || FAMILY.document.has(id) || ARCHIVAL_TREATMENTS.has(id) || id === "lt-side-rule" || id === "lt-accent-underline";
  const camera = CAMERA_TREATMENTS.has(id) ? cameraScales(id, params) : null;
  const focusBlurPx = id === "rack-focus" ? 8 + 3 * camera.amplitude : 0;
  // The source default is 11 px at the default camera settings; map that to the
  // CLI's recommended 0.45 blur strength, retaining the original amplitude relation.
  const focusBlurControl = Number(clamp(focusBlurPx * .45 / 11, 0, 1).toFixed(4));
  const photoGrade=id==="rack-focus"?"catalog:rack-focus:blur":null;
  const photo = imageTreatment ? sourceMedia(input, params, photoGrade) : "";
  const foreground = text(params.foregroundFile) ? `<img class="catalog-foreground" ${id==="rack-focus"?gradeAttr(input,"catalog:rack-focus:blur"):""} ${id==="rack-focus"?`style="--hf-color-grading-blur:${focusBlurControl}" `:""}src="${esc(params.foregroundFile)}" alt=""/>` : "";
  const svg = renderSvg(id, params, colors);
  const label = visibleLabel(params);
  const focusLayers = id === "rack-focus" ? `<div class="catalog-focus-label catalog-focus-label-0">${esc(params.focusPlanes[0].label)}</div><div class="catalog-focus-label catalog-focus-label-1">${esc(params.focusPlanes[1].label)}</div>` : "";
  const textSource = [params.source?.sourceId, params.source?.citation].filter(text).join(" · ");
  const stateLayers = Array.isArray(params.states) ? `<div class="catalog-state-compare">${params.states.map((state, index) => `<div class="catalog-state catalog-state-${index}"><img ${id==="grade-split-reveal"?gradeAttr(input,index===0?"catalog:grade-split-before":"catalog:grade-split-after"):""} src="${esc(state.file)}" alt=""/></div>`).join("")}<div class="catalog-wipe-line"></div>${params.states.map((state, index) => `<span class="catalog-state-label catalog-state-label-${index}">${esc(state.label)}${state.date ? ` · ${esc(state.date)}` : ""}</span>`).join("")}${id === "before-after-wipe" && textSource ? `<span class="catalog-state-source">SOURCE · ${esc(textSource)}</span>` : ""}</div>` : "";
  const counter = ["count-up", "number-wheel"].includes(id) ? `<div class="catalog-counter"><span class="catalog-value">${esc(formatCounterValue(0, params))}</span><span class="catalog-unit">${esc(params.unit || "")}</span><span class="catalog-counter-label">${label}</span></div>` : "";
  const disclosureLabel = params.reconstruction === true && label === params.reconstructionLabel;
  const labelOverlay = !disclosureLabel && (CAMERA_TREATMENTS.has(id) || (ARCHIVAL_TREATMENTS.has(id) && id !== "grade-split-reveal"));
  const seamLayers = id === "cut-the-curve" ? ["outgoing", "incoming"].map(role => { const subject = params.seam[`${role}Subject`]; return `<div class="catalog-curve-subject catalog-curve-${role}" data-subject-source="${esc(subject.sourceId)}"><img ${gradeAttr(input,"catalog:curve-brightness")} src="${esc(subject.file)}" alt=""/><div class="catalog-curve-copy"><small>${role.toUpperCase()} · ${esc(subject.sourceId)}</small><strong>${esc(subject.label)}</strong></div></div>`; }).join("") : "";
  const edgeLayers = EDGE_SEAMS.has(id) && seamSubjects(id, params.seam) ? ["outgoing", "incoming"].map(role => { const subject = params.seam[`${role}Subject`]; return `<div class="catalog-seam-subject catalog-seam-${role}" data-subject-source="${esc(subject.sourceId)}"><img ${gradeAttr(input,"catalog:seam-brightness")} src="${esc(subject.file)}" alt=""/><div class="catalog-curve-copy"><small>${role.toUpperCase()} · ${esc(subject.sourceId)}</small><strong>${esc(subject.label)}</strong></div></div>`; }).join("") : "";
  const matchCutShots = id === "match-cut" && seamSubjects(id, params.seam);
  const matchCutLayers = matchCutShots ? ["outgoing", "incoming"].map(role => { const subject = params.seam[`${role}Subject`]; return `<div class="catalog-seam-subject catalog-match-cut-cover catalog-match-cut-${role}" data-subject-source="${esc(subject.sourceId)}"><img ${gradeAttr(input,"catalog:seam-brightness")} src="${esc(subject.file)}" alt=""/><div class="catalog-curve-copy"><small>${role.toUpperCase()} · ${esc(subject.sourceId)}</small><strong>${esc(subject.label)}</strong></div></div>`; }).join("") : "";
  const matchLayers = id === "text-match-cut" ? ["outgoing", "incoming"].map(role => { const subject = params.seam[`${role}Subject`]; return `<div class="catalog-match-shot catalog-match-shot-${role}" data-subject-source="${esc(subject.sourceId)}"><img ${gradeAttr(input,"catalog:match-shot-brightness")} src="${esc(subject.file)}" alt=""/><span>${role.toUpperCase()} · ${esc(subject.label)}</span></div>`; }).join("") : "";
  const html = `<div class="catalog-adopted catalog-${esc(familyFor(id))}" data-treatment="${id}" data-family="${familyFor(id)}" data-source-id="${esc(params.source?.sourceId || "")}" data-provenance="${esc(textSource)}">${photo}${foreground}${matchLayers}${edgeLayers}${matchCutLayers}${id === "before-after-wipe" || matchCutShots ? "" : `<div class="catalog-art">${svg}</div>`}${seamLayers}${stateLayers}${focusLayers}${counter}${label && labelOverlay ? `<div class="catalog-label">${esc(label)}</div>` : ""}${params.reconstruction === true ? `<div class="catalog-reconstruction">${esc(params.reconstructionLabel)}</div>` : ""}</div>`;
  const motion = CAMERA_TREATMENTS.has(id) ? id === "pull-back-reveal" || id === "parallax-unzoom" ? "scale:1.02,x:0,y:0" : "scale:1.12,x:0,y:0" : TRANSITIONS.has(id) ? "x:0" : "opacity:1";
  const from = CAMERA_TREATMENTS.has(id) ? id === "pull-back-reveal" || id === "parallax-unzoom" ? "scale:1.12,x:0,y:0" : "scale:1.02,x:0,y:0" : TRANSITIONS.has(id) ? "x:-1200" : "opacity:0";
  const cameraWidth = Number(input.canvas?.width || look.canvas?.width) || 1920;
  const cameraHeight = Number(input.canvas?.height || look.canvas?.height) || 1080;
  const covered = (scale, offset) => coverWindow({scale, ...offset, bounds: contentBoundsOf(params), width: cameraWidth, height: cameraHeight});
  const dollyFrom = id === "camera-dolly-zoom" ? covered(camera.from, dollyZoomOffset(params.target, camera.from, cameraWidth, cameraHeight)) : null;
  const dollyTo = id === "camera-dolly-zoom" ? covered(camera.to, dollyZoomOffset(params.target, camera.to, cameraWidth, cameraHeight)) : null;
  const dollyForegroundFrom = id === "camera-dolly-zoom" ? dollyZoomOffset(params.target, camera.foregroundFrom, cameraWidth, cameraHeight) : null;
  const dollyForegroundTo = id === "camera-dolly-zoom" ? dollyZoomOffset(params.target, camera.foregroundTo, cameraWidth, cameraHeight) : null;
  const cameraTimeline = CAMERA_TREATMENTS.has(id) ? id === "rack-focus"
    ? `tl.to('#catalog-${id} .catalog-photo',{'--hf-color-grading-blur':${focusBlurControl},duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);tl.to('#catalog-${id} .catalog-foreground',{'--hf-color-grading-blur':0,duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);tl.fromTo('#catalog-${id} .catalog-focus-label-0',{opacity:1},{opacity:.25,duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);tl.fromTo('#catalog-${id} .catalog-focus-label-1',{opacity:.25},{opacity:1,duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);`
    : id === "parallax-zoom" || id === "parallax-unzoom" || id === "camera-rig-depth-stack" || id === "camera-dolly-zoom"
      ? id === "camera-dolly-zoom"
        ? `tl.fromTo('#catalog-${id} .catalog-photo',{scale:${dollyFrom.scale.toFixed(4)},x:${dollyFrom.x.toFixed(2)},y:${dollyFrom.y.toFixed(2)}},{scale:${dollyTo.scale.toFixed(4)},x:${dollyTo.x.toFixed(2)},y:${dollyTo.y.toFixed(2)},duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);tl.fromTo('#catalog-${id} .catalog-foreground',{scale:${camera.foregroundFrom.toFixed(4)},x:${dollyForegroundFrom.x.toFixed(2)},y:${dollyForegroundFrom.y.toFixed(2)}},{scale:${camera.foregroundTo.toFixed(4)},x:${dollyForegroundTo.x.toFixed(2)},y:${dollyForegroundTo.y.toFixed(2)},duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);`
        : `tl.fromTo('#catalog-${id} .catalog-photo',{scale:${camera.from.toFixed(4)}},{scale:${camera.to.toFixed(4)},duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);tl.fromTo('#catalog-${id} .catalog-foreground',{scale:${(id === "parallax-unzoom" ? camera.from + .08 : camera.from).toFixed(4)}},{scale:${id === "parallax-unzoom" ? camera.to.toFixed(4) : (camera.to + .08).toFixed(4)},duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);`
      : `tl.fromTo('#catalog-${id} .catalog-photo',{scale:${camera.from.toFixed(4)}},{scale:${camera.to.toFixed(4)},duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);`
    : "";
  const curveCut = id === "cut-the-curve" ? duration * params.seam.cutAtMotionFraction : 0;
  const curveAxis = params.seam?.matchAxis === "y" ? "y" : "x";
  const curveSign = params.seam?.direction === "reverse" ? -1 : 1;
  const curveSpeed = 72;
  const flowLength = id === "us-map-flow" ? Math.ceil(params.flow.coordinates.slice(1).reduce((total, point, index) => total + Math.hypot((point[0] - params.flow.coordinates[index][0]) * 1480, (point[1] - params.flow.coordinates[index][1]) * 690), 0)) : 0;
  const timeline = id === "cut-the-curve" ? `tl.set('#catalog-${id} .catalog-curve-incoming',{opacity:0},t0);tl.fromTo('#catalog-${id} .catalog-curve-outgoing',{${curveAxis}:${(-curveSign * curveSpeed * curveCut).toFixed(2)}},{${curveAxis}:0,duration:${curveCut.toFixed(3)},ease:'none'},t0);tl.set('#catalog-${id} .catalog-curve-outgoing',{opacity:0},t0+${curveCut.toFixed(3)});tl.set('#catalog-${id} .catalog-curve-incoming',{opacity:1},t0+${curveCut.toFixed(3)});tl.fromTo('#catalog-${id} .catalog-curve-incoming',{${curveAxis}:0},{${curveAxis}:${(curveSign * curveSpeed * (duration - curveCut) * params.seam.speedRatio).toFixed(2)},duration:${(duration - curveCut).toFixed(3)},ease:'none'},t0+${curveCut.toFixed(3)});`
    : id === "match-cut" ? `tl.fromTo('#catalog-${id} .catalog-match-cut-outgoing',{scale:1},{scale:1.08,duration:${(transitionDuration / 2).toFixed(3)},ease:'power1.in'},t0+${matchCutAt(duration, transitionDuration).toFixed(3)});tl.set('#catalog-${id} .catalog-match-cut-outgoing',{opacity:0},t0+${(matchCutAt(duration, transitionDuration) + transitionDuration / 2).toFixed(3)});tl.set('#catalog-${id} .catalog-match-cut-incoming',{opacity:1,scale:1.08},t0+${(matchCutAt(duration, transitionDuration) + transitionDuration / 2).toFixed(3)});tl.to('#catalog-${id} .catalog-match-cut-incoming',{scale:1,duration:${(transitionDuration / 2).toFixed(3)},ease:'power1.out'},t0+${(matchCutAt(duration, transitionDuration) + transitionDuration / 2).toFixed(3)});`
    : id === "fade-through" && !seamSubjects(id, params.seam)
    ? `tl.fromTo('#catalog-${id}',{opacity:0},{opacity:.96,duration:${(transitionDuration / 2).toFixed(3)},ease:'power1.in'},t0);tl.to('#catalog-${id}',{opacity:0,duration:${(transitionDuration / 2).toFixed(3)},ease:'power1.out'},t0+${(transitionDuration / 2).toFixed(3)});`
    : id === "marker-highlight" ? (() => { const m = markerHighlightGeometry(params.target, params.quote || params.label); return `tl.fromTo('#catalog-${id} .catalog-marker-highlight-fill',{attr:{width:0}},{attr:{width:${m.boxWidth}},duration:${(duration * .8).toFixed(3)},ease:'none'},t0);`; })()
    : id === "text-match-cut" ? textMatchTimeline(id, duration, transitionDuration, params.seam.cutAtMotionFraction)
    : id === "scroll-camera-story" ? storyTimeline(id, params.chapters.length, duration)
    // The basin states fill in one after another while the map pushes in slowly; the finished state holds for the last 40% of the beat.
    : id === "us-map" ? `tl.fromTo('#catalog-${id} .catalog-map-state[data-highlighted="true"]',{fillOpacity:.13},{fillOpacity:.58,duration:.45,stagger:${(duration * .6 / Math.max(1, (params.highlightedStates || []).length)).toFixed(3)},ease:'power2.out'},t0);tl.fromTo('#catalog-${id} svg',{scale:1},{scale:1.04,transformOrigin:'50% 50%',duration:${duration.toFixed(3)},ease:'none'},t0);`
    : id === "us-map-flow" ? `tl.fromTo('#catalog-${id} .catalog-map-flow',{strokeDasharray:${flowLength},strokeDashoffset:${flowLength}},{strokeDashoffset:0,duration:${duration.toFixed(3)},ease:'none'},t0);`
    : id === "grain-overlay" ? `tl.fromTo('#catalog-${id} .catalog-grain-noise',{opacity:.012},{opacity:.025,duration:${duration.toFixed(3)},ease:'none'},t0);`
    : id === "pan-stations" ? `tl.fromTo('#catalog-${id} .catalog-art svg',{x:120},{x:-120,duration:${duration.toFixed(3)},ease:'power1.inOut'},t0);`
    // A before/after wipe holds the before state, wipes at mid-beat, then holds the after state (a 0.5 s wipe at t0 finished before any viewer saw the before state).
    : id === "before-after-wipe" || id === "grade-split-reveal" ? (() => { const wipeSec = id === "before-after-wipe" ? beforeAfterDuration : duration; const at = id === "before-after-wipe" ? `t0+${Math.max(0, ((Number(input.beat?.durationSec) || duration) - wipeSec) / 2).toFixed(3)}` : "t0"; return `tl.fromTo('#catalog-${id} .catalog-state-1',{clipPath:'inset(0 100% 0 0)'},{clipPath:'inset(0 0% 0 0)',duration:${wipeSec.toFixed(3)},ease:'power1.inOut'},${at});tl.fromTo('#catalog-${id} .catalog-wipe-line',{x:0},{x:${cameraWidth},duration:${wipeSec.toFixed(3)},ease:'power1.inOut'},${at});tl.fromTo('#catalog-${id} .catalog-state-label-1',{autoAlpha:0},{autoAlpha:1,duration:${(wipeSec * .3).toFixed(3)},ease:'none'},${at}+${(wipeSec * .7).toFixed(3)});`; })()
    : id === "count-up" || id === "number-wheel" ? counterTimeline(id, params, duration)
    : id === "bar-chart-race" ? (() => { // A race keeps moving: each frame's bars grow into their values, frame changes span 75% of the beat, then a short hold to read.
      const step = duration * .75 / Math.max(1, params.frames.length - 1);
      return `tl.fromTo('#catalog-${id} .catalog-race-frame-0 .catalog-chart-bar',{scaleX:0,transformOrigin:'left center'},{scaleX:1,duration:${Math.min(.9, step * .8).toFixed(3)},stagger:.08,ease:'power2.out'},t0);` + params.frames.slice(1).map((frame, index) => { const previous = index, current = index + 1, at = (step * current).toFixed(3); return `tl.to('#catalog-${id} .catalog-race-frame-${previous}',{autoAlpha:0,duration:.18},t0+${at});tl.to('#catalog-${id} .catalog-race-frame-${current}',{autoAlpha:1,duration:.18},t0+${at});tl.fromTo('#catalog-${id} .catalog-race-frame-${current} .catalog-chart-bar',{scaleX:.55,transformOrigin:'left center'},{scaleX:1,duration:${Math.min(.9, step * .8).toFixed(3)},stagger:.08,ease:'power2.out'},t0+${at});`; }).join(""); })()
    : ["animated-bar-chart", "bar-chart-race"].includes(id) ? `tl.fromTo('#catalog-${id} .catalog-chart-bar',{scaleX:0,transformOrigin:'left center'},{scaleX:1,duration:${Math.max(.1, duration - .7).toFixed(3)},stagger:.18,ease:${JSON.stringify(params.easing || "power1.out")}},t0);`
    : ["mk-line-graph", "nyt-graph", "decline-chart"].includes(id) ? `tl.fromTo('#catalog-${id} .catalog-line-path',{strokeDasharray:5000,strokeDashoffset:5000},{strokeDashoffset:0,duration:${duration.toFixed(3)},ease:${JSON.stringify(params.easing || "power1.inOut")}},t0);tl.fromTo('#catalog-${id} .catalog-line-point',{autoAlpha:0},{autoAlpha:1,duration:.3,stagger:${(duration * .85 / Math.max(1, valuesOf(params).length - 1)).toFixed(3)},ease:'power1.out'},t0);`
    : EDGE_SEAMS.has(id) ? edgeSeamTimeline(id, duration, transitionDuration)
    : CAMERA_TREATMENTS.has(id) ? cameraTimeline
    : FAMILY.annotation.has(id) ? ""
    : `tl.fromTo('#catalog-${id}',{${from}},{${motion},duration:${transitionDuration.toFixed(3)},ease:'power1.inOut'},t0);`;
  const css = `@font-face{font-family:'Inter WD';src:url(fonts/Inter-Variable-400-600-v20-latin.woff2) format('woff2');font-weight:400 600;font-display:swap}@font-face{font-family:'Barlow Condensed WD';src:url(fonts/BarlowCondensed-SemiBold-v13-latin.woff2) format('woff2');font-weight:600;font-display:swap}@font-face{font-family:'IBM Plex Sans WD';src:url(fonts/IBMPlexSans-Variable-400-600-v23-latin.woff2) format('woff2');font-weight:400 600;font-display:swap}@font-face{font-family:'IBM Plex Mono WD';src:url(fonts/IBMPlexMono-Regular-v20-latin.woff2) format('woff2');font-weight:400;font-display:swap}.catalog-adopted{position:absolute;inset:0;overflow:hidden;background:${colors.ink};color:${colors.paper};font-family:'Inter WD','IBM Plex Sans WD',sans-serif}.catalog-photo,.catalog-art{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.catalog-foreground{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transform:scale(1.025)}.catalog-art svg{width:100%;height:100%}.catalog-art text{font-family:'Inter WD','IBM Plex Sans WD',sans-serif;fill:${colors.paper};font-size:42px;font-weight:600}.catalog-art text.title{font-family:'Barlow Condensed WD',sans-serif;font-size:80px;letter-spacing:.015em}.catalog-art text.source,.catalog-art text.row-label,.catalog-art text.row-value{font-family:'IBM Plex Mono WD',monospace;font-size:42px}.catalog-art text.comparison-value{font-family:'IBM Plex Mono WD',monospace;font-size:92px;fill:${colors.paper}}.catalog-art .row-label{fill:${colors.paper}}.catalog-label{position:absolute;left:8%;right:8%;bottom:10%;font-size:42px;line-height:1.15;font-weight:600;color:${colors.paper};text-shadow:0 2px 12px ${colors.ink}}.catalog-reconstruction{position:absolute;right:8%;top:8%;padding:12px 18px;border:2px solid ${colors.signal};font:26px 'IBM Plex Mono WD',monospace;background:${colors.ink};color:${colors.paper}}.catalog-counter{position:absolute;inset:18% 8%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;text-align:center}.catalog-value{font:600 180px 'Barlow Condensed WD',sans-serif;color:${colors.signal}}.catalog-unit,.catalog-counter-label{font:600 48px 'Inter WD',sans-serif;color:${colors.paper}}.catalog-state-compare{position:absolute;inset:0;overflow:hidden}.catalog-state{position:absolute;inset:0}.catalog-state img{width:100%;height:100%;object-fit:cover}.catalog-state-1{clip-path:inset(0 50% 0 0)}.catalog-state-label{position:absolute;left:8%;bottom:10%;font:600 42px 'IBM Plex Mono WD',monospace;background:${colors.ink};padding:10px 16px;z-index:3}.catalog-state-label-1{left:auto;right:8%}.catalog-state-source{position:absolute;left:8%;top:7%;font:600 32px 'IBM Plex Mono WD',monospace;background:${colors.ink};padding:8px 14px;z-index:3}.catalog-wipe-line{position:absolute;left:0;top:0;bottom:0;width:5px;will-change:transform;background:${colors.signal}}.catalog-seam-transition{background:transparent}.catalog-seam-transition .catalog-art{pointer-events:none}`;
  const assets = [...FONT_ASSETS];
  const sourceFile = input?.media?.file || input?.media?.sourceFile || input?.media?.path || params.imageFile;
  if (text(sourceFile) && !/^(https?:|data:)/i.test(sourceFile)) assets.push({ role: "reviewed-source", file: sourceFile, ...(input?.media?.sha256 ? { sha256: input.media.sha256 } : {}) });
  if (text(params.depthMap?.file)) assets.push({ role: "depth-map", file: params.depthMap.file, sha256: params.depthMap.sha256 });
  if (text(params.foregroundFile)) assets.push({ role: "foreground-cutout", file: params.foregroundFile, sha256: params.foregroundSha256 });
  for (const [index, state] of (params.states || []).entries()) if (text(state?.file)) assets.push({
    role: `source-state-${index + 1}`, file: state.file, sha256: state.sha256,
    ...(text(state.rightsReceipt) ? { rightsReceipt: state.rightsReceipt } : {}),
    ...(text(state.pairId) ? { pairId: state.pairId } : {}),
  });
  for (const [index, chapter] of (params.chapters || []).entries()) if (text(chapter?.file)) assets.push({ role: `story-chapter-${index + 1}`, file: chapter.file, sha256: chapter.sha256 });
  if (seamSubjects(id, params.seam)) for (const role of ["outgoing", "incoming"]) assets.push({ role: `${role}-subject`, file: params.seam[`${role}Subject`].file, sha256: params.seam[`${role}Subject`].sha256 });
  const treatmentCss = `.catalog-reconstruction{font-size:42px;line-height:1.1;z-index:12;opacity:1}#catalog-number-wheel .catalog-value{font-family:'IBM Plex Mono WD',monospace;padding:.04em .14em;border:3px solid ${colors.muted};background:linear-gradient(180deg,${colors.ink} 0%,${colors.muted} 48%,${colors.ink} 52%,${colors.ink} 100%);letter-spacing:.1em}.catalog-focus-label{position:absolute;top:9%;max-width:40%;padding:10px 16px;background:${colors.ink};border:2px solid ${colors.muted};font:600 42px 'IBM Plex Mono WD',monospace;z-index:4}.catalog-focus-label-0{left:8%}.catalog-focus-label-1{top:auto;bottom:14%;right:8%;text-align:right}.catalog-story-track{will-change:transform}.catalog-marker-highlight-text{font-family:'IBM Plex Sans WD',sans-serif;font-size:52px;font-weight:600;fill:${colors.paper};paint-order:stroke;stroke:${colors.ink};stroke-width:3px;stroke-linejoin:round}.catalog-story-title{font-size:46px!important;font-weight:700!important}.catalog-story-source{font-family:'IBM Plex Mono WD',monospace!important;font-size:32px!important;fill:${colors.muted}!important}.catalog-match-cut-cover{transform-box:fill-box;transform-origin:center center;transform-style:preserve-3d;backface-visibility:hidden}div.catalog-match-cut-incoming{opacity:0}.catalog-story-source{fill:${colors.paper}!important;font-size:32px!important}.catalog-map-state-label{font:700 33px 'IBM Plex Mono WD',monospace!important;fill:${colors.ink}!important;paint-order:stroke;stroke:${colors.paper};stroke-width:2px}.catalog-map-endpoint{font:600 34px 'IBM Plex Sans WD',sans-serif!important;fill:${colors.paper}!important;paint-order:stroke;stroke:${colors.ink};stroke-width:7px}.catalog-map-flow{filter:drop-shadow(0 0 6px ${colors.ink})}.catalog-seam-subject{position:absolute;inset:0;overflow:hidden;background:${colors.ink};will-change:transform,clip-path}.catalog-seam-subject img{width:100%;height:100%;object-fit:cover}.catalog-curve-subject{position:absolute;inset:-12%;overflow:hidden;background:${colors.ink};will-change:transform}.catalog-curve-subject img{width:100%;height:100%;object-fit:cover}.catalog-curve-copy{position:absolute;left:18%;bottom:19%;max-width:65%;display:grid;gap:14px;padding:24px 30px;background:#071a2be8;color:${colors.paper};border-left:9px solid ${colors.signal}}.catalog-curve-copy small{font:600 32px 'IBM Plex Mono WD',monospace}.catalog-curve-copy strong{font:700 72px 'Barlow Condensed WD',sans-serif}.catalog-curve-incoming{opacity:0}.catalog-match-shot{position:absolute;inset:0;overflow:hidden;background:${colors.ink};will-change:transform,opacity}.catalog-match-shot img{width:100%;height:100%;object-fit:cover}.catalog-match-shot span{position:absolute;left:8%;bottom:9%;padding:10px 18px;background:#071a2be8;border-left:8px solid ${colors.signal};font:600 32px 'IBM Plex Mono WD',monospace;color:${colors.paper}}.catalog-match-shot-incoming{opacity:0}.catalog-art text.catalog-text-match{font:600 168px 'Barlow Condensed WD',sans-serif;letter-spacing:.05em;fill:${colors.paper};paint-order:stroke;stroke:${colors.ink};stroke-width:12px;stroke-linejoin:round}#catalog-grade-split-reveal .catalog-state-0 span{left:auto;right:8%}#catalog-grade-split-reveal .catalog-state-1 span{right:auto;left:8%}`;
  return { html: html.replace(`data-treatment="${id}"`, `id="catalog-${id}" data-treatment="${id}"`), css: `${css}\n${treatmentCss}`, timeline, assets, qa: { expectText: [label, ...(params.reconstruction === true ? [NO_RECONSTRUCTION] : [])].filter(Boolean), expectElements: ["svg", `data-family=${familyFor(id)}`] } };
}

export function createCatalogAdoptedRenderer(treatment) {
  if (!treatment || !CATALOG_TREATMENT_IDS.includes(treatment.id)) throw new Error(`unknown director-approved catalog item ${treatment?.id}`);
  const id = treatment.id;
  return { TREATMENT_ID: id, PARAMS_SCHEMA, validateParams: (params, input) => validate(params, input, id), render: input => renderFor(id, input) };
}

export function validateCatalogAdoptedParams(id, params, input = {}) { return validate(params, input, id); }
export function catalogTreatmentFamily(id) { return familyFor(id); }
export function catalogTreatmentIds() { return [...CATALOG_TREATMENT_IDS]; }
