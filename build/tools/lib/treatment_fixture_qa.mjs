// Treatment fixture QA (W629 wiring, 2026-10-16): one call per fixture project runs the deterministic HyperFrames check gate over
// every fixture case, then the pinned semantic review per treatment on its full-resolution frames, with the deterministic result
// mandatory and decisive. Both treatment fixtures (render_catalog_adopted_fixture.mjs, render_treatment_fixture.mjs) use it, so
// the gate inputs, grouping and render identity cannot drift between them.
import crypto from "node:crypto";
import {runTreatmentQaGate} from "./treatment_check_gate.mjs";
import {buildTreatmentRenderIdentity, reviewTreatmentContactSheet} from "./treatment_qa_review.mjs";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");

/**
 * cases: [{caseId, treatmentId, rootSelector, startSec, durationSec, family?, motionKind?, params, numeric?, marker?, transition?,
 *          overlaySelectors?, decorativeSelectors?, frames: [{label: "10%", file, timeSec}]}]
 * treatments: {[treatmentId]: {qaProfile, profile: {checks, completenessFrame, legibilityFrames}, rendererModule,
 *              contactSheetFile?, contactSheetRelative?, contactSheetSha256?}}
 * Returns {gate, rows} where rows are the per-treatment semantic review rows (each carries .deterministic).
 */
export async function runTreatmentFixtureQa({
  root, projectDir, episode, cases, treatments, qaProfileSha256, hyperframesRoot = null,
  runGate = runTreatmentQaGate, runReview = reviewTreatmentContactSheet, skipSemantic = false,
} = {}) {
  if (!Array.isArray(cases) || !cases.length) throw new Error("treatment fixture QA needs at least one case");
  const seen = new Set();
  for (const item of cases) {
    if (!item?.caseId || seen.has(item.caseId)) throw new Error(`treatment fixture QA case id is missing or duplicated: ${item?.caseId}`);
    seen.add(item.caseId);
    if (!treatments?.[item.treatmentId]) throw new Error(`treatment fixture QA has no treatment entry for ${item.treatmentId}`);
  }
  const gateStarted = Date.now();
  const gate = await runGate({
    root, fixtureDir: projectDir, hyperframesRoot,
    treatments: cases.map(item => ({
      id: item.caseId, family: item.family, motionKind: item.motionKind, rootSelector: item.rootSelector, startSec: item.startSec,
      durationSec: item.durationSec, projectDir, params: item.params, numeric: item.numeric, marker: item.marker, transition: item.transition,
      overlaySelectors: item.overlaySelectors, decorativeSelectors: item.decorativeSelectors,
    })),
  });
  const gateMs = Date.now() - gateStarted, reviewStarted = Date.now();
  const byCase = new Map(gate.results.map(row => [row.treatmentId, row]));
  const groups = new Map();
  for (const item of cases) groups.set(item.treatmentId, [...(groups.get(item.treatmentId) || []), item]);
  const rows = [];
  for (const [treatmentId, group] of groups) {
    const results = group.map(item => byCase.get(item.caseId) || {passed: false, summary: `${item.caseId}: no gate result`, identitySha256: null});
    const deterministic = {
      passed: results.every(row => row.passed === true),
      summary: results.map((row, index) => (group.length > 1 ? `${group[index].caseId}: ` : "") + row.summary).join(" | "),
      identitySha256: digest(JSON.stringify(results.map(row => row.identitySha256))),
      findings: results.flatMap((row, index) => (row.findings || []).map(finding => ({caseId: group[index].caseId, ...finding}))),
    };
    const entry = treatments[treatmentId];
    if (skipSemantic) { rows.push({treatmentId, qaProfile: entry.qaProfile, deterministic, verdict: deterministic.passed ? "NOT-RUN" : "FAIL", passed: false, semantic: "not-run"}); continue; }
    const frames = group.flatMap(item => item.frames || []);
    const renderIdentity = buildTreatmentRenderIdentity({
      root, rendererModule: entry.rendererModule,
      params: group.length === 1 ? group[0].params : {variants: group.map(item => ({caseId: item.caseId, params: item.params}))},
      fixturePayload: group.map(item => ({caseId: item.caseId, startSec: item.startSec, durationSec: item.durationSec})),
      sampleTimesSec: frames.map(frame => frame.timeSec), hyperframesVersion: gate.hyperframesVersion || "unknown",
    });
    const row = await runReview({
      root, episode, treatmentId, qaProfile: entry.qaProfile, profile: entry.profile, qaProfileSha256,
      contactSheetFile: entry.contactSheetFile || null, contactSheetRelative: entry.contactSheetRelative || null,
      contactSheetSha256: entry.contactSheetSha256 || null, frames, deterministic, renderIdentity,
    });
    rows.push({...row, deterministic: {...row.deterministic, findings: deterministic.findings}});
  }
  return {gate: {gateVersion: gate.gateVersion, hyperframesVersion: gate.hyperframesVersion, passed: gate.passed, projects: gate.projects, wallClockMs: gateMs}, reviewWallClockMs: Date.now() - reviewStarted, rows};
}
