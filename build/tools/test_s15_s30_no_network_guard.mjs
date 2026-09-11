#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";

const root = process.cwd();
const guard = path.join(root, "build", "tools", "lib", "s15_s30_no_network_guard.cjs");
const genericGuard = path.join(root, "build", "tools", "lib", "no_network_guard.cjs");
assert(fs.existsSync(guard), "S15-S30 network guard must exist");
assert(fs.existsSync(genericGuard), "generic qualification network guard must exist");

const cases = [
  ["net", "const net=require('node:net'); net.connect(443,'example.com')"],
  ["http", "require('node:https').get('https://example.com')"],
  ["fetch", "fetch('https://example.com')"],
  ["dgram", "require('node:dgram').createSocket('udp4')"],
  ["tls", "require('node:tls').connect(443,'example.com')"],
  ["websocket", "new WebSocket('wss://example.com')"],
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

const genericEnv = {
  ...process.env,
  WASSUP_DOC_NETWORK_GUARD_ALLOW_LOOPBACK: "1",
  WASSUP_DOC_NETWORK_GUARD_ERROR_CODE: "BUILD1_QUALIFICATION_NETWORK_FORBIDDEN",
  NODE_OPTIONS: `--require=${JSON.stringify(genericGuard.replaceAll("\\", "/"))}`,
};
const nestedS15 = spawnSync(process.execPath, ["-r", guard, "-e", "fetch('https://example.com')"], {
  cwd: root,
  encoding: "utf8",
  shell: false,
  timeout: 10_000,
  env: genericEnv,
});
assert.notEqual(nestedS15.status, 0, "S15 wrapper must tighten an already-active generic qualification guard");
assert.match(`${nestedS15.stdout || ""}${nestedS15.stderr || ""}`, /S15_S30_NETWORK_FORBIDDEN/, "S15 typed error remains compatible under a parent qualification preload");

const local = spawnSync(process.execPath, ["-r", guard, "-e", "const fs=require('node:fs'); console.log(fs.existsSync('package.json'))"], {
  cwd: root,
  encoding: "utf8",
  shell: false,
  timeout: 10_000,
});
assert.equal(local.status, 0, "network guard must not block deterministic local filesystem work");
assert.match(local.stdout, /true/);
console.log("S15-S30 no-network guard: PASS");
