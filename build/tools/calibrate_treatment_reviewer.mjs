#!/usr/bin/env node
// Calibration gate for the treatment semantic reviewer (W629, F22).
//
// A reviewer that has never been measured against director verdicts is not a gate. This tool runs the exact production reviewer
// (reviewTreatmentFrames: three pinned votes, tie-break on a split) K=3 times over an adjudicated set and writes a calibration
// receipt bound to {model, prompt template, request format, route} and the committed set hash. Hard thresholds:
//   false accepts = 0 | false rejects <= 10% of PASS-labelled runs | self-agreement (same verdict on all K runs) >= 95%
// publish_treatment_qualification.mjs refuses semantic-review PASS rows unless a passing receipt matches the current fingerprint and set.
//
// Set: build/fixtures/treatment_qa_calibration/labels.json (director verdicts) + sheets/<id>.jpg (the labelled contact sheets).
// Frames: --frames-dir <dir> supplies the full-resolution samples as <dir>/<id>-10.png, -50.png, -90.png (the fixture's frame
// directory); without it the three 480x270 panels are cropped out of each sheet (receipt inputKind "contact-sheet-panels", which
// publication does not accept: calibration must be measured on the production request shape).
//
// usage: node build/tools/calibrate_treatment_reviewer.mjs [--set <dir>] [--frames-dir <dir>] [--repeats 3] [--only a,b] [--no-receipt]
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {
  CALIBRATION_RECEIPT_PATH, CALIBRATION_SET_DIR, CALIBRATION_THRESHOLDS, SEMANTIC_SAMPLE_LABELS,
  buildCalibrationReceipt, evaluateCalibration, loadCalibrationSet, readSemanticReviewRouting, reviewTreatmentFrames, reviewerFingerprint,
} from "./lib/treatment_qa_review.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
// Geometry of the fixture contact sheet (render_catalog_adopted_fixture.mjs makeSemanticContactSheet): 1440x310, three 480x270 panels under a 40 px header.
export const CONTACT_PANEL = Object.freeze({width: 480, height: 270, top: 40});

/** Crop the three labelled panels out of a contact sheet into PNG files. */
export async function cropContactSheetPanels({sheetFile, outDir, id}) {
  const {default: sharp} = await import("sharp");
  fs.mkdirSync(outDir, {recursive: true});
  const frames = [];
  for (const [index, label] of SEMANTIC_SAMPLE_LABELS.entries()) {
    const file = path.join(outDir, `${id}-${label.replace("%", "")}.png`);
    await sharp(sheetFile).extract({left: index * CONTACT_PANEL.width, top: CONTACT_PANEL.top, width: CONTACT_PANEL.width, height: CONTACT_PANEL.height}).png().toFile(file);
    frames.push({label, file});
  }
  return frames;
}

function framesFromDirectory(framesDir, id) {
  return SEMANTIC_SAMPLE_LABELS.map(label => {
    const file = path.join(framesDir, `${id}-${label.replace("%", "")}.png`);
    if (!fs.existsSync(file)) throw new Error(`calibration frame is missing: ${file}`);
    return {label, file};
  });
}

/**
 * Run the calibration. `review` is injectable (tests fake the model); the default is the production reviewer.
 * Returns {passed, metrics, receipt, rows, reportFile}. A BLOCKED run voids the measurement (it is never counted as a reject).
 */
export async function calibrateTreatmentReviewer({
  root = ROOT, setDir = path.join(root, ...CALIBRATION_SET_DIR.split("/")), framesDir = null, repeats = CALIBRATION_THRESHOLDS.repeats,
  only = null, writeReceipt = true, review = reviewTreatmentFrames, episode = FIXTURE_RANGE_LABEL.split("-").at(-1),
  sleep, qaProfilesFile = path.join(root, "build", "config", "treatment_qa_profiles.json"), now = () => new Date().toISOString(),
} = {}) {
  if (!Number.isInteger(repeats) || repeats < CALIBRATION_THRESHOLDS.repeats) throw new Error(`calibration needs at least ${CALIBRATION_THRESHOLDS.repeats} repeated runs per item`);
  const set = loadCalibrationSet(setDir);
  const profiles = JSON.parse(fs.readFileSync(qaProfilesFile, "utf8")).profiles || {};
  const fingerprint = reviewerFingerprint(readSemanticReviewRouting(root).routing);
  const selected = only?.length ? set.items.filter(item => only.includes(item.id)) : set.items;
  if (only?.length && selected.length !== only.length) throw new Error(`calibration --only names an unknown item: ${only.filter(id => !set.items.some(item => item.id === id)).join(", ")}`);
  if (only?.length) writeReceipt = false; // a partial run can never produce a receipt for the whole set
  const panelDir = fs.mkdtempSync(path.join(os.tmpdir(), "w629-calibration-"));
  const rows = [], detail = [], frameHashes = [];
  try {
    for (const item of selected) {
      const profile = profiles[item.qaProfile];
      if (!profile) throw new Error(`calibration item ${item.id} references missing QA profile ${item.qaProfile}`);
      const frames = framesDir ? framesFromDirectory(framesDir, item.id) : await cropContactSheetPanels({sheetFile: item.sheetFile, outDir: panelDir, id: item.id});
      for (const frame of frames) frameHashes.push(`${item.id}:${frame.label}:${digest(fs.readFileSync(frame.file))}`);
      const renderIdentity = {rendererSourceSha256: item.sheetSha256, params: {calibrationItem: item.id}, fixturePayload: {treatmentId: item.treatmentId}, hyperframesVersion: "calibration", engineTreeSha256: set.setHash, sampleTimesSec: [1, 3, 5]};
      const runs = await Promise.all(Array.from({length: repeats}, () => review({
        root, episode, treatmentId: item.treatmentId, qaProfile: item.qaProfile, profile, qaProfileSha256: digest(JSON.stringify(profile)),
        frames, deterministicSummary: "none (calibration run: semantic review only)", renderIdentity, useCache: false, ...(sleep ? {sleep} : {}),
      })));
      rows.push({id: item.id, label: item.label, verdicts: runs.map(run => run.outcome || run.verdict)});
      detail.push({id: item.id, label: item.label, runs: runs.map(run => ({outcome: run.outcome, errorClass: run.errorClass || null, note: run.note || null, votes: (run.votes || []).map(vote => ({model: vote.model, verdict: vote.verdict, requestId: vote.requestId})), tiebreak: run.tiebreak ? {model: run.tiebreak.model, verdict: run.tiebreak.verdict} : null}))});
    }
  } finally { fs.rmSync(panelDir, {recursive: true, force: true}); }
  const inputKind = framesDir ? "full-frames" : "contact-sheet-panels";
  let engineCommit = null;
  try { engineCommit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"]}).trim(); } catch { /* receipt records null */ }
  const receipt = buildCalibrationReceipt({fingerprint, setHash: set.setHash, inputKind, repeats, rows, createdAt: now(), engineCommit, frameInputsSha256: digest(frameHashes.sort().join("\n"))});
  const reportDir = path.join(root, "build", "runtime", "treatment_reviewer_calibration");
  fs.mkdirSync(reportDir, {recursive: true});
  const reportFile = path.join(reportDir, `run-${receipt.createdAt.replace(/[:.]/g, "-")}.json`);
  fs.writeFileSync(reportFile, `${JSON.stringify({receipt, detail}, null, 2)}\n`);
  if (receipt.passed && writeReceipt) {
    const target = path.join(root, ...CALIBRATION_RECEIPT_PATH.split("/"));
    fs.mkdirSync(path.dirname(target), {recursive: true});
    fs.writeFileSync(target, `${JSON.stringify(receipt, null, 2)}\n`);
  }
  return {passed: receipt.passed, metrics: evaluateCalibration(rows), receipt, rows, reportFile, receiptWritten: receipt.passed && writeReceipt};
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--no-receipt") args.writeReceipt = false;
    else if (["--set", "--frames-dir", "--repeats", "--only"].includes(flag) && argv[i + 1]) {
      const value = argv[++i];
      if (flag === "--set") args.setDir = path.resolve(value);
      else if (flag === "--frames-dir") args.framesDir = path.resolve(value);
      else if (flag === "--repeats") args.repeats = Number(value);
      else args.only = value.split(",").filter(Boolean);
    } else throw new Error("usage: calibrate_treatment_reviewer.mjs [--set <dir>] [--frames-dir <dir>] [--repeats 3] [--only a,b] [--no-receipt]");
  }
  return args;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await calibrateTreatmentReviewer(parseArgs(process.argv.slice(2)));
    const m = result.metrics;
    console.log(`calibrate_treatment_reviewer: ${result.passed ? "PASS" : "FAIL"} items=${m.items} falseAccepts=${m.falseAccepts} falseRejectRate=${m.falseRejectRate.toFixed(3)} selfAgreement=${m.selfAgreement.toFixed(3)} blockedRuns=${m.blockedRuns} unsureRuns=${m.unsureRuns} receipt=${result.receiptWritten ? CALIBRATION_RECEIPT_PATH : "not written"} report=${path.relative(ROOT, result.reportFile)}`);
    process.exitCode = result.passed ? 0 : 1;
  } catch (error) {
    console.error(`calibrate_treatment_reviewer: FAIL ${error.message}`);
    process.exitCode = 1;
  }
}
