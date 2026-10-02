import assert from "node:assert/strict";
import fs from "node:fs";
const report=JSON.parse(fs.readFileSync("build/qualification/gemini_25min_workload_v1.json","utf8"));
assert.equal(report.scenario.gemmaRequests,300); assert.equal(report.scenario.temporalClips,100); assert.equal(report.scenario.embeddingRequests,100);
assert.equal(report.lanes.gemmaSingleModel.aggregatePlanningCeilings.tpm,288800); assert.equal(report.lanes.flashLite.aggregatePlanningCeilings.tpm,4512500);
assert.equal(report.lanes.live.creditedIncrementalCapacity,0); assert.equal(report.measured.latencyMs,null);
console.log("test_gemini_workload: PASS");
