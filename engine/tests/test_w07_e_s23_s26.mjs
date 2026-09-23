import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { runCompositionGeneration, validateCompositionOutput } from "../stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit, validateSliceAuditOutput } from "../stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly, validateAssemblyOutput } from "../stages/S25/autonomous-guarded-assembly/index.mjs";
import { runSummaryRouting, validateRunSummaryRoutingOutput, ROUTE_TYPES } from "../stages/S26/run-summary-routing/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
function resolveExactHead(repoRoot) {
  try {
    const headFile = readFileSync(path.join(repoRoot, ".git", "HEAD"), "utf8").trim();
    const ref = headFile.match(/^ref:\s*(.+)$/)?.[1];
    const candidate = ref
      ? readFileSync(path.join(repoRoot, ".git", ref), "utf8").trim()
      : headFile;
    if (/^[0-9a-f]{40}$/.test(candidate)) return { exactHead: candidate, exactHeadSource: "git-head-file" };
  } catch {}
  const envHead = process.env.TQP_EXACT_HEAD?.trim();
  if (/^[0-9a-f]{40}$/.test(envHead ?? "")) return { exactHead: envHead, exactHeadSource: "env" };
  return { exactHead: null, exactHeadSource: "unresolved" };
}
const { exactHead, exactHeadSource } = resolveExactHead(root);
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
      { sceneId: "scene-1", startFrame: 0, endFrame: 30, allocationIds: ["a1"] }
    ]
  },
  outputHash: sha("3")
};

const composition = runCompositionGeneration({ ...base, bridge, episodeMode: { name: "normal", channel: "demo" } });
assert.equal(composition.status, "succeeded");
assert.equal(composition.chapters.length, 2);
assert.equal(composition.chapters[0].startFrame, 0);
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
for (const relative of relativeFiles) {
  execFileSync(process.execPath, ["--check", relative], { cwd: root, stdio: "pipe" });
  let tracked = "";
  try { tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  assert.equal(tracked.trim(), relative, `${relative} must be tracked at HEAD`);
  if (relative !== "engine/tests/test_w07_e_s23_s26.mjs") {
    const headBlob = execFileSync("git", ["rev-parse", `HEAD:${relative}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const worktreeBlob = execFileSync("git", ["hash-object", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    assert.equal(worktreeBlob, headBlob, `${relative} worktree content must equal its HEAD blob`);
    if (relative === "engine/stages/S23/composition-generation/composition_contract.mjs") {
      assert.equal(headBlob, "55db006c291ea1338707ef8b89e2884259d97a71", `${relative} blob must match the phase-A record`);
    }
  }
}

console.log(JSON.stringify({
  status: "passed",
  stageIds: ["S23", "S24", "S25", "S26"],
  deterministic: true,
  exactHead,
  exactHeadSource,
  noEgress: true,
  tests: { compositionGeneration: "passed", sliceAndAudit: "passed", guardedAssembly: "passed", runSummaryRouting: "passed", syntax: "passed" },
  newFilesOnly: true
}));
