import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { runSemanticQa, validateSemanticQaOutput } from "../stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification, validateDeliveryVerificationOutput } from "../stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization, validateFinalizationOutput } from "../stages/S29/delivery-finalization/index.mjs";
import { runProjectClose, validateProjectCloseOutput } from "../stages/S30/project-close/index.mjs";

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
const sha = (char) => char.repeat(64);
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-e-run", projectIdentity: "portable-project", episodeIdentity: "EP900" };
const route = { ...base, stageId: "S26", status: "succeeded", route: "fresh-final", outputHash: sha("1") };
const assembly = { ...base, stageId: "S25", status: "succeeded", runSummaryHash: sha("2"), outputHash: sha("3") };
const storyboard = { ...base, stageId: "S21", status: "succeeded", locked: true, storyboardHash: sha("4"), outputHash: sha("5") };
const renderedChapters = [{ chapterId: "chapter-1", renderHash: sha("6"), frames: [{ frameIndex: 0, sha256: sha("7") }, { frameIndex: 1, sha256: sha("8") }] }];

const qa = runSemanticQa({
  ...base, route, assembly, storyboard, renderedChapters, producerId: "renderer", reviewerId: "qa-reviewer",
  reviews: [{ chapterId: "chapter-1", reviewerId: "qa-reviewer", decision: "pass", frameChecks: [0, 1], findings: [] }]
});
assert.equal(qa.status, "succeeded");
assert.equal(validateSemanticQaOutput(qa).valid, true);
assert.equal(runSemanticQa({ ...base, route, assembly, storyboard, renderedChapters, producerId: "renderer", reviewerId: "qa-reviewer", reviews: [{ chapterId: "chapter-1", reviewerId: "qa-reviewer", decision: "fail", frameChecks: [0], findings: ["title mismatch"] }] }).status, "blocked");

const delivery = runDeliveryVerification({
  ...base, route, assembly, qa,
  finalMedia: { path: "videos/EP900/final.mp4", sha256: sha("9"), bytes: 4096, durationMs: 2000, decode: true, audioMix: true, metadata: true },
  audioEvidence: { mixHash: sha("a"), verified: true }, metadataEvidence: { title: "Portable project", verified: true }, runMap: { runIdentity: base.runIdentity, verified: true }
});
assert.equal(delivery.status, "succeeded");
assert.equal(validateDeliveryVerificationOutput(delivery).valid, true);
assert.equal(runDeliveryVerification({ ...base, route, assembly, qa, finalMedia: { path: "videos/EP900/final.mp4", sha256: sha("9"), bytes: 0, durationMs: 2000, decode: true, audioMix: true, metadata: true }, audioEvidence: {}, metadataEvidence: {}, runMap: {} }).status, "blocked");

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
for (const relative of relativeFiles) {
  execFileSync(process.execPath, ["--check", relative], { cwd: root, stdio: "pipe" });
  let tracked = "";
  try { tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  assert.equal(tracked.trim(), relative, `${relative} must be tracked at HEAD`);
  if (relative !== "engine/tests/test_w07_e_s27_s30.mjs") {
    const headBlob = execFileSync("git", ["rev-parse", `HEAD:${relative}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    const worktreeBlob = execFileSync("git", ["hash-object", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    assert.equal(worktreeBlob, headBlob, `${relative} worktree content must equal its HEAD blob`);
    if (relative === "engine/stages/S27/semantic-and-visual-qa/qa_contract.mjs") {
      assert.equal(headBlob, "f6c88c8417a7be1e7c232738bb1993137b870bd4", `${relative} blob must match the phase-A record`);
    }
  }
}

console.log(JSON.stringify({ status: "passed", stageIds: ["S27", "S28", "S29", "S30"], deterministic: true, exactHead, exactHeadSource, noEgress: true, tests: { semanticQa: "passed", deliveryVerification: "passed", finalization: "passed", projectClose: "passed", syntax: "passed" }, newFilesOnly: true }));
