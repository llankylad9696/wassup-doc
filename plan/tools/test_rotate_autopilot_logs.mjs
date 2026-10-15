#!/usr/bin/env node
// W590: autopilot logs rotate before every watcher start; only the tool's own rotated copies are pruned.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {rotateAutopilotLogs} from "./rotate_autopilot_logs.mjs";

const channel = fs.mkdtempSync(path.join(os.tmpdir(), "w590-")), dir = path.join(channel, "build", "runtime");
try {
  fs.mkdirSync(dir, {recursive: true});
  const live = name => path.join(dir, `autopilot_watch.${name}.log`);
  fs.writeFileSync(live("stdout"), "x".repeat(200));
  fs.writeFileSync(live("stderr"), "small");
  fs.writeFileSync(path.join(dir, "autopilot_watch.stdout.2026-10-15.log"), "manual copy");   // not the tool's name: never touched
  for (const s of ["20261001T000000Z", "20261002T000000Z", "20261003T000000Z"]) fs.writeFileSync(path.join(dir, `autopilot_watch.stdout.${s}.log`), s);

  let result = rotateAutopilotLogs({channel, maxBytes: 100, keep: 2, now: Date.parse("2026-10-15T09:30:00Z")});
  assert.deepEqual(result.rotated, ["autopilot_watch.stdout.20261015T093000Z.log"]);
  assert.equal(fs.existsSync(live("stdout")), false, "the oversized log is moved aside so the starter opens a fresh one");
  assert.equal(fs.readFileSync(live("stderr"), "utf8"), "small", "a log under the cap is left in place");
  assert.deepEqual(result.kept, ["autopilot_watch.stdout.20261015T093000Z.log", "autopilot_watch.stdout.20261003T000000Z.log"]);
  assert.deepEqual(result.removed.sort(), ["autopilot_watch.stdout.20261001T000000Z.log", "autopilot_watch.stdout.20261002T000000Z.log"]);
  assert.equal(fs.existsSync(path.join(dir, "autopilot_watch.stdout.2026-10-15.log")), true, "files with other names are never removed");

  result = rotateAutopilotLogs({channel, maxBytes: 100, keep: 2});
  assert.deepEqual([result.rotated, result.removed], [[], []], "a second run with nothing oversized changes nothing");
  assert.deepEqual(rotateAutopilotLogs({channel: path.join(channel, "missing")}), {rotated: [], kept: [], removed: [], busy: []});
  assert.throws(() => rotateAutopilotLogs({}), /needs --channel/);

  const starters = ["ship_release.sh", "autopilot_autostart.ps1"].map(name => fs.readFileSync(new URL(name, import.meta.url), "utf8"));
  for (const source of starters) assert.match(source, /rotate_autopilot_logs\.mjs/, "every autopilot starter rotates the logs first");
  console.log("test_rotate_autopilot_logs: PASS");
} finally { fs.rmSync(channel, {recursive: true, force: true}); }
