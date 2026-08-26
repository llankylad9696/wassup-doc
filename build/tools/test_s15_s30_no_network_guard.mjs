#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

const root = process.cwd();
const guard = path.join(root, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
assert(fs.existsSync(guard), "S15-S30 network guard must exist");

const cases = [
  ["net", "const net=require('node:net'); net.connect(443,'example.com')"],
  ["http", "require('node:https').get('https://example.com')"],
  ["fetch", "fetch('https://example.com')"],
  ["dgram", "require('node:dgram').createSocket('udp4')"],
];
for (const [name, source] of cases) {
  const result = spawnSync(process.execPath, ["-r", guard, "-e", source], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    timeout: 10_000,
  });
  assert.notEqual(result.status, 0, `${name} network attempt must fail`);
  assert.match(`${result.stdout || ""}${result.stderr || ""}`, /S15_S30_NETWORK_FORBIDDEN/, `${name} failure must remain typed`);
}

const inherited = spawnSync(process.execPath, ["-e", "require('node:https').get('https://example.com')"], {
  cwd: root,
  encoding: "utf8",
  shell: false,
  timeout: 10_000,
  env: {...process.env, NODE_OPTIONS: `--require=${JSON.stringify(guard.replaceAll("\\", "/"))}`},
});
assert.notEqual(inherited.status, 0, "child Node processes must inherit the network guard");
assert.match(`${inherited.stdout || ""}${inherited.stderr || ""}`, /S15_S30_NETWORK_FORBIDDEN/);

const local = spawnSync(process.execPath, ["-r", guard, "-e", "const fs=require('node:fs'); console.log(fs.existsSync('package.json'))"], {
  cwd: root,
  encoding: "utf8",
  shell: false,
  timeout: 10_000,
});
assert.equal(local.status, 0, "network guard must not block deterministic local filesystem work");
assert.match(local.stdout, /true/);
console.log("S15-S30 no-network guard: PASS");
