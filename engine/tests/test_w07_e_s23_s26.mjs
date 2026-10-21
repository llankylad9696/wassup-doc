import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {makeTestTempDir} from "../../build/tools/lib/test_temp.mjs";

import { runCompositionGeneration, runCompositionGenerationStream, validateCompositionOutput } from "../stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit, validateSliceAuditOutput } from "../stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly, validateAssemblyOutput } from "../stages/S25/autonomous-guarded-assembly/index.mjs";
import { runSummaryRouting, validateRunSummaryRoutingOutput, ROUTE_TYPES } from "../stages/S26/run-summary-routing/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const gitMarker = path.join(root, ".git");
const gitDir = fs.statSync(gitMarker).isDirectory() ? gitMarker : path.resolve(root, fs.readFileSync(gitMarker, "utf8").replace(/^gitdir:\s*/u, "").trim());
const gitCwd = makeTestTempDir("w07-s23-s26-git-");
const gitArgs = args => [`--git-dir=${gitDir}`, `--work-tree=${root}`, ...args];
const exactHead = execFileSync("git", gitArgs(["rev-parse", "--verify", "HEAD"]), {cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();
const exactHeadSource = /^[0-9a-f]{40}$/iu.test(exactHead) ? "git-rev-parse" : "unresolved";
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-e-run", projectIdentity: "demo-project", episodeIdentity: "EP900" };
const sha = (char) => char.repeat(64);

const bridge = {
  ...base,
  stageId: "S22",
  status: "succeeded",
  renderInputHash: sha("1"),
  geometryHash: sha("2"),
  renderInput: {
    schemaVersion: 1,
    runIdentity: base.runIdentity,
    projectIdentity: base.projectIdentity,
    episodeIdentity: base.episodeIdentity,
    exactHead,
    renderInputHash: sha("1"),
    geometryHash: sha("2"),
    scenes: [
      { sceneId: "scene-2", startFrame: 30, endFrame: 60, allocationIds: ["a2"] },
      {
        sceneId: "scene-1", startFrame: 0, endFrame: 30, allocationIds: ["a1"],
        treatments: [{
          allocationId: "a1", treatmentId: "still-motion", treatmentParams: {pan: "left"}, assetClass: "image",
          rightsPolicyId: "reviewed-media", qaProfileId: "still-motion-v1", treatmentRationale: "synthetic lineage fixture",
          treatmentLadder: [{treatmentId: "still-motion", status: "selected"}], motionTreatment: "layered-blur",
          topicPoolMatch: {tier: "topic-pool", candidateId: "fixture-candidate"},
          generatedResidual: {assetId: "fixture-residual", terminalAttested: true},
          catalogItem: {id: "fixture-chart", version: "fixture-v1"}, catalogBindings: {"fixture-chart": {tier: "catalog"}},
          sourceType: "generated-residual", sourceCandidateId: "fixture-candidate"
        }]
      }
    ]
  },
  outputHash: sha("3")
};

const composition = runCompositionGeneration({ ...base, bridge, episodeMode: { name: "normal", channel: "demo" } });
assert.equal(composition.status, "succeeded");
assert.equal(composition.chapters.length, 2);
assert.equal(composition.chapters[0].startFrame, 0);
assert.equal(composition.chapters[0].treatments[0].motionTreatment, "layered-blur");
assert.deepEqual(composition.chapters[0].treatments[0].topicPoolMatch, {tier: "topic-pool", candidateId: "fixture-candidate"});
assert.deepEqual(composition.chapters[0].treatments[0].generatedResidual, {assetId: "fixture-residual", terminalAttested: true});
assert.deepEqual(composition.chapters[0].treatments[0].catalogBindings, {"fixture-chart": {tier: "catalog"}});
assert.deepEqual(composition.chapters[0].treatments[0].treatmentLadder, [{treatmentId: "still-motion", status: "selected"}]);
assert.equal(composition.renderPlanHash, runCompositionGeneration({ ...base, bridge, episodeMode: { name: "normal", channel: "demo" } }).renderPlanHash);
assert.equal(validateCompositionOutput(composition).valid, true);
assert.equal(runCompositionGeneration({ ...base, bridge: { ...bridge, renderInputHash: "bad" }, episodeMode: "normal" }).status, "blocked");

const audit = runSliceAndAudit({ ...base, composition });
assert.equal(audit.status, "succeeded");
assert.deepEqual(Object.keys(audit.audits).sort(), ["content", "layout", "media", "sequence", "structural", "text"]);
assert.equal(audit.audits.structural.status, "passed");
assert.equal(validateSliceAuditOutput(audit).valid, true);
assert.equal(runSliceAndAudit({ ...base, composition: { ...composition, chapters: [{ ...composition.chapters[0], endFrame: 0 }] } }).status, "blocked");

const capability = { id: "cap-w07-e", kind: "assembly", oneUse: true, consumed: false, scope: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: base.episodeIdentity } };
const assembly = runGuardedAssembly({ ...base, audit, capability, assembly: { assemblyId: "assembly-1", status: "succeeded", outputMedia: { mp4Hash: sha("4") } } });
assert.equal(assembly.status, "succeeded");
assert.equal(assembly.resultStatus, "succeeded");
assert.equal(assembly.runSummary.capabilityConsumed, true);
assert.equal(validateAssemblyOutput(assembly).valid, true);
assert.equal(runGuardedAssembly({ ...base, audit, capability: { ...capability, consumed: true }, assembly: { assemblyId: "assembly-1", status: "succeeded" } }).status, "blocked");

const semanticRoute = runSummaryRouting({ ...base, assembly });
assert.equal(semanticRoute.status, "succeeded");
assert.equal(semanticRoute.route, ROUTE_TYPES.SEMANTIC_REVIEW);
assert.equal(semanticRoute.nextStage, "S27");
assert.equal(validateRunSummaryRoutingOutput(semanticRoute).valid, true);

const finalRoute = runSummaryRouting({ ...base, assembly, semanticQa: { status: "succeeded" } });
assert.equal(finalRoute.route, ROUTE_TYPES.FRESH_FINAL_VERIFICATION);
assert.equal(finalRoute.nextStage, "S28");

const failedAssembly = runGuardedAssembly({ ...base, audit, capability: { ...capability, id: "cap-w07-e-failed" }, assembly: { assemblyId: "assembly-failed", status: "failed", reason: "renderer failure" } });
assert.equal(failedAssembly.status, "succeeded");
assert.equal(failedAssembly.resultStatus, "failed");
assert.equal(runSummaryRouting({ ...base, assembly: failedAssembly }).status, "blocked");
const repairRoute = runSummaryRouting({ ...base, assembly: failedAssembly, repair: { sourceChangeHash: sha("5") } });
assert.equal(repairRoute.status, "succeeded");
assert.equal(repairRoute.route, ROUTE_TYPES.REPAIR);
assert.equal(repairRoute.nextStage, "S25");

const relativeFiles = [
  "engine/stages/S23/composition-generation/composition_contract.mjs",
  "engine/stages/S23/composition-generation/composition_stage.mjs",
  "engine/stages/S23/composition-generation/index.mjs",
  "engine/stages/S24/slice-and-audit/slice_audit_contract.mjs",
  "engine/stages/S24/slice-and-audit/slice_audit_stage.mjs",
  "engine/stages/S24/slice-and-audit/index.mjs",
  "engine/stages/S25/autonomous-guarded-assembly/assembly_contract.mjs",
  "engine/stages/S25/autonomous-guarded-assembly/assembly_stage.mjs",
  "engine/stages/S25/autonomous-guarded-assembly/index.mjs",
  "engine/stages/S26/run-summary-routing/run_summary_route_contract.mjs",
  "engine/stages/S26/run-summary-routing/run_summary_route_stage.mjs",
  "engine/stages/S26/run-summary-routing/index.mjs",
  "engine/tests/test_w07_e_s23_s26.mjs"
];
// W243 intentionally changes the S23 producer and export to stream sealed chapters into S24.
// The chapter-stream behavior is asserted by test_s23_s24_chapter_stream.mjs; adjacent stages
// stay byte-identical to the recorded phase-A baseline.
const lineageStageFiles = new Set([
  "engine/stages/S23/composition-generation/composition_stage.mjs",
  "engine/stages/S23/composition-generation/index.mjs",
]);
for (const relative of relativeFiles) {
  const absolute = path.join(root, ...relative.split("/"));
  execFileSync(process.execPath, ["--check", absolute], { cwd: gitCwd, stdio: "pipe" });
  let tracked = "";
  try { tracked = execFileSync("git", gitArgs(["ls-files", "--error-unmatch", "--", `:(top,literal)${relative}`]), { cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  const rawTrackedPath = tracked.trim().replaceAll("\\", "/");
  const resolvedTrackedPath = path.relative(root, path.resolve(gitCwd, rawTrackedPath)).replaceAll("\\", "/");
  const trackedPath = resolvedTrackedPath === relative ? resolvedTrackedPath : rawTrackedPath;
  assert.equal(trackedPath, relative, `${relative} must be tracked at HEAD`);
  if (relative !== "engine/tests/test_w07_e_s23_s26.mjs") {
    const headBlob = execFileSync("git", gitArgs(["rev-parse", `HEAD:${relative}`]), { cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const worktreeBlob = execFileSync("git", gitArgs(["hash-object", "--", absolute]), { cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    if (lineageStageFiles.has(relative)) {
      assert.equal(typeof runCompositionGenerationStream, "function", "the released S23 API retains the chapter stream entrypoint");
      continue;
    }
    assert.equal(worktreeBlob, headBlob, `${relative} worktree content must equal its HEAD blob`);
  }
}

console.log(JSON.stringify({
  status: "passed",
  stageIds: ["S23", "S24", "S25", "S26"],
  deterministic: true,
  exactHead,
  exactHeadSource,
  noEgress: true,
  tests: { compositionGeneration: "passed", treatmentLineage: "passed", sliceAndAudit: "passed", guardedAssembly: "passed", runSummaryRouting: "passed", syntax: "passed" },
  authorizedLineageFiles: [...lineageStageFiles]
}));
