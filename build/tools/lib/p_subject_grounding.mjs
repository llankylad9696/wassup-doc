// F21 part B: where a named subject is in one frame of a candidate, for tracked annotation over real media.
// One model locates (gemini-robotics-er-2-preview, built for pointing and boxes) and an independent model checks
// (gemini-3.8-flash). The box is used only when the locator returns exactly one box and a check box agrees (IoU >= 0.5);
// anything else means "not trackable" - an annotation that points at the wrong thing must never reach the video.
// Probe 2026-10-17 on 12 real EP001 frames: the locator placed all 9 present subjects and reported all 3 absent ones;
// gemini-3.5-flash-lite hallucinated absent subjects and is never used here.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {renameWithRetry} from "./files.mjs";

export const GROUNDING_PROMPT_VERSION = "subject-grounding-v1";
export const GROUNDING_TASKS = Object.freeze({locate: "p06-subject-grounding", check: "p06-subject-grounding-check"});
export const GROUNDING_LIMITS = Object.freeze({minIou: 0.5, minArea: 0.002, maxArea: 0.9});
const STATUSES = new Set(["GROUNDED", "NOT_VISIBLE", "UNCONFIRMED", "AMBIGUOUS", "SIZE_REJECTED"]);

const sha = value => crypto.createHash("sha256").update(typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value)).digest("hex");
const fail = (code, message) => Object.assign(new Error(message), {code});

export function groundingPrompt(subject) {
  return `Detect the 2d bounding box of: ${subject}. Output a JSON object {"boxes": [...]} where each entry contains the 2D bounding box in "box_2d" as [ymin, xmin, ymax, xmax] normalized to 0-1000 and a text label in "label". Output {"boxes": []} if it is not visible.`;
}

/** Normalized {x, y, w, h} boxes from a detection answer; a malformed answer throws (never read as "not visible"). */
export function parseDetection(text) {
  let value;
  try { value = JSON.parse(String(text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { throw fail("SCHEMA_MISMATCH", "subject grounding answer is not JSON"); }
  if (value && !Array.isArray(value) && Array.isArray(value.boxes)) value = value.boxes;
  if (!Array.isArray(value)) throw fail("SCHEMA_MISMATCH", "subject grounding answer is not a list");
  return value.map(row => {
    const box = row?.box_2d;
    if (!Array.isArray(box) || box.length !== 4 || box.some(n => !Number.isFinite(n) || n < 0 || n > 1000)) throw fail("SCHEMA_MISMATCH", "subject grounding box_2d is malformed");
    const [ymin, xmin, ymax, xmax] = box;
    if (ymax <= ymin || xmax <= xmin) throw fail("SCHEMA_MISMATCH", "subject grounding box_2d is empty or reversed");
    return {x: xmin / 1000, y: ymin / 1000, w: (xmax - xmin) / 1000, h: (ymax - ymin) / 1000};
  });
}

export function boxIou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y), x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1), union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** Accept the locator's single box only when an independent check box agrees and its size is trackable. */
export function decideGrounding({locate, check, limits = GROUNDING_LIMITS}) {
  if (!Array.isArray(locate) || !Array.isArray(check)) throw new TypeError("grounding decision needs both models' boxes");
  if (!locate.length) return {status: check.length ? "UNCONFIRMED" : "NOT_VISIBLE", bbox: null, iou: null};
  if (locate.length > 1) return {status: "AMBIGUOUS", bbox: null, iou: null};
  const box = locate[0], iou = Math.max(0, ...check.map(row => boxIou(box, row)));
  if (iou < limits.minIou) return {status: "UNCONFIRMED", bbox: null, iou: Number(iou.toFixed(4))};
  const area = box.w * box.h;
  if (area < limits.minArea || area > limits.maxArea) return {status: "SIZE_REJECTED", bbox: null, iou: Number(iou.toFixed(4))};
  const round = n => Number(n.toFixed(4));
  return {status: "GROUNDED", bbox: {x: round(box.x), y: round(box.y), w: round(box.w), h: round(box.h)}, iou: round(iou)};
}

function ffmpegPath(root) {
  const bundled = path.join(root, "node_modules", "ffmpeg-static", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
  return process.env.FFMPEG_PATH || (fs.existsSync(bundled) ? bundled : "ffmpeg");
}

/** One JPEG frame of a source at timeMs (the frame the tracking anchor starts on). */
export function extractGroundingFrame({root, file, timeMs}) {
  if (!fs.existsSync(file)) throw fail("MISSING_FIELD", "grounding source file is missing");
  const result = spawnSync(ffmpegPath(root), ["-hide_banner", "-loglevel", "error", "-ss", (Math.max(0, timeMs) / 1000).toFixed(3), "-i", file, "-frames:v", "1", "-q:v", "2", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"], {shell: false, windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 120000});
  if (result.error || result.status !== 0 || !result.stdout?.length) throw fail("TECHNICAL_REJECT", `grounding frame extraction failed: ${result.error?.message || String(result.stderr || "").slice(0, 200)}`);
  return {bytes: result.stdout, sha256: sha(result.stdout), timeMs};
}

/**
 * Ground `subject` in `frame`. Cached by (prompt version, subject, frame bytes, routed models); a transport failure or refusal
 * throws a retryable code so the stage defers instead of treating the subject as absent.
 */
export async function groundSubject({root, episode, subject, frame, routing, transport = null, cacheDir = null}) {
  if (typeof subject !== "string" || !subject.trim() || !Buffer.isBuffer(frame?.bytes) || !/^[a-f0-9]{64}$/.test(frame?.sha256 || "")) throw new TypeError("subject grounding needs a subject and a frame");
  const models = Object.fromEntries(Object.entries(GROUNDING_TASKS).map(([role, task]) => [role, routing?.tasks?.[task]?.model || null]));
  if (!models.locate || !models.check || models.locate === models.check) throw fail("SCHEMA_MISMATCH", "subject grounding needs two distinct routed models");
  const identity = sha({promptVersion: GROUNDING_PROMPT_VERSION, subject: subject.trim(), frameSha256: frame.sha256, models});
  const dir = cacheDir || path.join(root, "build", "runtime", "media-cache", "subject-grounding"), file = path.join(dir, `${identity}.json`);
  if (fs.existsSync(file)) { const cached = JSON.parse(fs.readFileSync(file, "utf8")); if (cached.identity === identity && STATUSES.has(cached.status)) return cached; }
  const media = [{mimeType: "image/jpeg", base64: frame.bytes.toString("base64")}], boxes = {}, requestIds = {};
  for (const [role, task] of Object.entries(GROUNDING_TASKS)) {
    const request = {episode, requestId: `ground-${role}-${identity.slice(0, 24)}`, userText: groundingPrompt(subject.trim()), media, jsonMode: false, transmissionPurpose: "editorial-check"};
    const response = typeof transport === "function" ? await transport({task, ...request}) : await (await import("./llm_client.mjs")).runLlmTask(root, task, request);
    if (response?.fallback || typeof response?.text !== "string") throw fail(["RATE_LIMIT", "QUOTA_EXHAUSTED", "AUTH_UNAVAILABLE"].includes(response?.errorClass) ? response.errorClass : "TRANSPORT_FAILURE", `subject grounding ${role} returned no answer: ${response?.reason || response?.errorClass || "empty"}`);
    boxes[role] = parseDetection(response.text);
    requestIds[role] = response.requestId || request.requestId;
  }
  const decided = decideGrounding({locate: boxes.locate, check: boxes.check});
  const value = {schemaVersion: "SubjectGroundingV1", identity, promptVersion: GROUNDING_PROMPT_VERSION, subject: subject.trim(), frameSha256: frame.sha256, frameTimeMs: frame.timeMs, ...decided, models, requestIds, boxes};
  fs.mkdirSync(dir, {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value)}\n`);
  renameWithRetry(temp, file);
  return value;
}

export const TRACKED_TREATMENT_IDS = Object.freeze(["tracked-annotation"]);
const entityName = requirement => {
  const ids = new Set((requirement.dataRefs || []).filter(ref => ref.kind === "entity").flatMap(ref => ref.refIds || []));
  return (requirement.context?.entities || []).find(row => ids.has(row.entityId))?.name || requirement.context?.entities?.[0]?.name || "";
};

/**
 * P06: for each tracked requirement, ground its subject on up to `maxCandidatesPerRequirement` best eligible video candidates at the
 * source moment the overlay will play from (s0: the candidate's best P05 moment, clamped so the overlay span fits). A GROUNDED
 * candidate gets {media, transform, anchor}: render time 0 is source s0, full-frame (16:9 sources only - a cropped source would
 * misplace the annotation), and P07 tracks the box from s0 over the overlay span. Every decision is reported.
 */
export async function planTrackedAnchors({root, episode, routing, requirements, checks, assets, candidates, render, ground = groundSubject, extractFrame = extractGroundingFrame, maxCandidatesPerRequirement = 3} = {}) {
  if (!Array.isArray(requirements) || !Array.isArray(checks) || !Array.isArray(assets) || !Array.isArray(candidates) || !(render?.width > 0 && render?.height > 0)) throw new TypeError("tracked anchors need requirements, checks, assets, candidates and the render size");
  const anchors = new Map(), report = [], aspect = render.width / render.height;
  const assetBy = new Map(assets.map(row => [row.candidateId, row])), candidateBy = new Map(candidates.map(row => [row.candidateId, row]));
  for (const requirement of requirements.filter(row => (row.candidateTreatmentIds || []).some(id => TRACKED_TREATMENT_IDS.includes(id)))) {
    const subject = String(requirement.visualPlan?.subject || "").trim() || entityName(requirement), spanMs = Number(requirement.timing?.durationMs);
    const eligible = checks.filter(row => row.requirementId === requirement.opportunityId && row.decision === "ELIGIBLE_FOR_EDITORIAL_REVIEW")
      .sort((a, b) => Number(b.visualAssessment?.score || 0) - Number(a.visualAssessment?.score || 0) || String(a.candidateId).localeCompare(String(b.candidateId))).slice(0, maxCandidatesPerRequirement);
    for (const check of eligible) {
      const base = {requirementId: requirement.opportunityId, candidateId: check.candidateId, subject};
      const asset = assetBy.get(check.candidateId), technical = candidateBy.get(check.candidateId)?.technical || {};
      if (!subject || !(spanMs > 0)) { report.push({...base, status: "NO_SUBJECT_OR_SPAN"}); continue; }
      if (!asset || !["video", "open-video"].includes(asset.kind)) { report.push({...base, status: "NOT_VIDEO"}); continue; }
      if (!(technical.width > 0 && technical.height > 0) || Math.abs(technical.width / technical.height - aspect) / aspect > 0.01) { report.push({...base, status: "ASPECT_REJECTED"}); continue; }
      const durationMs = Number(technical.durationMs);
      if (!(durationMs >= spanMs)) { report.push({...base, status: "SOURCE_TOO_SHORT"}); continue; }
      const moment = Array.isArray(check.moments) ? check.moments[0]?.startMs : null, s0 = Math.max(0, Math.min(Number.isSafeInteger(moment) ? moment : 0, Math.floor(durationMs - spanMs)));
      const frame = extractFrame({root, file: path.resolve(root, asset.path), timeMs: s0});
      const grounded = await ground({root, episode, subject, frame, routing});
      report.push({...base, status: grounded.status, sourceStartMs: s0, iou: grounded.iou ?? null});
      if (grounded.status !== "GROUNDED") continue;
      anchors.set(`${requirement.opportunityId}\0${check.candidateId}`, {media: {path: asset.path}, transform: {sourceToRender: {cropX: 0, cropY: 0, cropW: 1, cropH: 1}, timeScale: 1, timeOffsetSec: s0 / 1000},
        anchor: {bbox: grounded.bbox, startSec: s0 / 1000, endSec: (s0 + spanMs) / 1000, fps: 15}, groundingRef: grounded.identity});
    }
  }
  return {anchors, report};
}
