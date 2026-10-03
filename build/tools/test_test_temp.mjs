import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const script = fileURLToPath(import.meta.url);
assert.throws(() => removeTempDirSafe(process.cwd()), /outside os\.tmpdir/, "cleanup refuses paths outside the OS temp directory");
const parent = makeTestTempDir("test-temp-safety-");
const outside = path.join(parent, "outside");
fs.mkdirSync(outside);
const sentinel = path.join(outside, "sentinel.txt");
fs.writeFileSync(sentinel, "keep me");

const linked = makeTestTempDir("test-temp-junction-");
const junction = path.join(linked, "outside-link");
fs.symlinkSync(outside, junction, "junction");
removeTempDirSafe(linked);
assert.equal(fs.readFileSync(sentinel, "utf8"), "keep me", "removing a fixture must preserve junction targets");
assert.equal(fs.existsSync(linked), false);

if (process.argv[2] === "--child") {
  const childDir = makeTestTempDir("test-temp-exit-child-");
  removeTempDirSafe(parent);
  process.stdout.write(childDir);
} else {
  const child = spawnSync(process.execPath, [script, "--child"], {encoding: "utf8", stdio: ["ignore", "pipe", "pipe"]});
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  const childDir = child.stdout.trim();
  assert.ok(childDir && path.resolve(childDir).startsWith(`${path.resolve(os.tmpdir())}${path.sep}`));
  assert.equal(fs.existsSync(childDir), false, "registered temp directories are removed when the process exits");
  removeTempDirSafe(parent);
  process.stdout.write("test temp cleanup safety: ok\n");
}
