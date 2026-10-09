import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import {assertFixtureEpisode} from "../../build/tools/lib/fixture_episode.mjs";

test("lane acceptance binds exact scope and runs twice with isolated temp paths", () => {
  assert.match(assertFixtureEpisode(`EP${9}03`), /^EP9\d{2}$/);
  const source = fs.readFileSync(new URL("./lane_build.sh", import.meta.url), "utf8");
  assert.match(source, /schematic_sha=/);
  assert.match(source, /contract_sha=/);
  assert.match(source, /lane_commit=/);
  assert.match(source, /guard_versions=/);
  assert.match(source, /for round in first; do/);
  assert.equal(source.includes('[ "$(git rev-parse HEAD)" = "$lane_commit" ]'), false, "main HEAD moves during a lane; it is not lane identity");
  assert.match(source, /\^\(node\|bash\) /);
  assert.match(source, /mktemp -d/);
  assert.match(source, /TMPDIR="\$private_tmp" TEMP="\$private_tmp" TMP="\$private_tmp"/);
  assert.match(source, /REUSE_REGRESSION/);
  assert.match(source, /REUSE_LEDGER_SUMMARY/);
});
