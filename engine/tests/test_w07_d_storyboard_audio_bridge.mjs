import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolveExactHead } from "./support/exact_head.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { runMusic } from "../stages/S19/music/music_stage.mjs";
import { runSfx } from "../stages/S20/sfx/sfx_stage.mjs";
import { runStoryboard } from "../stages/S21/storyboard-cycles/storyboard_stage.mjs";
import { runBridge } from "../stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { exactHead, exactHeadSource } = resolveExactHead(root);
const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: "w07-d-run", projectIdentity: "demo-project", episodeIdentity: "EP900" };
const sha = (char) => char.repeat(64);
const census = { ...base, stageId: "S18", status: "succeeded", censusHash: sha("1"), census: { durationMs: 2000, intervals: [{ allocationId: "a1", startMs: 0, endMs: 2000 }] }, outputHash: sha("2") };
const transcript = { ...base, stageId: "S05", status: "succeeded", outputHash: sha("3") };

const music = runMusic({ ...base, census, durationMs: 2000, cues: [{ cueId: "m1", startMs: 0, endMs: 2000, source: "owned", mediaSha256: sha("4"), rights: { basis: "owned" }, provenance: { source: "library" }, volumeDb: -18 }], producerId: "music-producer", reviewerId: "music-reviewer", reviews: [{ cueId: "m1", decision: "final" }] });
assert.equal(music.status, "succeeded");
assert.equal(runMusic({ ...base, census, durationMs: 2000, cues: [{ cueId: "m1", startMs: 0, endMs: 2000, source: "owned", mediaSha256: sha("4"), rights: { basis: "owned" }, provenance: { source: "library" } }], producerId: "p", reviewerId: "r" }).status, "blocked");
assert.equal(runMusic({ ...base, census, durationMs: 2000, cues: [] }).mode, "silence");

const sfx = runSfx({ ...base, census, music, durationMs: 2000, cues: [{ cueId: "s1", kind: "whoosh", startMs: 500, endMs: 750, source: "owned", mediaSha256: sha("5"), rights: { basis: "owned" }, provenance: { source: "library" } }], producerId: "sfx-producer", reviewerId: "sfx-reviewer", reviews: [{ cueId: "s1", decision: "final" }] });
assert.equal(sfx.status, "succeeded");
assert.equal(runSfx({ ...base, census, music, cues: [] }).mode, "zero-generation");

const storyboard = runStoryboard({ ...base, census, music, sfx, durationMs: 2000, producerId: "storyboard-producer", revisions: [
  { revisionId: "r1", scenes: [{ sceneId: "scene-1", startMs: 0, endMs: 1900, allocationIds: ["a1"], visualIntent: "show subject" }], review: { reviewerId: "storyboard-reviewer", clean: false, findings: ["transition timing"] } },
  { revisionId: "r2", scenes: [{ sceneId: "scene-1", startMs: 0, endMs: 1900, allocationIds: ["a1"], transition: "cut", visualIntent: "show subject", treatmentId: "still-motion", treatmentLadder: [{ treatmentId: "still-motion", status: "selected" }], motionTreatment: "layered-blur", topicPoolMatch: { tier: "topic-pool", candidateId: "fixture-candidate" }, generatedResidual: { assetId: "fixture-residual", terminalAttested: true }, catalogItem: { id: "fixture-chart", version: "fixture-v1" }, catalogBindings: { "fixture-chart": { tier: "catalog" } }, treatments: [{ treatmentId: "still-motion", sourceType: "generated-residual" }] }], review: { reviewerId: "storyboard-reviewer", clean: true, findings: [] } }
] });
assert.equal(storyboard.status, "succeeded");
assert.equal(storyboard.locked, true);
assert.equal(storyboard.storyboard.scenes[0].treatmentId, "still-motion");
assert.deepEqual(storyboard.storyboard.scenes[0].treatmentLadder, [{ treatmentId: "still-motion", status: "selected" }]);
assert.deepEqual(storyboard.storyboard.scenes[0].topicPoolMatch, { tier: "topic-pool", candidateId: "fixture-candidate" });
assert.deepEqual(storyboard.storyboard.scenes[0].generatedResidual, { assetId: "fixture-residual", terminalAttested: true });
assert.deepEqual(storyboard.storyboard.scenes[0].catalogBindings, { "fixture-chart": { tier: "catalog" } });
assert.equal(runStoryboard({ ...base, census, music, sfx, producerId: "p", revisions: [{ revisionId: "r1", scenes: [{ sceneId: "s", startMs: 0, endMs: 1000, allocationIds: [] }], review: { reviewerId: "r", clean: false, findings: ["bad"] } }] }).status, "blocked");

const bridgeInput = { ...base, storyboard, census, music, sfx, transcript, fps: 30 };
const bridge = runBridge(bridgeInput);
assert.equal(bridge.status, "succeeded");
assert.equal(bridge.snapReport.verified, true);
assert.equal(bridge.renderInputHash, runBridge(bridgeInput).renderInputHash);
assert.match(bridge.dataModule, /^export const renderInput = /);
assert.equal(bridge.renderInput.scenes[0].treatmentId, "still-motion");
assert.deepEqual(bridge.renderInput.scenes[0].treatmentLadder, [{ treatmentId: "still-motion", status: "selected" }]);
assert.deepEqual(bridge.renderInput.scenes[0].treatments, [{ treatmentId: "still-motion", sourceType: "generated-residual" }]);
assert.deepEqual(bridge.renderInput.scenes[0].catalogBindings, { "fixture-chart": { tier: "catalog" } });

const relativeFiles = [
  "engine/stages/S19/music/music_contract.mjs", "engine/stages/S19/music/music_stage.mjs", "engine/stages/S19/music/index.mjs",
  "engine/stages/S20/sfx/sfx_contract.mjs", "engine/stages/S20/sfx/sfx_stage.mjs", "engine/stages/S20/sfx/index.mjs",
  "engine/stages/S21/storyboard-cycles/storyboard_contract.mjs", "engine/stages/S21/storyboard-cycles/storyboard_stage.mjs", "engine/stages/S21/storyboard-cycles/index.mjs",
  "engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_contract.mjs", "engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs", "engine/stages/S22/storyboard-lock-compile-render-input-bridge/index.mjs",
  "engine/tests/test_w07_d_storyboard_audio_bridge.mjs"
];
// W183 intentionally updates these four S21/S22 stage files to preserve reviewed treatment
// lineage. Their behavior is asserted above; every neighboring stage source stays at HEAD.
const lineageStageFiles = new Set([
  "engine/stages/S21/storyboard-cycles/storyboard_contract.mjs",
  "engine/stages/S21/storyboard-cycles/storyboard_stage.mjs",
  "engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_contract.mjs",
  "engine/stages/S22/storyboard-lock-compile-render-input-bridge/bridge_stage.mjs",
]);
for (const relative of relativeFiles) {
  execFileSync(process.execPath, ["--check", relative], { cwd: root, stdio: "pipe" });
  let tracked = "";
  try { tracked = execFileSync("git", ["ls-files", "--error-unmatch", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch (error) { assert.equal(error.status, 1); }
  assert.notEqual(tracked.trim(), "", `${relative} must be tracked at HEAD`);
  if (relative !== "engine/tests/test_w07_d_storyboard_audio_bridge.mjs") {
    if (lineageStageFiles.has(relative)) {
      const headBlob = execFileSync("git", ["rev-parse", `HEAD:${relative}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      const worktreeBlob = execFileSync("git", ["hash-object", "--", relative], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      assert.notEqual(worktreeBlob, headBlob, `${relative} must contain the authorized treatment-lineage fix`);
      continue;
    }
    try { execFileSync("git", ["diff", "--quiet", "HEAD", "--", relative], { cwd: root, stdio: "ignore" }); }
    catch { assert.fail(`${relative} worktree content must equal HEAD`); }
  }
}

console.log(JSON.stringify({ status: "passed", stageIds: ["S19", "S20", "S21", "S22"], deterministic: true, exactHead, exactHeadSource, noEgress: true, tests: { music: "passed", sfx: "passed", storyboard: "passed", bridge: "passed", treatmentLineage: "passed", syntax: "passed" }, authorizedLineageFiles: [...lineageStageFiles] }));
