#!/usr/bin/env node
// W629 (F22): the calibration gate. No network: the reviewer is faked. The real 46-sheet set awaits director labels, so the
// measurement itself is exercised on a 4-item synthetic set; the committed set is checked for structure only.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {fileURLToPath} from "node:url";
import {CONTACT_PANEL, calibrateTreatmentReviewer, cropContactSheetPanels} from "./calibrate_treatment_reviewer.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {
  CALIBRATION_RECEIPT_PATH, CALIBRATION_SET_DIR, CALIBRATION_THRESHOLDS, loadCalibrationSet, readSemanticReviewRouting, reviewerFingerprint, validateCalibrationReceipt,
} from "./lib/treatment_qa_review.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const realRoot = path.resolve(here, "../..");

// --- the committed set: 46 sheets, structure valid, labels still owed by the director (or complete once supplied)
const realSetDir = path.join(realRoot, ...CALIBRATION_SET_DIR.split("/"));
const real = loadCalibrationSet(realSetDir, {allowUnlabelled: true});
assert.equal(real.items.length, 46, "the catalog contact sheets are committed");
assert.ok(real.items.every(item => item.sheetSha256.length === 64 && fs.statSync(item.sheetFile).size < 180_000), "small JPEG sheets only");
const registry = JSON.parse(fs.readFileSync(path.join(realRoot, "build/config/treatment_registry.json"), "utf8"));
for (const item of real.items) assert.equal(registry.treatments.find(row => row.id === item.treatmentId)?.qaProfile, item.qaProfile, `${item.id} carries its registry QA profile`);
const unlabelled = real.items.filter(item => item.label === null || item.label === undefined);
if (unlabelled.length) assert.throws(() => loadCalibrationSet(realSetDir), /awaits director labels/, "an unlabelled set cannot be calibrated against");
else assert.ok(real.items.every(item => item.label === "PASS" || item.label === "FAIL") && real.items.some(item => item.label === "FAIL"), "a labelled set has both verdicts");

// --- synthetic 4-item set
const root = makeTestTempDir("w629-calibrate-");
try {
  fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
  for (const name of ["llm_routing.json", "treatment_qa_profiles.json"]) fs.copyFileSync(path.join(realRoot, "build", "config", name), path.join(root, "build", "config", name));
  const setDir = path.join(root, "set");
  fs.mkdirSync(path.join(setDir, "sheets"), {recursive: true});
  const colors = ["#a33", "#3a3", "#33a", "#aa3"];
  const items = [];
  for (const [index, id] of ["count-up", "push-in", "text-match-cut", "yt-circle-pointer"].entries()) {
    const panels = ["10%", "50%", "90%"].map((_, p) => ({input: {create: {width: CONTACT_PANEL.width, height: CONTACT_PANEL.height, channels: 3, background: colors[(index + p) % 4]}}, left: p * CONTACT_PANEL.width, top: CONTACT_PANEL.top}));
    await sharp({create: {width: 1440, height: 310, channels: 3, background: "#071A2B"}}).composite(panels.map(p => ({input: {create: p.input.create}, left: p.left, top: p.top}))).jpeg({quality: 60}).toFile(path.join(setDir, "sheets", `${id}.jpg`));
    const qaProfile = registry.treatments.find(row => row.id === id).qaProfile;
    items.push({id, treatmentId: id, qaProfile, label: index < 2 ? "PASS" : "FAIL", sheet: `sheets/${id}.jpg`});
  }
  fs.writeFileSync(path.join(setDir, "labels.json"), JSON.stringify({schemaVersion: 1, items}));
  const set = loadCalibrationSet(setDir);
  assert.equal(set.items.length, 4);

  // panels are cropped as three 480x270 frames
  const cropped = await cropContactSheetPanels({sheetFile: set.items[0].sheetFile, outDir: path.join(root, "panels"), id: "count-up"});
  assert.deepEqual(cropped.map(frame => frame.label), ["10%", "50%", "90%"]);
  for (const frame of cropped) { const meta = await sharp(frame.file).metadata(); assert.deepEqual([meta.width, meta.height], [480, 270]); }

  // a faked reviewer that answers the label by default and records every call
  const seen = [];
  const reviewer = (decide) => async args => {
    seen.push(args);
    const outcome = decide(args);
    return {outcome, verdict: outcome === "UNSURE" ? "BLOCKED" : outcome, votes: [{model: "m", verdict: outcome === "UNSURE" ? "FAIL" : outcome, requestId: "r"}], note: "n"};
  };
  const labelOf = args => items.find(item => item.id === args.treatmentId).label;
  const run = (decide, over = {}) => calibrateTreatmentReviewer({root, setDir, review: reviewer(decide), writeReceipt: true, sleep: async () => {}, now: () => "2026-10-16T12:00:00.000Z", ...over});
  const receiptFile = path.join(root, ...CALIBRATION_RECEIPT_PATH.split("/"));

  const perfect = await run(labelOf);
  assert.equal(perfect.passed, true);
  assert.equal(seen.length, 4 * 3, "K=3 runs per item");
  assert.ok(seen.every(args => args.useCache === false), "calibration never reuses a stored verdict");
  assert.ok(seen.every(args => args.frames.length === 3 && args.frames.every(frame => frame.file.endsWith(".png"))));
  assert.equal(perfect.receipt.inputKind, "contact-sheet-panels");
  assert.equal(fs.existsSync(receiptFile), true, "a passing calibration writes the receipt");
  const fingerprint = reviewerFingerprint(readSemanticReviewRouting(root).routing);
  const receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
  assert.deepEqual(receipt.fingerprint, fingerprint, "semantic-reviewer-calibrated: the receipt is bound to the model, prompt template, request format and route");
  assert.equal(receipt.setHash, set.setHash);
  assert.deepEqual(receipt.thresholds, CALIBRATION_THRESHOLDS);
  // 4 sheet-panel items can never certify publication (too small, wrong input kind)
  const gated = validateCalibrationReceipt({receipt, fingerprint, setHash: set.setHash});
  assert.equal(gated.ok, false);
  assert.match(gated.errors.join(" "), /publication requires full-frames/);
  assert.match(gated.errors.join(" "), /at least 20 are required/);
  assert.equal(validateCalibrationReceipt({receipt, fingerprint, setHash: set.setHash, minItems: 4, requireInputKind: "contact-sheet-panels"}).ok, true, "the measurement itself is sound");
  fs.rmSync(receiptFile);

  // hard failures write a report but no receipt
  const falseAccept = await run(args => args.treatmentId === "yt-circle-pointer" ? "PASS" : labelOf(args));
  assert.equal(falseAccept.passed, false, "one false accept fails calibration");
  assert.equal(falseAccept.metrics.falseAccepts, 3);
  assert.equal(fs.existsSync(receiptFile), false, "no receipt for a failing calibration");
  assert.equal(fs.existsSync(falseAccept.reportFile), true, "the run report is kept");
  let flip = 0;
  const falseReject = await run(args => args.treatmentId === "count-up" && flip++ === 0 ? "FAIL" : labelOf(args));
  assert.equal(falseReject.passed, false, "a false reject above ten percent of PASS runs fails (1 of 6)");
  assert.ok(falseReject.metrics.falseRejectRate > CALIBRATION_THRESHOLDS.maxFalseRejectRate);
  let flipping = 0;
  const unstable = await run(args => args.treatmentId === "text-match-cut" && flipping++ === 0 ? "UNSURE" : labelOf(args));
  assert.equal(unstable.passed, false, "self-agreement below 95% fails");
  assert.equal(unstable.metrics.falseAccepts, 0);
  assert.ok(unstable.metrics.selfAgreement < CALIBRATION_THRESHOLDS.minSelfAgreement);
  const blocked = await run(args => args.treatmentId === "push-in" ? "BLOCKED" : labelOf(args));
  assert.equal(blocked.passed, false, "a blocked (unavailable) run voids the measurement instead of counting as a reject");
  assert.equal(blocked.metrics.blockedRuns, 3);

  // --only never produces a receipt; repeats below three and unlabelled sets are refused
  const partial = await run(labelOf, {only: ["count-up"]});
  assert.equal(partial.receiptWritten, false);
  assert.equal(fs.existsSync(receiptFile), false);
  await assert.rejects(() => run(labelOf, {only: ["nope"]}), /unknown item/);
  await assert.rejects(() => run(labelOf, {repeats: 2}), /at least 3 repeated runs/);
  const unlabelledDir = path.join(root, "unlabelled");
  fs.cpSync(setDir, unlabelledDir, {recursive: true});
  const doc = JSON.parse(fs.readFileSync(path.join(unlabelledDir, "labels.json"), "utf8"));
  doc.items[0].label = null;
  fs.writeFileSync(path.join(unlabelledDir, "labels.json"), JSON.stringify(doc));
  await assert.rejects(() => run(labelOf, {setDir: unlabelledDir}), /awaits director labels/);

  // full-resolution frames from a fixture frame directory are recorded as full-frames input
  const framesDir = path.join(root, "frames");
  fs.mkdirSync(framesDir);
  for (const item of items) for (const n of ["10", "50", "90"]) await sharp({create: {width: 64, height: 36, channels: 3, background: "#222"}}).png().toFile(path.join(framesDir, `${item.id}-${n}.png`));
  const full = await run(labelOf, {framesDir});
  assert.equal(full.receipt.inputKind, "full-frames");
  assert.match(full.receipt.frameInputsSha256, /^[a-f0-9]{64}$/);
  fs.rmSync(path.join(framesDir, "count-up-50.png"));
  await assert.rejects(() => run(labelOf, {framesDir}), /calibration frame is missing/);

  // a label change in the committed set changes the set hash and so invalidates an older receipt
  const relabelled = structuredClone(doc);
  relabelled.items[0].label = "FAIL";
  fs.writeFileSync(path.join(unlabelledDir, "labels.json"), JSON.stringify(relabelled));
  assert.notEqual(loadCalibrationSet(unlabelledDir).setHash, set.setHash);
  console.log("test_calibrate_treatment_reviewer: PASS");
} finally {
  removeTempDirSafe(root);
}
