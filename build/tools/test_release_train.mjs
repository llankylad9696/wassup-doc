// W611: a ship is refused while dispatched lane work is uncollected unless a live-blocker hotfix reason is stated.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {uncollectedLanes, releaseTrainDecision} from "./lib/release_train.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("release-train-");
try {
  for (const id of ["W701", "W702", "W703"]) { fs.mkdirSync(path.join(root, ".worktrees", id), {recursive: true}); fs.mkdirSync(path.join(root, "plan", "orders", id), {recursive: true}); }
  fs.mkdirSync(path.join(root, ".worktrees", "ENG-rel"), {recursive: true});
  fs.writeFileSync(path.join(root, "plan", "orders", "W703", "COLLECTED"), "integrated in abc1234\n");
  const changed = {W701: 0, W702: 2, W703: 5, "ENG-rel": 9};
  const lanes = uncollectedLanes(root, {changes: dir => changed[path.basename(dir)]});
  assert.deepEqual(lanes, [{lane: "W702", reason: "2 uncommitted change(s)"}], "a dirty lane checkout without a COLLECTED marker is uncollected; collected lanes and release worktrees are ignored");
  const refused = releaseTrainDecision({lanes});
  assert.equal(refused.ok, false, "W611 refuses a ship that leaves lane work uncollected");
  assert.match(refused.message, /W702/);
  assert.equal(releaseTrainDecision({lanes, hotfixReason: "fix"}).ok, false, "a token reason is not a live blocker");
  assert.equal(releaseTrainDecision({lanes, hotfixReason: "P05 stage failing on every pair; production stopped"}).mode, "hotfix");
  assert.deepEqual(releaseTrainDecision({lanes: []}), {ok: true, mode: "batched"});
  console.log("test_release_train: PASS");
} finally { removeTempDirSafe(root); }
