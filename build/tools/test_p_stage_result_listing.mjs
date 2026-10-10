// A malformed run folder (no stages/, e.g. a rehearsal's luna-routes.json written into a live channel) must not hide the
// real attempt results: on 2026-10-10 it made every P stage look like "exited without result" and parked EP001 at P00.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {listPipelineStageResults} from "./lib/p_pipeline_supervisor.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "p-stage-result-listing-"));
try {
  const runs = path.join(root, "build/runtime/pipeline/EP900/runs");
  const result = path.join(runs, "run-v1-aaaa/stages/P00/attempts/one/result.json");
  fs.mkdirSync(path.dirname(result), {recursive: true});
  fs.writeFileSync(result, "{}");
  fs.mkdirSync(path.join(runs, "rehearsal-p01"), {recursive: true});
  fs.writeFileSync(path.join(runs, "rehearsal-p01/luna-routes.json"), "{}");
  fs.mkdirSync(path.join(runs, "run-v1-bbbb/stages/P01"), {recursive: true});
  assert.deepEqual(listPipelineStageResults({root, episode: "EP900"}), [result], "malformed run and stage folders are skipped, not fatal");
  assert.deepEqual(listPipelineStageResults({root, episode: "EP901"}), [], "a missing episode lists nothing");
  console.log("test_p_stage_result_listing: PASS");
} finally {
  fs.rmSync(root, {recursive: true, force: true});
}
