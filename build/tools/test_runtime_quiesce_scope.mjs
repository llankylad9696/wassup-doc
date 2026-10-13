import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {makeTestTempDir} from "./lib/test_temp.mjs";
import {ensureRuntimeIgnored, quiesceRuntimeState} from "./lib/channel_runtime_state.mjs";

// Ship 110 adoption: listing every ignored runtime file (a channel's provider page cache) overflowed spawnSync with
// ENOBUFS and rolled the adoption back. With an incoming release only runtime paths overlapping its tree are collected.
const root = makeTestTempDir("tqp-quiesce-scope-");
const git = (...args) => {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", shell: false, windowsHide: true});
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};
const write = (relative, text) => { fs.mkdirSync(path.dirname(path.join(root, relative)), {recursive: true}); fs.writeFileSync(path.join(root, relative), text); };
git("init", "-q", "-b", "main");
git("config", "user.email", "fixture@example.invalid");
git("config", "user.name", "fixture");
write("build/config/engine_tree_policy.json", JSON.stringify({schemaVersion: 1, channelOwnedPaths: [], runtimeStatePaths: ["build/runtime/**", "state/**"], releaseArtifactPaths: []}));
git("add", "-A");
git("commit", "-q", "-m", "base");
git("checkout", "-q", "-b", "incoming");
write("state/shared/seed.json", "{\"from\":\"release\"}");
write("state/blocker/inner.json", "{}");
git("add", "-f", "state");
git("commit", "-q", "-m", "incoming");
const incoming = git("rev-parse", "HEAD");
git("checkout", "-q", "main");
ensureRuntimeIgnored(root);
for (let index = 0; index < 300; index += 1) write(`build/runtime/provider_pages/page-${index}.json`, "{}");
write("state/shared/seed.json", "{\"from\":\"channel\"}");
write("state/blocker", "a file where the release puts a directory");
write("state/unrelated/local.json", "{}");

const snapshot = quiesceRuntimeState(root, {incomingRef: incoming});
try {
  assert.deepEqual([...snapshot.changedUntracked].sort(), ["state/blocker", "state/shared/seed.json"], "only runtime paths overlapping the incoming release are moved aside");
  assert.equal(fs.existsSync(path.join(root, "state/shared/seed.json")), false);
  assert.equal(fs.readdirSync(path.join(root, "build/runtime/provider_pages")).length, 300, "non-overlapping runtime state is never enumerated or moved");
  assert.equal(fs.existsSync(path.join(root, "state/unrelated/local.json")), true);
} finally { snapshot.restore(); }
assert.equal(fs.readFileSync(path.join(root, "state/shared/seed.json"), "utf8"), "{\"from\":\"channel\"}", "restore returns the channel's runtime copy");
assert.equal(fs.readFileSync(path.join(root, "state/blocker"), "utf8"), "a file where the release puts a directory");
process.stdout.write("runtime quiesce scope: ok\n");
