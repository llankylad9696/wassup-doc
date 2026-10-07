import assert from "node:assert/strict";
import fs from "node:fs";
import {spawnSync} from "node:child_process";

const source = fs.readFileSync("plan/tools/ship_release.sh", "utf8");
assert.match(source, /set -euo pipefail/, "all ship pipelines propagate the producer status");
assert.ok(source.indexOf('say "ship preflight"') < source.indexOf('say "preship check"'), "preflight runs before preship and release work");
assert.match(source, /node "\$root\/build\/tools\/ship_preflight\.mjs"[\s\S]*--episode "\$episode"/);
assert.match(source, /row=channelBySlug\(readRegistry\(engineRoot\),slug\)/, "channel root comes from the canonical engine registry");
assert.match(source, /resolveQualificationTarget\(\{engineRoot,targetRoot:row\.root,targetSlug:slug,targetEpisode:episode\}\)\.root/, "canonical qualification target resolution verifies the registered channel row");
assert.match(source, /--engine-root "\$root" --source-root "\$root"[\s\S]*--target-root "\$channel"/);
assert.match(source, /\(cd "\$rel" && node build\/tools\/export_provider_qualification\.mjs[\s\S]*--output build\/audit\/provider_qualification_release\.json\)/, "export writes the frozen projection inside the release checkout");
assert.match(source, /readQualificationPredecessor[\s\S]*qualification lineage unavailable; authenticated migration is required before release\/export/);
assert.doesNotMatch(source, /--predecessor "\$channel\/build\/runtime\/engine_release_adoption\.json"/, "mutable adoption JSON is not passed as predecessor authority");
assert.match(source, /engine_release\.mjs --episode "\$episode" --engine-root "\$root" --target-root "\$channel"/);
assert.match(source, /channel_sync\.mjs[\s\S]*\| tail -1/, "sync output remains concise");
assert.match(source, /if \(cd "\$rel" && node build\/tools\/channel_sync\.mjs[\s\S]*\| tail -1; then/, "pipefail keeps channel sync failures fatal through tail");
assert.ok(source.indexOf('npm.cmd run history:invalidate') < source.lastIndexOf('if [ "$restart" = 1 ]'), "optional invalidation precedes watcher restart");
assert.match(source, /S12 invalidation FAILED[\s\S]*autopilot remains stopped/);
assert.match(source, /git -C "\$rel" add -f -- "\$projection_path" "\$release_path"/);
assert.match(source, /staged_paths=.*git -C "\$rel" diff --cached --name-only/);
assert.match(source, /expected_paths=.*\$projection_path.*\$release_path/);
assert.match(source, /verify_release_tag[\s\S]*qualificationProjectionDigest/);
assert.ok(source.indexOf("verify_projection_bytes") < source.indexOf('git -C "$root" tag -a'), "exact projection bytes are checked before tag creation");
assert.ok(source.indexOf("verify_release_tag") < source.indexOf('say "stopping autopilot'), "release reuse is verified before channel sync");
assert.match(source, /build\/audit\/provider_qualification_release\.json[\s\S]*--\s*"\$projection_path"\s+"\$release_path"/);

const pipe = spawnSync("bash", ["-c", "set -euo pipefail; (exit 19) | tail -1"], {encoding: "utf8", windowsHide: true, shell: false});
assert.equal(pipe.status, 19, "a failing command behind tail keeps its exit status");

console.log("ship release shell: PASS (pipefail, preflight ordering, S12 invalidation ordering)");
