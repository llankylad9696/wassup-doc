#!/usr/bin/env node
// W586: ship preflight walks channel JSON while the autopilot rewrites run state; a file that vanishes between the
// directory read and its stat/read is skipped, never a ship failure (ship 129 2026-10-15: alignment_binding.json).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {verifyChannelJsonWalk} from "./ship_preflight.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w586-")), channel = path.join(root, "channel");
fs.mkdirSync(path.join(channel, "build", "runtime", "run"), {recursive: true});
fs.writeFileSync(path.join(channel, "build", "runtime", "keep.json"), "{}");
const vanishing = path.join(channel, "build", "runtime", "run", "alignment_binding.json");
fs.writeFileSync(vanishing, "{}");
const realStat = fs.statSync;
try {
  fs.statSync = function (file, ...rest) { if (path.resolve(String(file)) === vanishing) { fs.rmSync(vanishing, {force: true}); throw Object.assign(new Error("ENOENT: no such file"), {code: "ENOENT"}); } return realStat.call(this, file, ...rest); };
  const result = verifyChannelJsonWalk(channel, path.join(root, "cache.json"));
  assert.equal(result.parsed, 1, "the surviving adopt-read JSON is still parsed");
  fs.statSync = realStat;
  fs.writeFileSync(path.join(channel, "build", "runtime", "broken.json"), "{not json");
  assert.throws(() => verifyChannelJsonWalk(channel, path.join(root, "cache2.json")), /unreadable/, "a real unreadable file still fails");
} finally { fs.statSync = realStat; fs.rmSync(root, {recursive: true, force: true}); }
console.log("test_w586_preflight_vanish: PASS");
