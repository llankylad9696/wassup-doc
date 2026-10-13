import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {performance} from "node:perf_hooks";
import {verifyChannelJsonWalk} from "./ship_preflight.mjs";
import {removeTempDirSafe} from "./lib/test_temp.mjs";

const root = process.cwd(), base = path.join(root, ".tmp", "t");
fs.mkdirSync(base, {recursive: true});
const fixture = fs.mkdtempSync(path.join(base, "preflight-reuse-"));
const channel = path.join(fixture, "channel"), cache = path.join(fixture, "walk.json");
try {
  const runtime = path.join(channel, "build", "runtime");
  fs.mkdirSync(runtime, {recursive: true});
  for (let index = 0; index < 2000; index++) fs.writeFileSync(path.join(runtime, `${index}.json`), JSON.stringify({index, value: "fixture"}));
  let started = performance.now();
  const first = verifyChannelJsonWalk(channel, cache);
  const beforeMs = performance.now() - started;
  assert.equal(first.parsed, 2000); first.commit();
  started = performance.now();
  const second = verifyChannelJsonWalk(channel, cache);
  const afterMs = performance.now() - started;
  assert.equal(second.parsed, 0); assert.equal(second.reused, 2000); second.commit();
  fs.writeFileSync(path.join(runtime, "14.json"), JSON.stringify({index: 14, changed: true, extra: "new"}));
  const third = verifyChannelJsonWalk(channel, cache);
  assert.equal(third.parsed, 1); assert.equal(third.reused, 1999);
  console.log(`SHIP_PREFLIGHT_FIXTURE_TIMING files=2000 before=${beforeMs.toFixed(1)}ms after=${afterMs.toFixed(1)}ms parsed=${third.parsed} reused=${third.reused}`);
} finally { removeTempDirSafe(fixture, {allowedRoot: root}); }
