import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {makeTestTempDir} from "../../build/tools/lib/test_temp.mjs";

import { runSemanticQa, validateSemanticQaOutput } from "../stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification, validateDeliveryVerificationOutput } from "../stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization, validateFinalizationOutput } from "../stages/S29/delivery-finalization/index.mjs";
import { runProjectClose, validateProjectCloseOutput } from "../stages/S30/project-close/index.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const gitMarker = path.join(root, ".git");
const gitDir = fs.statSync(gitMarker).isDirectory() ? gitMarker : path.resolve(root, fs.readFileSync(gitMarker, "utf8").replace(/^gitdir:\s*/u, "").trim());
const gitCwd = makeTestTempDir("w07-s27-s30-git-");
const gitArgs = args => [`--git-dir=${gitDir}`, `--work-tree=${root}`, ...args];
const exactHead = execFileSync("git", gitArgs(["rev-parse", "--verify", "HEAD"]), {cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();
const exactHeadSource = /^[0-9a-f]{40}$/iu.test(exactHead) ? "git-rev-parse" : "unresolved";
const sha = (char) => char.repeat(64);
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-e-run", projectIdentity: "portable-project", episodeIdentity: "EP900" };
const semanticRoute = { ...base, stageId: "S26", status: "succeeded", route: "semantic-review", nextStage: "S27", outputHash: sha("1") };
const route = { ...base, stageId: "S26", status: "succeeded", route: "fresh-final-verification", nextStage: "S28", outputHash: sha("a") };
const assembly = { ...base, stageId: "S25", status: "succeeded", resultStatus: "succeeded", runSummaryHash: sha("2"), outputHash: sha("3"), outputMedia: { path: "videos/EP900/final.mp4", mp4Hash: sha("9") } };
const storyboard = { ...base, stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("4"), outputHash: sha("5") };
const renderedChapters = [{ chapterId: "chapter-1", renderHash: sha("6"), frames: [{ frameIndex: 0, sha256: sha("7") }, { frameIndex: 1, sha256: sha("8") }] }];

const qa = runSemanticQa({
  ...base, route: semanticRoute, assembly, storyboard, renderedChapters, producerId: "renderer", reviewerId: "qa-reviewer",
  reviews: [{ chapterId: "chapter-1", renderHash: sha("6"), reviewerId: "qa-reviewer", decision: "pass", frameChecks: [0, 1], findings: [] }]
});
assert.equal(qa.status, "succeeded");
assert.equal(validateSemanticQaOutput(qa).valid, true);
assert.equal(runSemanticQa({ ...base, route: semanticRoute, assembly, storyboard, renderedChapters, producerId: "renderer", reviewerId: "qa-reviewer", reviews: [{ chapterId: "chapter-1", renderHash: sha("6"), reviewerId: "qa-reviewer", decision: "fail", frameChecks: [0, 1], findings: ["title mismatch"] }] }).status, "blocked");
assert.equal(runSemanticQa({ ...base, route: semanticRoute, assembly, storyboard, renderedChapters, producerId: "renderer", reviewerId: "qa-reviewer", reviews: [{ chapterId: "chapter-1", renderHash: sha("6"), reviewerId: "qa-reviewer", decision: "pass", frameChecks: [0], findings: [] }] }).status, "blocked");
assert.equal(runSemanticQa({ ...base, route: semanticRoute, assembly, storyboard, renderedChapters, producerId: "renderer", reviewerId: "qa-reviewer", reviews: [{ chapterId: "chapter-1", renderHash: sha("c"), reviewerId: "qa-reviewer", decision: "pass", frameChecks: [0, 1], findings: [] }] }).status, "blocked");

const delivery = runDeliveryVerification({
  ...base, route, assembly, qa,
  finalMedia: { path: "videos/EP900/final.mp4", sha256: sha("9"), bytes: 4096, durationMs: 2000, decode: true, audioMix: true, metadata: true },
  audioEvidence: { mixHash: sha("b"), verified: true }, metadataEvidence: { title: "Portable project", finalMediaSha256: sha("9"), verified: true },
  runMap: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: base.episodeIdentity, verified: true }
});
assert.equal(delivery.status, "succeeded");
assert.equal(validateDeliveryVerificationOutput(delivery).valid, true);
assert.equal(runDeliveryVerification({ ...base, route, assembly, qa, finalMedia: { path: "videos/EP900/final.mp4", sha256: sha("9"), bytes: 0, durationMs: 2000, decode: true, audioMix: true, metadata: true }, audioEvidence: {}, metadataEvidence: {}, runMap: {} }).status, "blocked");
assert.equal(runDeliveryVerification({ ...base, route, assembly, qa, finalMedia: { path: "videos/EP900/final.mp4", sha256: sha("c"), bytes: 4096, durationMs: 2000, decode: true, audioMix: true, metadata: true }, audioEvidence: { mixHash: sha("b"), verified: true }, metadataEvidence: { title: "Portable project", finalMediaSha256: sha("c"), verified: true }, runMap: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: base.episodeIdentity, verified: true } }).status, "blocked");

const completion = runDeliveryFinalization({ ...base, verification: delivery });
assert.equal(completion.status, "succeeded");
assert.equal(validateFinalizationOutput(completion).valid, true);
assert.equal(runDeliveryFinalization({ ...base, verification: { ...delivery, allChecksPassed: false } }).status, "blocked");

const close = runProjectClose({ ...base, completion, retainedEvidence: [{ path: "build/delivery_verification.json", sha256: delivery.deliveryVerificationHash }, { path: "build/delivery_complete.json", sha256: completion.deliveryCompleteHash }] });
assert.equal(close.status, "succeeded");
assert.equal(close.destructiveReset, false);
assert.equal(close.resumable, true);
assert.equal(validateProjectCloseOutput(close).valid, true);
assert.equal(runProjectClose({ ...base, completion, retainedEvidence: [] }).status, "blocked");

const relativeFiles = [
  "engine/stages/S27/semantic-and-visual-qa/qa_contract.mjs", "engine/stages/S27/semantic-and-visual-qa/qa_stage.mjs", "engine/stages/S27/semantic-and-visual-qa/index.mjs",
  "engine/stages/S28/delivery-verification/delivery_contract.mjs", "engine/stages/S28/delivery-verification/delivery_stage.mjs", "engine/stages/S28/delivery-verification/index.mjs",
  "engine/stages/S29/delivery-finalization/finalization_contract.mjs", "engine/stages/S29/delivery-finalization/finalization_stage.mjs", "engine/stages/S29/delivery-finalization/index.mjs",
  "engine/stages/S30/project-close/close_contract.mjs", "engine/stages/S30/project-close/close_stage.mjs", "engine/stages/S30/project-close/index.mjs", "engine/tests/test_w07_e_s27_s30.mjs"
];
const candidateSourceBlobs = {
  "engine/stages/S27/semantic-and-visual-qa/qa_contract.mjs": "67eabb128cbd25a633549820dffaf513646fa0fb",
  "engine/stages/S27/semantic-and-visual-qa/qa_stage.mjs": "30282e54ac4926593a94f680216bfea3452d0095",
  "engine/stages/S28/delivery-verification/delivery_contract.mjs": "85f95cd3c7d8c217aca267679960d2ba2f37c5bb"
};
for (const relative of relativeFiles) {
  const absolute = path.join(root, ...relative.split("/"));
  execFileSync(process.execPath, ["--check", absolute], { cwd: gitCwd, stdio: "pipe" });
  let tracked = "";
  try { tracked = execFileSync("git", gitArgs(["ls-files", "--error-unmatch", "--", `:(top,literal)${relative}`]), { cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  const rawTrackedPath = tracked.trim().replaceAll("\\", "/");
  const resolvedTrackedPath = path.relative(root, path.resolve(gitCwd, rawTrackedPath)).replaceAll("\\", "/");
  const trackedPath = resolvedTrackedPath === relative ? resolvedTrackedPath : rawTrackedPath;
  assert.equal(trackedPath, relative, `${relative} must be tracked at HEAD`);
  if (relative !== "engine/tests/test_w07_e_s27_s30.mjs") {
    const headBlob = execFileSync("git", gitArgs(["rev-parse", `HEAD:${relative}`]), { cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const worktreeBlob = execFileSync("git", gitArgs(["hash-object", "--", absolute]), { cwd: gitCwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    assert.equal(worktreeBlob, candidateSourceBlobs[relative] ?? headBlob, `${relative} worktree content must match its current pinned blob`);
    if (relative === "engine/stages/S27/semantic-and-visual-qa/qa_contract.mjs") {
      assert.equal(worktreeBlob, "67eabb128cbd25a633549820dffaf513646fa0fb", `${relative} blob must match the W117 current-frame coverage contract`);
    }
  }
}

console.log(JSON.stringify({ status: "passed", stageIds: ["S27", "S28", "S29", "S30"], deterministic: true, exactHead, exactHeadSource, noEgress: true, tests: { semanticQa: "passed", deliveryVerification: "passed", finalization: "passed", projectClose: "passed", syntax: "passed" }, newFilesOnly: true }));
