// Deterministic treatment gate (W629, F22): the pinned HyperFrames `check` (lint, runtime, layout, motion sidecar, WCAG contrast,
// sweep_static) plus project probes, run on every treatment fixture composition BEFORE any model reviews it.
//
// WHY. The treatment semantic reviewer flipped on identical frames, and `hyperframes check` - the deterministic layout/motion/contrast
// gate the P11 chapter render already runs - was never run on treatment qualification fixtures. A measured defect (duplicate
// disclosure label, frozen timeline, 24 px text, 2.5 vs 2 decimals, a highlight off its text line) must never depend on a model
// noticing it. Any `check` error or probe failure is a deterministic FAIL with selector, bbox, sample time and snapshot path, and
// the semantic reviewer never overrides it (treatment_qa_review.mjs requires this gate's result for every treatment).
//
// Entry point for fixture wiring:  runTreatmentQaGate({fixtureDir, treatments, ...})  (see its doc comment).
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createNetworkIsolatedHyperFramesCli} from "./hyperframes_render_wrapper.mjs";
import {hyperframesBrowserLaunchArgs, oneShotCheckEnv, resolveHyperframesBinaries, withHyperframesSpawnOptions} from "./hyperframes_binaries.mjs";

export const TREATMENT_CHECK_GATE_VERSION = "treatment-check-gate-v1";
export const CHECK_SAMPLES = 9;
export const HOUSE_MIN_TEXT_PX = 32; // at 1080p
export const MARKER_MIN_OVERLAP = 0.8;
export const SETTLED_FRACTION = 0.5; // samples at or after this fraction of the window are "settled"
export const HELD_FRACTION = 0.7; // marker boxes are judged on the held end of the move
export const MIN_VISIBLE_OPACITY = 0.5; // same threshold HyperFrames uses for "appears"
export const FULLY_SHOWN_OPACITY = 0.9;
export const MIN_STATIC_SEC = 2;
export const MAX_STATIC_FRACTION = 0.5;
export const CANVAS = Object.freeze({width: 1920, height: 1080});
// Treatments whose descriptors MUST carry the matching probe input; a missing one is a gate failure, never a silent skip.
export const PRECISION_PROBE_TREATMENT_IDS = Object.freeze(["count-up", "number-wheel"]);
export const MARKER_PROBE_TREATMENT_IDS = Object.freeze(["marker-highlight"]);
// Registry family (catalog families) -> which motion assertions the sidecar states. A descriptor may override with `motionKind`.
export const FAMILY_MOTION_KIND = Object.freeze({
  "still-camera": "motion", "data-viz": "motion", map: "motion",
  annotation: "overlay", document: "overlay", "archival-texture": "overlay", structure: "overlay",
  "seam-transition": "transition",
});
export const MOTION_KINDS = Object.freeze(["motion", "overlay", "transition", "static"]);
const SIDECAR_NAME = "index.motion.json";
const CHECK_SECTIONS = ["lint", "runtime", "layout", "motion", "contrast"];

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
  return value;
};
const canonicalJson = value => JSON.stringify(canonical(value));
const round3 = value => Math.round(value * 1000) / 1000;

// ------------------------------------------------------------------------------------------------------------ descriptors

/** Normalise and validate one treatment descriptor. Returns {ok, errors, treatment}. */
export function normalizeTreatmentDescriptor(input, {fixtureDir}) {
  const errors = [];
  const t = {...input};
  if (!t.id || typeof t.id !== "string") errors.push("id is required");
  if (!t.rootSelector || typeof t.rootSelector !== "string") errors.push("rootSelector is required (an id selector for the treatment root)");
  t.startSec = t.startSec === undefined ? 0 : Number(t.startSec);
  t.durationSec = Number(t.durationSec);
  if (!Number.isFinite(t.startSec) || t.startSec < 0) errors.push("startSec must be a number >= 0");
  if (!Number.isFinite(t.durationSec) || t.durationSec <= 0) errors.push("durationSec must be a positive number");
  t.projectDir = path.resolve(t.projectDir || fixtureDir || "");
  if (!fixtureDir && !input.projectDir) errors.push("fixtureDir or projectDir is required");
  t.motionKind = t.motionKind || FAMILY_MOTION_KIND[t.family] || null;
  if (!MOTION_KINDS.includes(t.motionKind)) errors.push(`motion kind is unknown for family ${JSON.stringify(t.family)}; set motionKind to one of ${MOTION_KINDS.join(", ")}`);
  if (t.motionKind === "transition" && !(t.transition?.outgoing && t.transition?.incoming)) errors.push("a transition treatment needs transition.outgoing and transition.incoming selectors");
  const params = t.params && typeof t.params === "object" ? t.params : {};
  if (t.disclosure === undefined) {
    if (params.reconstruction === true) {
      if (typeof params.reconstructionLabel !== "string" || !params.reconstructionLabel.trim()) errors.push("params.reconstruction is true but params.reconstructionLabel is missing");
      t.disclosure = params.reconstructionLabel;
    } else t.disclosure = null;
  }
  if (PRECISION_PROBE_TREATMENT_IDS.includes(t.id) && !(t.numeric?.selector && (Number.isFinite(Number(t.numeric.target)) || Number.isInteger(t.numeric.fractionDigits)))) {
    errors.push(`${t.id} needs numeric {selector, target | fractionDigits} so its decimal precision is probed`);
  }
  if (MARKER_PROBE_TREATMENT_IDS.includes(t.id) && !(t.marker?.boxSelector && t.marker?.textSelector)) {
    errors.push(`${t.id} needs marker {boxSelector, textSelector} so the highlight overlap is probed`);
  }
  t.overlaySelectors = Array.isArray(t.overlaySelectors) ? t.overlaySelectors : [];
  t.decorativeSelectors = Array.isArray(t.decorativeSelectors) ? t.decorativeSelectors : [];
  return {ok: errors.length === 0, errors, treatment: t};
}

export const sampleTimesFor = (treatment, samples = CHECK_SAMPLES) =>
  Array.from({length: samples}, (_, index) => round3(treatment.startSec + (index + 0.5) / samples * treatment.durationSec));

export const defaultMaxStaticSec = durationSec => round3(Math.max(MIN_STATIC_SEC, durationSec * MAX_STATIC_FRACTION));

// -------------------------------------------------------------------------------------------------------------- sidecar

/**
 * Motion intent sidecar (`*.motion.json`) for one project. motion: keepsMoving over the treatment root; overlay: appearsBy +
 * staysInFrame; transition: appearsBy on the root (the outgoing/incoming subjects are probed, see evaluateTreatmentProbes: a seam's
 * outgoing subject is already on screen when its window opens, so HyperFrames "before" reads it as never appearing); static: appearsBy. keepsMoving is window-agnostic in HyperFrames, so
 * for a project that holds several treatments it is replaced by the windowed liveness probe (see evaluateTreatmentProbes).
 */
/** True when the treatment window is the whole composition (every timed element ends by the window end and the window starts at 0). */
export function windowCoversComposition(treatment, html) {
  const ends = [...String(html).matchAll(/data-start="([d.]+)"[^>]*?data-duration="([d.]+)"/g)].map(match => Number(match[1]) + Number(match[2])).filter(Number.isFinite);
  const compositionEnd = ends.length ? Math.max(...ends) : 0;
  return treatment.startSec <= 1e-3 && compositionEnd <= treatment.startSec + treatment.durationSec + 1e-3;
}

export function buildMotionSidecar(treatments, {shared = treatments.length > 1} = {}) {
  const assertions = [];
  for (const t of treatments) {
    const appearBy = round3(t.startSec + (t.appearsByOffsetSec ?? t.durationSec * 0.5));
    const targets = t.overlaySelectors.length ? t.overlaySelectors : [t.rootSelector];
    if (t.motionKind === "motion") {
      if (!shared) assertions.push({kind: "keepsMoving", withinSelector: t.rootSelector, maxStaticSec: t.maxStaticSec ?? defaultMaxStaticSec(t.durationSec)});
      assertions.push({kind: "appearsBy", selector: t.rootSelector, bySec: appearBy});
    } else if (t.motionKind === "overlay") {
      for (const selector of targets) { assertions.push({kind: "appearsBy", selector, bySec: appearBy}); assertions.push({kind: "staysInFrame", selector}); }
    } else if (t.motionKind === "transition") {
      assertions.push({kind: "appearsBy", selector: t.rootSelector, bySec: appearBy});
    } else {
      assertions.push({kind: "appearsBy", selector: t.rootSelector, bySec: appearBy});
    }
  }
  // De-duplicate identical assertions (several treatments may share a selector).
  const seen = new Set();
  return {version: 1, assertions: assertions.filter(entry => { const key = canonicalJson(entry); if (seen.has(key)) return false; seen.add(key); return true; })};
}

// --------------------------------------------------------------------------------------------------------------- check

export function readHyperframesVersion(cli) {
  let dir = path.dirname(path.resolve(cli));
  for (let i = 0; i < 6; i += 1) {
    const file = path.join(dir, "package.json");
    try {
      const pkg = JSON.parse(fs.readFileSync(file, "utf8"));
      if (pkg.name === "hyperframes") return String(pkg.version);
    } catch { /* keep walking */ }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function resolveCheckCli({root, hyperframesRoot, cliPath}) {
  if (cliPath) {
    const cli = path.resolve(cliPath);
    if (!fs.existsSync(cli)) throw new Error(`HyperFrames CLI is missing: ${cli}`);
    return {cli, isolation: "none"};
  }
  // Same isolated binary resolution as p11_render_chapters.mjs (current package.json pin with browser-level network isolation).
  const isolated = createNetworkIsolatedHyperFramesCli(hyperframesRoot || root);
  return {cli: isolated.cli, isolation: isolated.isolation};
}

const OFFLINE_ENV = {HTTP_PROXY: "http://127.0.0.1:9", HTTPS_PROXY: "http://127.0.0.1:9", ALL_PROXY: "http://127.0.0.1:9", NO_PROXY: "localhost,127.0.0.1,::1", npm_config_offline: "true", npm_config_ignore_scripts: "true"};

/**
 * Identity of everything that decides a gate result besides the case itself (2026-10-17 qualification reuse): this module, the
 * CLI isolation/binary helpers it runs through, and the resolved HyperFrames version. A case whose content and descriptor are
 * unchanged under the same tool identity gets the same result, so its stored PASS is reused instead of re-checked.
 */
export function treatmentGateToolSha({root = process.cwd(), hyperframesRoot = null, cliPath = null} = {}) {
  const {cli} = resolveCheckCli({root, hyperframesRoot, cliPath});
  const here = path.dirname(fileURLToPath(import.meta.url));
  const sources = ["treatment_check_gate.mjs", "hyperframes_render_wrapper.mjs", "hyperframes_binaries.mjs"].map(name => [name, digest(fs.readFileSync(path.join(here, name)))]);
  return digest(canonicalJson({gateVersion: TREATMENT_CHECK_GATE_VERSION, hyperframesVersion: readHyperframesVersion(cli), sources, samples: CHECK_SAMPLES, minTextPx: HOUSE_MIN_TEXT_PX}));
}

/** Default executor: spawnSync of the pinned CLI, shell:false. Tests inject a fake with the same shape. */
export function spawnHyperframesCheck({cli, args, cwd, timeoutMs = 20 * 60 * 1000}) {
  const result = spawnSync(process.execPath, [cli, ...args], withHyperframesSpawnOptions({
    cwd, shell: false, windowsHide: true, encoding: "utf8", timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024,
    env: oneShotCheckEnv({...process.env, ...OFFLINE_ENV}),
  }));
  return {status: result.status, stdout: result.stdout || "", stderr: result.stderr || "", error: result.error ? String(result.error.message || result.error) : null};
}

/** Parse the `check --json` envelope. Fail closed on anything that is not the full {ok, lint, runtime, layout, motion, contrast}. */
export function parseCheckEnvelope(stdout) {
  const text = String(stdout || "");
  const start = text.indexOf("{"), end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return {ok: false, reason: "check produced no JSON envelope"};
  let envelope;
  try { envelope = JSON.parse(text.slice(start, end + 1)); }
  catch (error) { return {ok: false, reason: `check envelope is not valid JSON: ${error.message}`}; }
  if (envelope && typeof envelope.error === "string" && envelope.ok === false && !envelope.lint) return {ok: false, reason: `check failed to run: ${envelope.error}`};
  const missing = CHECK_SECTIONS.filter(name => !envelope?.[name] || !Array.isArray(envelope[name].findings));
  if (typeof envelope?.ok !== "boolean" || missing.length) return {ok: false, reason: `check envelope is incomplete (missing ${missing.join(", ") || "ok"})`};
  return {ok: true, envelope};
}

function nearestSnapshot(files, time, projectDir) {
  const frames = (files || []).map(file => ({file, at: Number((/at-(\d+(?:\.\d+)?)s/.exec(path.basename(String(file))) || [])[1])})).filter(row => Number.isFinite(row.at));
  if (!frames.length) return null;
  const best = frames.reduce((acc, row) => Math.abs(row.at - time) < Math.abs(acc.at - time) ? row : acc);
  return path.resolve(projectDir, best.file);
}

function normalizeCheckFindings(envelope, projectDir) {
  const out = [];
  const crops = envelope.snapshots?.findingFiles || [];
  const files = envelope.snapshots?.files || [];
  for (const section of CHECK_SECTIONS) {
    for (const finding of envelope[section].findings) {
      if (finding.severity !== "error") continue;
      const timeSec = Number.isFinite(Number(finding.time)) ? Number(finding.time) : null;
      const crop = crops.find(file => path.basename(String(file)).includes(`-${String(finding.code).replace(/[^a-zA-Z0-9_-]/g, "_")}.`));
      out.push({
        source: "hyperframes-check", section, code: String(finding.code), severity: "error", message: String(finding.message || ""),
        selector: finding.selector ?? null, bbox: finding.bbox ?? null, timeSec,
        sourceFile: finding.sourceFile ?? null,
        snapshot: crop ? path.resolve(projectDir, crop) : (timeSec === null ? null : nearestSnapshot(files, timeSec, projectDir)),
      });
    }
  }
  if (envelope.ok === false && !out.length) {
    out.push({source: "hyperframes-check", section: "check", code: "check_not_ok", severity: "error", message: "check reported ok=false without an error finding", selector: null, bbox: null, timeSec: null, sourceFile: null, snapshot: null});
  }
  return out;
}

function summarizeEnvelope(envelope) {
  return {
    ok: envelope.ok,
    errors: Object.fromEntries(CHECK_SECTIONS.map(name => [name, envelope[name].errorCount ?? envelope[name].findings.filter(f => f.severity === "error").length])),
    warnings: Object.fromEntries(CHECK_SECTIONS.map(name => [name, envelope[name].warningCount ?? envelope[name].findings.filter(f => f.severity === "warning").length])),
    layoutSamples: envelope.layout.samples?.length ?? null,
    transitionSamples: envelope.layout.transitionSamples?.length ?? null,
    layoutTruncated: Boolean(envelope.layout.truncated),
    motion: {enabled: envelope.motion.enabled === true, samples: envelope.motion.samples ?? null, specPath: envelope.motion.specPath ?? null},
    contrast: {enabled: envelope.contrast.enabled === true, checked: envelope.contrast.checked ?? null, passed: envelope.contrast.passed ?? null},
    snapshotFiles: envelope.snapshots?.files?.length ?? 0,
    findingCropFiles: envelope.snapshots?.findingFiles?.length ?? 0,
  };
}

// ---------------------------------------------------------------------------------------------------------------- probes

/**
 * Runs inside the fixture page (puppeteer `page.evaluate`): seek to the sample, then read the facts the probes need. It must stay
 * self-contained (it is serialised). It reads facts only; every rule is evaluated in Node by evaluateTreatmentProbes.
 */
export async function collectProbeFacts(args) {
  const {timeSec, rootSelector, numericSelector, markerBox, markerText, transitionOutgoing, transitionIncoming, decorativeSelectors, canvas} = args;
  const rootEl = document.querySelector("[data-composition-id]");
  const compositionId = rootEl?.getAttribute("data-composition-id");
  const timelines = window.__timelines || {};
  const timeline = (compositionId && timelines[compositionId]) || Object.values(timelines)[0];
  if (timeline && typeof timeline.seek === "function") timeline.seek(timeSec, false);
  const pending = [];
  window.dispatchEvent(new CustomEvent("hf-seek", {detail: {time: timeSec, waitUntil(value) { pending.push(Promise.resolve(value)); }}}));
  await Promise.race([Promise.allSettled(pending), new Promise(resolve => setTimeout(resolve, 5000))]);
  const root = document.querySelector(rootSelector);
  const facts = {timeSec, rootFound: Boolean(root), texts: [], signature: "", numeric: null, marker: null};
  if (!root) return facts;
  const style = node => getComputedStyle(node);
  const opacityOf = node => {
    let opacity = 1;
    for (let el = node; el && el.nodeType === 1; el = el.parentElement) {
      const s = style(el);
      if (s.display === "none" || s.visibility === "hidden") return 0;
      opacity *= Number(s.opacity);
    }
    return opacity;
  };
  const rect = node => { const b = node.getBoundingClientRect(); return {x: b.left, y: b.top, width: b.width, height: b.height}; };
  const scaleOf = node => {
    if (typeof node.getScreenCTM === "function" && node.ownerSVGElement) {
      const ctm = node.getScreenCTM();
      return ctm ? Math.sqrt(Math.abs(ctm.a * ctm.d - ctm.b * ctm.c)) : 1;
    }
    let matrix = new DOMMatrix();
    for (let el = node; el && el.nodeType === 1; el = el.parentElement) {
      const t = style(el).transform;
      if (t && t !== "none") matrix = new DOMMatrix(t).multiply(matrix);
    }
    return Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) || 1;
  };
  const pathOf = node => {
    const parts = [];
    for (let el = node; el && el !== root.parentElement && parts.length < 8; el = el.parentElement) {
      const tag = el.tagName.toLowerCase();
      if (el.id) { parts.unshift(`${tag}#${el.id}`); break; }
      const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : "";
      const siblings = el.parentElement ? [...el.parentElement.children].filter(child => child.tagName === el.tagName) : [];
      parts.unshift(`${tag}${cls}${siblings.length > 1 ? `:nth-of-type(${siblings.indexOf(el) + 1})` : ""}`);
    }
    return parts.join(" > ");
  };
  const decorativeMatchers = ["[data-decorative]", '[aria-hidden="true"]', "[data-layout-ignore]", ...decorativeSelectors];
  const isDecorative = node => decorativeMatchers.some(selector => { try { return Boolean(node.closest(selector)); } catch { return false; } });
  const skip = new Set(["SCRIPT", "STYLE", "TITLE", "DESC", "DEFS", "NOSCRIPT"]);
  const signature = [];
  for (const node of root.querySelectorAll("*")) {
    if (skip.has(node.tagName.toUpperCase())) continue;
    const box = rect(node);
    const own = [...node.childNodes].filter(child => child.nodeType === 3).map(child => child.textContent || "").join(" ").replace(/\s+/g, " ").trim();
    // The liveness signature covers geometry, opacity, transform AND own text, so a counter or flap board that only changes digits is alive.
    // It also covers paint-only motion that leaves the bounding box unchanged: SVG stroke draws (stroke-dashoffset), clip/mask reveals,
    // filters, and animated SVG geometry attributes (2026-10-16: a growing river polyline and drawn chart lines read as frozen).
    const s = style(node);
    const paint = `${s.strokeDashoffset}|${s.strokeDasharray}|${s.clipPath}|${s.maskImage || ""}|${s.filter}`;
    const geometry = ["d", "points", "width", "height", "x", "y", "x1", "x2", "y1", "y2", "cx", "cy", "r", "offset", "stroke-dashoffset"]
      .map(name => node.getAttribute?.(name) ?? "").join(",");
    if (signature.length < 400) signature.push(`${pathOf(node)}|${Math.round(box.x)}|${Math.round(box.y)}|${Math.round(box.width)}|${Math.round(box.height)}|${opacityOf(node).toFixed(2)}|${s.transform}|${paint}|${geometry}|${own}`);
    if (!own || box.width <= 0 || box.height <= 0) continue;
    const fontPx = Number.parseFloat(style(node).fontSize) * scaleOf(node);
    facts.texts.push({selector: pathOf(node), text: own, fontPx: Math.round(fontPx * 100) / 100, bbox: box, opacity: Math.round(opacityOf(node) * 1000) / 1000, decorative: isDecorative(node)});
  }
  let hash = 5381;
  for (const part of signature) for (let i = 0; i < part.length; i += 1) hash = ((hash << 5) + hash + part.charCodeAt(i)) | 0;
  facts.signature = String(hash);
  if (numericSelector) {
    const node = root.querySelector(numericSelector);
    facts.numeric = node ? {selector: numericSelector, text: (node.textContent || "").trim(), bbox: rect(node), opacity: Math.round(opacityOf(node) * 1000) / 1000} : {selector: numericSelector, text: null, bbox: null, opacity: 0};
  }
  if (markerBox && markerText) {
    const box = root.querySelector(markerBox), text = root.querySelector(markerText);
    facts.marker = {boxSelector: markerBox, textSelector: markerText, box: box ? rect(box) : null, boxOpacity: box ? opacityOf(box) : 0, text: text ? rect(text) : null, textOpacity: text ? opacityOf(text) : 0};
  }
  if (transitionOutgoing && transitionIncoming) {
    const subject = selector => { const node = document.querySelector(selector); return node ? {selector, bbox: rect(node), opacity: Math.round(opacityOf(node) * 1000) / 1000} : {selector, bbox: null, opacity: 0}; };
    facts.transition = {outgoing: subject(transitionOutgoing), incoming: subject(transitionIncoming)};
  }
  facts.canvas = canvas;
  return facts;
}

const inCanvas = bbox => bbox && bbox.width > 0 && bbox.height > 0 && bbox.x + bbox.width > 0 && bbox.y + bbox.height > 0 && bbox.x < CANVAS.width && bbox.y < CANVAS.height;
const isVisible = row => row.opacity >= MIN_VISIBLE_OPACITY && inCanvas(row.bbox);
const area = bbox => Math.max(0, bbox.width) * Math.max(0, bbox.height);
function intersectionArea(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}
const fractionDigits = text => { const m = /-?\d[\d,]*(?:\.(\d+))?/.exec(String(text || "")); return m ? (m[1] ? m[1].length : 0) : null; };
const normalizeText = text => String(text || "").replace(/\s+/g, " ").trim();

/** Pure rule evaluation over the collected facts. samples: [facts] in time order for ONE treatment. */
export function evaluateTreatmentProbes({treatment, samples, minTextPx = HOUSE_MIN_TEXT_PX, shared = false}) {
  const findings = [];
  const add = (code, message, sample, extra = {}) => findings.push({source: "probe", section: "probe", code, severity: "error", message, selector: extra.selector ?? treatment.rootSelector, bbox: extra.bbox ?? null, timeSec: sample?.timeSec ?? null, sourceFile: null, snapshot: null});
  if (!Array.isArray(samples) || !samples.length) { add("probe_no_samples", "the project probes produced no samples", null); return findings; }
  const settledAt = treatment.startSec + treatment.durationSec * SETTLED_FRACTION;
  const heldAt = treatment.startSec + treatment.durationSec * HELD_FRACTION;
  for (const sample of samples) if (!sample.rootFound) { add("probe_root_missing", `treatment root ${treatment.rootSelector} is not present in the page`, sample); return findings; }

  // 1. exactly one visible disclosure label when the params carry a disclosure (never more than one at any sample).
  if (treatment.disclosure) {
    const label = normalizeText(treatment.disclosure);
    let settledSeen = false;
    for (const sample of samples) {
      const shown = sample.texts.filter(row => normalizeText(row.text) === label && isVisible(row));
      if (shown.length > 1) add("probe_duplicate_disclosure", `${shown.length} visible copies of the disclosure label ${JSON.stringify(label)} (${shown.map(row => row.selector).join("; ")}); exactly one is allowed`, sample, {selector: shown[1].selector, bbox: shown[1].bbox});
      if (sample.timeSec >= settledAt) {
        settledSeen = true;
        if (shown.length === 0) add("probe_disclosure_missing", `the disclosure label ${JSON.stringify(label)} is not visible at a settled sample`, sample);
      }
    }
    if (!settledSeen) add("probe_disclosure_missing", "no settled sample was available to confirm the disclosure label", samples.at(-1));
  }

  // 2. every visible, non-decorative text is at least the house minimum (reported once per element at its first undersized sample).
  const reported = new Set();
  for (const sample of samples) {
    for (const row of sample.texts) {
      // 0.05 px absorbs transform-scale rounding (a 32px label measured 31.99px under a 0.9997 scale).
      if (row.decorative || !isVisible(row) || row.opacity < FULLY_SHOWN_OPACITY || row.fontPx >= minTextPx - 0.05) continue;
      const key = `${row.selector}|${row.text}`;
      if (reported.has(key)) continue;
      reported.add(key);
      add("probe_text_too_small", `text ${JSON.stringify(row.text.slice(0, 60))} renders at ${row.fontPx}px, below the ${minTextPx}px house minimum at 1080p`, sample, {selector: row.selector, bbox: row.bbox});
    }
  }

  // 3. numeric text keeps the target value's precision (count-up / number-wheel).
  if (treatment.numeric) {
    const expected = Number.isInteger(treatment.numeric.fractionDigits) ? treatment.numeric.fractionDigits : fractionDigits(String(treatment.numeric.target));
    const wrong = new Set();
    for (const sample of samples) {
      const row = sample.numeric;
      if (!row || row.text === null) { if (sample.timeSec >= settledAt) add("probe_numeric_missing", `numeric element ${treatment.numeric.selector} is not present`, sample, {selector: treatment.numeric.selector}); continue; }
      if (row.opacity < MIN_VISIBLE_OPACITY || !inCanvas(row.bbox)) continue;
      const digits = fractionDigits(row.text);
      if (digits === null || digits === expected || wrong.has(row.text)) continue;
      wrong.add(row.text);
      add("probe_numeric_precision", `numeric text ${JSON.stringify(row.text)} has ${digits} decimal digit(s); the target ${treatment.numeric.target ?? ""} carries ${expected}`, sample, {selector: treatment.numeric.selector, bbox: row.bbox});
    }
  }

  // 4. marker box covers its bound text on the held end of the move.
  if (treatment.marker) {
    const held = samples.filter(sample => sample.timeSec >= heldAt);
    if (!held.length) add("probe_marker_unobserved", "no held sample was available to measure the marker overlap", samples.at(-1), {selector: treatment.marker.boxSelector});
    for (const sample of held) {
      const marker = sample.marker;
      if (!marker?.box || !marker?.text || marker.boxOpacity < MIN_VISIBLE_OPACITY || marker.textOpacity < MIN_VISIBLE_OPACITY || area(marker.text) <= 0) {
        add("probe_marker_missing", "the marker box or its bound text is not visible on the held end of the move", sample, {selector: treatment.marker.boxSelector, bbox: marker?.box ?? null});
        continue;
      }
      const overlap = intersectionArea(marker.box, marker.text) / area(marker.text);
      if (overlap < MARKER_MIN_OVERLAP) add("probe_marker_overlap", `the marker covers ${(overlap * 100).toFixed(0)}% of its bound text (${marker.textSelector}); at least ${MARKER_MIN_OVERLAP * 100}% is required`, sample, {selector: treatment.marker.boxSelector, bbox: marker.box});
    }
  }

  // 5. a seam shows its outgoing subject at the first sample and its incoming subject at the last (a bare band has neither).
  if (treatment.motionKind === "transition" && treatment.transition) {
    const first = samples[0], last = samples.at(-1);
    const seen = (sample, side) => sample.transition?.[side] && isVisible(sample.transition[side]);
    if (!seen(first, "outgoing")) add("probe_transition_outgoing_missing", `the outgoing subject ${treatment.transition.outgoing} is not visible when the seam opens`, first, {selector: treatment.transition.outgoing, bbox: first.transition?.outgoing?.bbox ?? null});
    if (!seen(last, "incoming")) add("probe_transition_incoming_missing", `the incoming subject ${treatment.transition.incoming} is not visible when the seam closes`, last, {selector: treatment.transition.incoming, bbox: last.transition?.incoming?.bbox ?? null});
  }

  // 6. windowed liveness for projects that hold several treatments (HyperFrames keepsMoving is not window-aware).
  if (shared && treatment.motionKind === "motion" && samples.length > 1) {
    const maxStatic = treatment.maxStaticSec ?? defaultMaxStaticSec(treatment.durationSec);
    let runStart = samples[0].timeSec;
    for (let i = 1; i <= samples.length; i += 1) {
      const changed = i === samples.length || samples[i].signature !== samples[i - 1].signature;
      if (!changed) continue;
      const end = samples[i - 1].timeSec;
      if (end - runStart > maxStatic) add("probe_frozen", `nothing moves within ${treatment.rootSelector} between ${runStart}s and ${end}s (${round3(end - runStart)}s static, limit ${maxStatic}s)`, samples[i - 1]);
      if (i < samples.length) runStart = samples[i].timeSec;
    }
  }
  return findings;
}

// Default browser probe: a static file server over the fixture project and puppeteer-core with the HyperFrames browser.
const MIME = {".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".mp4": "video/mp4", ".webp": "image/webp"};

function serveProject(projectDir) {
  const base = path.resolve(projectDir);
  return http.createServer((request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url || "/", "http://127.0.0.1").pathname);
      const file = path.resolve(base, `.${pathname === "/" ? "/index.html" : pathname}`);
      if (!file.startsWith(`${base}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return response.writeHead(404).end("not found");
      response.writeHead(200, {"Content-Type": MIME[path.extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store"});
      fs.createReadStream(file).pipe(response);
    } catch (error) { response.writeHead(500).end(String(error.message)); }
  });
}

/** jobs: [{treatmentId, rootSelector, timesSec, numericSelector, markerBox, markerText, decorativeSelectors}] -> {byTreatment: {id: [facts]}} */
export async function runBrowserProbes({projectDir, jobs, browserPath = null}) {
  const executablePath = browserPath || resolveHyperframesBinaries().browserPath;
  const server = serveProject(projectDir);
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  let browser;
  try {
    const puppeteer = (await import("puppeteer-core")).default;
    browser = await puppeteer.launch({executablePath, headless: true, args: hyperframesBrowserLaunchArgs()});
    const page = await browser.newPage();
    await page.setViewport({width: CANVAS.width, height: CANVAS.height, deviceScaleFactor: 1});
    await page.goto(`http://127.0.0.1:${server.address().port}/index.html`, {waitUntil: "networkidle0", timeout: 60_000});
    await page.waitForFunction(() => Boolean(window.__timelines), {timeout: 20_000});
    await page.evaluate(async () => { await document.fonts?.ready; await Promise.allSettled(Object.values(window.__hf?.buildReady || {}).map(value => Promise.resolve(value))); });
    const byTreatment = {};
    for (const job of jobs) {
      byTreatment[job.treatmentId] = [];
      for (const timeSec of job.timesSec) {
        byTreatment[job.treatmentId].push(await page.evaluate(collectProbeFacts, {
          timeSec, rootSelector: job.rootSelector, numericSelector: job.numericSelector || null, markerBox: job.markerBox || null,
          markerText: job.markerText || null, transitionOutgoing: job.transitionOutgoing || null, transitionIncoming: job.transitionIncoming || null,
          decorativeSelectors: job.decorativeSelectors || [], canvas: CANVAS,
        }));
      }
    }
    return {byTreatment};
  } finally {
    await browser?.close().catch(() => {});
    await new Promise(resolve => server.close(resolve));
  }
}

// ---------------------------------------------------------------------------------------------------------------- the gate

function summaryLine(finding) {
  const where = [finding.selector, finding.timeSec === null ? null : `@${finding.timeSec}s`].filter(Boolean).join(" ");
  return `${finding.source === "probe" ? "probe" : "check"} ${finding.code}${where ? ` (${where})` : ""}: ${String(finding.message).slice(0, 160)}`;
}

export function deterministicSummary(findings, {samples}) {
  if (!findings.length) return `PASS: hyperframes check (lint, runtime, layout, motion, contrast; ${samples} samples plus every tween boundary) and the project probes found no errors.`;
  const shown = findings.slice(0, 8).map(summaryLine).join(" | ");
  return `FAIL: ${findings.length} deterministic finding(s): ${shown}${findings.length > 8 ? ` | and ${findings.length - 8} more` : ""}`;
}

// In a shared fixture project a finding belongs to the treatment its selector names (root, own selectors, or an id/class token ending
// in the treatment id, e.g. #catalog-before-after-wipe). A lint/runtime finding that names no treatment is project-wide and belongs to
// every treatment (2026-10-16: one treatment's `left` tween failed all 46 catalog treatments). The id may sit anywhere in the token as
// whole hyphen-separated segments (#video-fixture-video-full-frame, #tracked-media-fixture-tracked-annotation-ring); when several
// treatments match, the longest id owns it (stat-callout over callout). 2026-10-17: the ending-only match left those two findings
// ownerless, so they failed all 23 treatment-fixture treatments.
const selectorNames = (selector, treatment, ownSelectors) => {
  if (!selector) return 0;
  if ([...ownSelectors].some(own => selector === own || selector.includes(own))) return Number.MAX_SAFE_INTEGER;
  const raw = String(treatment.id).split("#")[0];
  const id = raw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`[#.](?:[\\w-]*[-_])?${id}(?:-[\\w-]*)?(?![\\w-])`).test(selector) ? raw.length : 0;
};
// Inside its own window (edges included: the check also samples tween boundaries) a seam necessarily covers or superimposes its two subjects (a wipe hides the outgoing subject under the incoming
// one; a dissolve overlaps them), so those two layout codes are expected there. Everywhere else they still fail.
// HyperFrames names a finding from its nearest id, so a subject inside the seam's own markup (e.g. #catalog-<id> inside the clip
// #fixture-<id>) is reported under that inner id: the seam's subtree is its root plus the id roots of its declared outgoing/incoming selectors.
const SEAM_EXPECTED_CODES = new Set(["text_occluded", "content_overlap"]);
const seamRoots = t => [t.rootSelector, ...[t.transition?.outgoing, t.transition?.incoming].map(selector => String(selector || "").trim().split(/[\s>]+/)[0])].filter(root => /^#[\w-]+$/.test(root || ""));
export const isExpectedSeamOverlap = (finding, t) => t.motionKind === "transition" && SEAM_EXPECTED_CODES.has(finding.code) && finding.timeSec !== null
  && finding.timeSec >= t.startSec - 1e-6 && finding.timeSec <= t.startSec + t.durationSec + 1e-6 && seamRoots(t).some(root => new RegExp(`${root.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(String(finding.selector || "")));
const seamOverlap = isExpectedSeamOverlap;
function belongsTo(finding, treatment, ownSelectors, shared, everyone = []) {
  if (!shared) return true;
  const selector = String(finding.selector || "");
  if (["lint", "runtime", "check"].includes(finding.section)) {
    const scored = everyone.map(other => ({other, score: selectorNames(selector, other.treatment, other.own)})).filter(row => row.score > 0);
    const best = Math.max(0, ...scored.map(row => row.score));
    const owners = scored.filter(row => row.score === best).map(row => row.other);
    return owners.length === 0 || owners.some(other => other.treatment.id === treatment.id);
  }
  if (selectorNames(selector, treatment, ownSelectors)) return true;
  if (finding.timeSec !== null && finding.timeSec > 0) return finding.timeSec >= treatment.startSec - 1e-6 && finding.timeSec <= treatment.startSec + treatment.durationSec + 1e-6;
  return false;
}

/**
 * The deterministic gate for treatment fixture compositions.
 *
 *   runTreatmentQaGate({
 *     fixtureDir,            // the HyperFrames project directory (index.html) the treatments live in
 *     treatments,            // [{id, family, rootSelector, startSec?, durationSec, projectDir?, params?, disclosure?, motionKind?,
 *                            //   overlaySelectors?, transition?: {outgoing, incoming}, maxStaticSec?, appearsByOffsetSec?,
 *                            //   decorativeSelectors?, numeric?: {selector, target|fractionDigits}, marker?: {boxSelector, textSelector}}]
 *     root,                  // engine root (default process.cwd())
 *     hyperframesRoot,       // directory whose node_modules/hyperframes is the pinned CLI (default root)
 *     cliPath,               // explicit CLI entry (bin/hyperframes.mjs); skips the isolated-CLI build
 *     samples = 9, minTextPx = 32,
 *     runCheck,              // injectable executor ({cli,args,cwd}) -> {status,stdout,stderr,error}   (tests)
 *     probeRunner,           // injectable ({projectDir, jobs}) -> {byTreatment}                        (tests)
 *   }) -> {gateVersion, hyperframesVersion, passed, results: [{treatmentId, passed, findings, summary, identitySha256, checkSummary,
 *          projectDir}], projects: [...]}
 *
 * A project holding exactly one treatment is checked with `--samples 9 --at-transitions --snapshots`; a project holding several
 * is checked on the union of each treatment's nine window midpoints (`--at`) so every window gets its own grid. The contrast
 * pass samples five fixed points of the WHOLE project, so per-treatment contrast needs one project per treatment.
 */
export async function runTreatmentQaGate({
  fixtureDir, treatments, root = process.cwd(), hyperframesRoot = null, cliPath = null, samples = CHECK_SAMPLES, minTextPx = HOUSE_MIN_TEXT_PX,
  runCheck = spawnHyperframesCheck, probeRunner = runBrowserProbes, writeSidecar = true,
} = {}) {
  if (!Array.isArray(treatments) || !treatments.length) throw new Error("runTreatmentQaGate needs a non-empty treatments array");
  const results = new Map();
  const prepared = [];
  for (const input of treatments) {
    const checked = normalizeTreatmentDescriptor(input, {fixtureDir});
    if (!checked.ok) {
      results.set(input?.id ?? `invalid-${results.size}`, failedResult(input?.id ?? "(no id)", [{source: "gate", section: "gate", code: "gate_input_invalid", severity: "error", message: checked.errors.join("; "), selector: null, bbox: null, timeSec: null, sourceFile: null, snapshot: null}], samples));
      continue;
    }
    prepared.push(checked.treatment);
  }
  const duplicate = prepared.find((t, i) => prepared.findIndex(other => other.id === t.id) !== i);
  if (duplicate) throw new Error(`duplicate treatment id in the gate input: ${duplicate.id}`);
  const byProject = new Map();
  for (const t of prepared) byProject.set(t.projectDir, [...(byProject.get(t.projectDir) || []), t]);

  let cli = null, hyperframesVersion = null, cliError = null;
  try { const resolved = resolveCheckCli({root, hyperframesRoot, cliPath}); cli = resolved.cli; hyperframesVersion = readHyperframesVersion(cli); }
  catch (error) { cliError = error.message; }

  const projects = [];
  for (const [projectDir, group] of byProject) {
    let shared = group.length > 1;
    const failAll = (findings, extra = {}) => { for (const t of group) results.set(t.id, failedResult(t.id, findings, samples, {projectDir, ...extra})); projects.push({projectDir, ok: false, reason: findings[0].message}); };
    const gateFinding = (code, message) => ({source: "gate", section: "gate", code, severity: "error", message, selector: null, bbox: null, timeSec: null, sourceFile: null, snapshot: null});
    const indexFile = path.join(projectDir, "index.html");
    if (!fs.existsSync(indexFile)) { failAll([gateFinding("gate_input_invalid", `project has no index.html: ${projectDir}`)]); continue; }
    // A project is shared unless its one treatment spans the whole composition: gating one case of a multi-case fixture (the incremental
    // path) must sample that case's window, attribute only its own findings and use windowed liveness (keepsMoving is not window-aware).
    if (!shared) shared = !windowCoversComposition(group[0], fs.readFileSync(indexFile, "utf8"));
    if (cliError) { failAll([gateFinding("check_unavailable", `the pinned HyperFrames CLI cannot be resolved: ${cliError}`)]); continue; }
    const otherSidecars = fs.readdirSync(projectDir).filter(name => name.endsWith(".motion.json") && name !== SIDECAR_NAME);
    if (otherSidecars.length) { failAll([gateFinding("gate_input_invalid", `unexpected motion sidecar(s) ${otherSidecars.join(", ")} would make check ambiguous`)]); continue; }
    const sidecar = buildMotionSidecar(group, {shared});
    const sidecarText = `${JSON.stringify(sidecar, null, 2)}\n`;
    if (writeSidecar) fs.writeFileSync(path.join(projectDir, SIDECAR_NAME), sidecarText);
    const args = shared
      ? ["check", projectDir, "--json", "--at", [...new Set(group.flatMap(t => sampleTimesFor(t, samples)))].sort((a, b) => a - b).join(","), "--at-transitions", "--snapshots", "--max-issues", "400", "--timeout", "20000"]
      : ["check", projectDir, "--json", "--samples", String(samples), "--at-transitions", "--snapshots", "--timeout", "20000"];
    const checkStarted = Date.now();
    const run = runCheck({cli, args, cwd: projectDir});
    const checkMs = Date.now() - checkStarted;
    if (run.error) { failAll([gateFinding("check_run_failed", `hyperframes check did not run: ${run.error}`)]); continue; }
    const parsed = parseCheckEnvelope(run.stdout);
    if (!parsed.ok) { failAll([gateFinding("check_envelope_invalid", `${parsed.reason}${run.stderr ? ` (stderr: ${String(run.stderr).slice(0, 200)})` : ""}`)]); continue; }
    const envelope = parsed.envelope;
    const checkFindings = normalizeCheckFindings(envelope, projectDir);
    const checkSummary = summarizeEnvelope(envelope);
    // `check` skips the browser entirely when lint reports errors, so contrast/motion are then legitimately off (the lint error already fails).
    if (checkSummary.errors.lint === 0) {
      if (!checkSummary.contrast.enabled) checkFindings.push(gateFinding("check_contrast_disabled", "the contrast audit did not run"));
      if (!checkSummary.motion.enabled) checkFindings.push(gateFinding("check_motion_disabled", "the motion sidecar was not picked up by check"));
    }

    let probeResult = null, probeError = null;
    const probeStarted = Date.now();
    try {
      probeResult = await probeRunner({projectDir, jobs: group.map(t => ({
        treatmentId: t.id, rootSelector: t.rootSelector, timesSec: sampleTimesFor(t, samples), numericSelector: t.numeric?.selector || null,
        markerBox: t.marker?.boxSelector || null, markerText: t.marker?.textSelector || null, decorativeSelectors: t.decorativeSelectors,
        transitionOutgoing: t.transition?.outgoing || null, transitionIncoming: t.transition?.incoming || null,
      }))});
    } catch (error) { probeError = error; }
    const htmlSha256 = digest(fs.readFileSync(indexFile));
    const sidecarSha256 = digest(sidecarText);
    projects.push({projectDir, ok: envelope.ok, shared, args, checkSummary, hyperframesVersion, htmlSha256, sidecarSha256, wallClockMs: {check: checkMs, probes: Date.now() - probeStarted}});
    const ownOf = t => new Set([t.rootSelector, ...t.overlaySelectors, ...(t.transition ? [t.transition.outgoing, t.transition.incoming] : [])]);
    const everyone = group.map(t => ({treatment: t, own: ownOf(t)}));
    for (const t of group) {
      const own = ownOf(t);
      const findings = checkFindings.filter(finding => belongsTo(finding, t, own, shared, everyone) && !seamOverlap(finding, t));
      if (probeError) findings.push(gateFinding("probe_run_failed", `the project probes did not run: ${probeError.message}`));
      else {
        const facts = probeResult?.byTreatment?.[t.id];
        const probeFindings = evaluateTreatmentProbes({treatment: t, samples: facts, minTextPx, shared});
        for (const finding of probeFindings) finding.snapshot = finding.timeSec === null ? null : nearestSnapshot(envelope.snapshots?.files, finding.timeSec, projectDir);
        findings.push(...probeFindings);
      }
      const identitySha256 = digest(canonicalJson({gateVersion: TREATMENT_CHECK_GATE_VERSION, hyperframesVersion, htmlSha256, sidecarSha256, treatment: t, samples, minTextPx}));
      results.set(t.id, {
        treatmentId: t.id, passed: findings.length === 0, findings, summary: deterministicSummary(findings, {samples}),
        identitySha256, checkSummary, projectDir, hyperframesVersion,
      });
    }
  }
  const ordered = treatments.map(input => results.get(input?.id) ?? failedResult(input?.id ?? "(no id)", [{source: "gate", section: "gate", code: "gate_input_invalid", severity: "error", message: "treatment produced no gate result", selector: null, bbox: null, timeSec: null, sourceFile: null, snapshot: null}], samples));
  return {gateVersion: TREATMENT_CHECK_GATE_VERSION, hyperframesVersion, passed: ordered.every(row => row.passed), results: ordered, projects};
}

function failedResult(treatmentId, findings, samples, extra = {}) {
  return {treatmentId, passed: false, findings, summary: deterministicSummary(findings, {samples}), identitySha256: digest(canonicalJson({gateVersion: TREATMENT_CHECK_GATE_VERSION, treatmentId, findings: findings.map(f => f.code)})), checkSummary: null, ...extra};
}
