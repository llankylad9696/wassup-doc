import fs from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DETECT_SCRIPT = path.join(__dirname, "detect_faces.py");
let faceBatches = 0;
export const faceBatchCount = () => faceBatches;
const POLICY_FILE = path.resolve(__dirname, "..", "..", "config", "youtube_transformative_policy.json");

// The accept/reject line lives in ONE place: youtube_transformative_policy.json's
// faceCheck.maxFaceAreaFraction. A literal default here was a second copy of that number -- the
// "two copies of a check drifting apart" failure build/tools/CLAUDE.md warns about: editing the
// policy would have silently left every caller that omits the argument judging against the old
// threshold. Read lazily (callers that always pass an explicit fraction never need the file) and
// fail closed -- an unreadable or non-numeric policy value must throw, never fall back to a guess.
let cachedPolicyFraction = null;
function policyMaxFaceAreaFraction() {
  if (cachedPolicyFraction !== null) return cachedPolicyFraction;
  let policy;
  try { policy = JSON.parse(fs.readFileSync(POLICY_FILE, "utf8")); }
  catch (err) { throw new Error(`face_check: could not read faceCheck.maxFaceAreaFraction from ${POLICY_FILE}: ${err.message}`); }
  const fraction = policy?.faceCheck?.maxFaceAreaFraction;
  if (!Number.isFinite(fraction) || fraction <= 0 || fraction > 1) throw new Error(`face_check: faceCheck.maxFaceAreaFraction in ${POLICY_FILE} must be a fraction in (0,1]; got ${JSON.stringify(fraction)}`);
  cachedPolicyFraction = fraction;
  return fraction;
}

function runPython(args) {
  const bare = spawnSync("python", args, { shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 32e6 });
  if (bare.status === 0) return bare;
  const py3 = spawnSync("python3", args, { shell: false, windowsHide: true, encoding: "utf8", maxBuffer: 32e6 });
  return py3;
}

/**
 * Runs the YuNet face detector against one or more image paths.
 * Returns a Map<imagePath, {faceCount:number, hasFace:boolean, error?:string}>.
 */
export function checkFaces(imagePaths) {
  const paths = Array.isArray(imagePaths) ? imagePaths : [imagePaths];
  if (paths.length === 0) return new Map();
  faceBatches++;
  const result = runPython([DETECT_SCRIPT, ...paths]);
  if (result.status !== 0) {
    throw new Error(`face_check: detect_faces.py failed (status=${result.status}): ${result.stderr || result.error?.message || "unknown error"}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(result.stdout);
  } catch (err) {
    throw new Error(`face_check: could not parse detect_faces.py output: ${err.message}\nstdout: ${result.stdout}`);
  }
  const map = new Map();
  for (const row of parsed.results) map.set(row.file, row);
  return map;
}

/** Convenience: true if ANY of the given images has a detected face. Fails closed: a row the
 * detector could not evaluate (per-file error, or hasFace omitted) is treated as "has a face"
 * rather than silently passing an unevaluated image through as face-free. */
export function anyHasFace(imagePaths) {
  const results = checkFaces(imagePaths);
  for (const row of results.values()) {
    if (row.error || typeof row.hasFace !== "boolean") throw new Error(`face_check: could not evaluate ${row.file || "an image"}: ${row.error || "hasFace missing from detector output"}`);
    if (row.hasFace) return true;
  }
  return false;
}

const DEFAULT_PRESENTER_SIGNALS = ["reaction", "reacts", "vlog", "reviewer", "my review", "unboxing", "daily vlog", "creator"];

export function assessPresenterRisk({ faceFrames = [], title = "", channel = "", purpose = "b-roll", facePolicy = {} } = {}) {
  const signals = (facePolicy.presenterHeuristic?.titleChannelSignals || DEFAULT_PRESENTER_SIGNALS)
    .map(value => String(value).toLowerCase());
  const sourceText = (String(title) + " " + String(channel)).toLowerCase();
  const titleChannelSignal = signals.some(signal => signal && sourceText.includes(signal));
  const minimumArea = Number(facePolicy.presenterHeuristic?.minimumFaceAreaFraction || facePolicy.maxFaceAreaFraction || policyMaxFaceAreaFraction());
  const minimumSamples = Math.max(2, Number(facePolicy.presenterHeuristic?.minimumFrameSamples || 3));
  const persistentFraction = Number(facePolicy.presenterHeuristic?.persistentCenteredFraction || 0.6);
  const allRows = Array.isArray(faceFrames) ? faceFrames.filter(Boolean) : [];
  const unusable = allRows.some(row => row.error || typeof row.hasFace !== "boolean");
  const rows = allRows.filter(row => !row.error && typeof row.hasFace === "boolean");
  if (!rows.length || unusable) {
    return {
      presenterStyle: false,
      rejected: true,
      reason: "presenter-screen-unavailable",
      allowFacePurpose: false,
      titleChannelSignal,
      persistentCentered: false,
      samples: rows.length,
      maximumFaceAreaFraction: Math.max(0, ...rows.map(row => Number(row.maxFaceAreaFraction || 0))),
    };
  }
  const centered = rows.filter(row => (row.faceBoxes || []).some(face =>
    Number(face.areaFraction || 0) >= minimumArea &&
    Math.abs(Number(face.centerXFraction || 0.5) - 0.5) <= 0.18 &&
    Math.abs(Number(face.centerYFraction || 0.5) - 0.5) <= 0.22));
  const persistentCentered = rows.length >= minimumSamples && centered.length / rows.length >= persistentFraction;
  const largeCenteredThumbnail = rows.length === 1 && centered.length === 1;
  const hasFace = rows.some(row => row.hasFace || Number(row.maxFaceAreaFraction || 0) > 0);
  const presenterStyle = hasFace && (persistentCentered || (titleChannelSignal && largeCenteredThumbnail));
  const allowFacePurpose = (facePolicy.allowFacesForPurposes || []).map(value => String(value).toLowerCase()).includes(String(purpose).toLowerCase());
  const largeFace = rows.some(row => Number(row.maxFaceAreaFraction || 0) >= minimumArea);
  const thresholdReject = !allowFacePurpose && largeFace && (persistentCentered || (titleChannelSignal && largeCenteredThumbnail));
  return {
    presenterStyle,
    rejected: presenterStyle || thresholdReject,
    reason: presenterStyle ? (persistentCentered ? "persistent-centered-presenter" : "title-channel-presenter-signal-with-large-centered-face") :
      thresholdReject ? "face-area-over-channel-limit" : allowFacePurpose ? "speaker-face-allowed-for-purpose" : "no-presenter-risk-detected",
    allowFacePurpose,
    titleChannelSignal,
    persistentCentered,
    samples: rows.length,
    maximumFaceAreaFraction: Math.max(0, ...rows.map(row => Number(row.maxFaceAreaFraction || 0))),
  };
}

/**
 * The youtube-transformative rule is NOT "reject any face" -- it's "reject a presenter/
 * reviewer framed close to camera" (see build/config/youtube_transformative_policy.json
 * faceCheck.note). A face is only disqualifying if its bounding-box area exceeds the
 * given fraction of the total frame area (default is read from that policy, not copied here).
 */
export function anyPresenterStyleFace(imagePaths, maxFaceAreaFraction = policyMaxFaceAreaFraction()) {
  const results = checkFaces(imagePaths);
  for (const row of results.values()) {
    if (row.error) throw new Error(`face_check: could not evaluate ${row.file || "an image"}: ${row.error}`);
    if ((row.maxFaceAreaFraction || 0) > maxFaceAreaFraction) return true;
  }
  return false;
}
