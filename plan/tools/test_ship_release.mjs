import assert from "node:assert/strict";
import fs from "node:fs";
import {spawnSync} from "node:child_process";

const source = fs.readFileSync("plan/tools/ship_release.sh", "utf8");
assert.match(source, /set -euo pipefail/, "all ship pipelines propagate the producer status");
assert.ok(source.indexOf('say "ship preflight"') < source.indexOf('say "preship check"'), "preflight runs before preship and release work");
assert.match(source, /node "\$root\/build\/tools\/ship_preflight\.mjs"[\s\S]*--episode "\$episode"/);
assert.match(source, /channel_sync\.mjs[\s\S]*\| tail -1/, "sync output remains concise");
assert.match(source, /if \(cd "\$rel" && node build\/tools\/channel_sync\.mjs[\s\S]*\| tail -1; then/, "pipefail keeps channel sync failures fatal through tail");
assert.ok(source.indexOf('npm.cmd run history:invalidate') < source.lastIndexOf('if [ "$restart" = 1 ]'), "optional invalidation precedes watcher restart");
assert.match(source, /S12 invalidation FAILED[\s\S]*autopilot remains stopped/);

const pipe = spawnSync("bash", ["-c", "set -euo pipefail; (exit 19) | tail -1"], {encoding: "utf8", windowsHide: true, shell: false});
assert.equal(pipe.status, 19, "a failing command behind tail keeps its exit status");

console.log("ship release shell: PASS (pipefail, preflight ordering, S12 invalidation ordering)");
