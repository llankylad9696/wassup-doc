// W494 (2026-10-11): readers of upstream P-stage artifacts must use the fields the real producers write.
// The first live P04 failed on such a mismatch; a static audit found nine more in P06-P12. Fixtures had codified
// the wrong shapes, so these guards pin each reader to the production field and the F9 join is exercised directly.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {buildP12ClipUseRecords} from "./lib/p12_delivery_supplier.mjs";

const read = file => fs.readFileSync(new URL(file, import.meta.url), "utf8");

test("P07 and P08 join P06 options on candidateId, never on the opaque sourceRef (F2, F6)", () => {
  const p07 = read("./p07_allocate.mjs"), p08 = read("./p08_gap_resolution.mjs");
  assert.match(p07, /const candidateId=row\.candidateId;/);
  assert.doesNotMatch(p07, /row\.sourceRef\?\.candidateId/);
  assert.match(p08, /sourceCandidate=option\?\.candidateId,/);
  assert.doesNotMatch(p08, /option\?\.sourceRef\?\.candidateId/);
});

test("P07 gate validates overlays against the producer's enriched options and per-chapter producers (F3-F5)", () => {
  const gate = read("./lib/p_stage_gates/P07.mjs");
  assert.match(gate, /import \{buildOverlayOptions\} from "\.\.\/\.\.\/p07_allocate\.mjs";/);
  assert.match(gate, /validateOverlayResolution\(overlays,\{baseAllocation:allocation,options:enrichedOptions,/);
  assert.doesNotMatch(gate, /option\.kind!=="motion"/, "P06 emits motion and data kinds");
  assert.match(gate, /overlay\.requiresTracking\?option\.sourceContentSha256!==overlay\.sourceMediaHash:overlay\.sourceMediaHash!==null/);
  assert.doesNotMatch(gate, /producerIdentities\?\.length!==2/, "one allocation and one overlay producer per chapter");
  assert.match(gate, /overlays\.partResolutions\.map\(part=>part\.opusDecisionReceipt\?\.routeEvidence\)/);
});

test("P09 gate resolves a selection on candidate and requirement (F7)", () => {
  assert.match(read("./lib/p_stage_gates/P09.mjs"), /option\.candidateId===row\.candidateId&&option\.requirementId===row\.requirementId/);
});

test("P12 gate binds chapter QA to the P11 input fingerprint the audit records (F8)", () => {
  assert.match(read("./lib/p_stage_gates/P12.mjs"), /row\.inputHash!==chapter\.inputFingerprint/);
});

test("P12 clip uses resolve an overlay's requirement through its P06 option (F9)", () => {
  const overlay = {optionId: "option-1", beatId: "beat-1", selectedCandidateId: "candidate-1"};
  // Without the option set the overlay has no requirement and must fail closed.
  assert.throws(() => buildP12ClipUseRecords({allocation: {beats: []}, overlays: {overlays: [overlay]}, census: {allocations: []}, selectedAssets: {assets: []}, checks: [], candidates: [], sourceMaterializations: [], opportunities: []}), /missing candidateId or requirementId/);
  // With it, the join reaches the rights/materialization lookup instead of failing on the missing requirement.
  assert.throws(() => buildP12ClipUseRecords({allocation: {beats: []}, overlays: {overlays: [overlay]}, census: {allocations: []}, selectedAssets: {assets: []}, checks: [], candidates: [], sourceMaterializations: [], opportunities: [], overlayOptions: [{optionId: "option-1", requirementId: "requirement-1"}]}), /candidate-1\/requirement-1/);
});
