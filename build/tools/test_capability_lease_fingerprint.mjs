#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {computeLiveEngineHash} from "./lib/capability_lease.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("live-engine-fingerprint-");
const write = (relative, contents) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, contents);
};
const git = (cwd, ...args) => execFileSync("git", args, {cwd, encoding: "utf8", windowsHide: true, stdio: "pipe"});

try {
  const policy = path.join(root, "build/config/engine_tree_policy.json");
  fs.mkdirSync(path.dirname(policy), {recursive: true});
  fs.copyFileSync(path.resolve("build/config/engine_tree_policy.json"), policy);
  write(".gitignore", "/ignored-leftovers/\n");
  write("src/tracked.mjs", "export const tracked = true;\n");
  git(root, "init", "-b", "main");
  git(root, "config", "user.name", "Fixture");
  git(root, "config", "user.email", "fixture@example.invalid");
  git(root, "add", "-A");
  git(root, "commit", "-m", "fingerprint fixture");

  const nested = path.join(root, "nested-repo");
  fs.mkdirSync(nested, {recursive: true});
  git(nested, "init", "-b", "main");
  git(nested, "config", "user.name", "Fixture");
  git(nested, "config", "user.email", "fixture@example.invalid");
  write("nested-repo/inside.txt", "nested repository bytes one\n");
  git(nested, "add", "-A");
  git(nested, "commit", "-m", "nested fixture");
  write("ignored-leftovers/large/old.bin", "ignored bytes one\n");

  const baseline = computeLiveEngineHash(root).hash;
  write("nested-repo/inside.txt", "nested repository bytes two\n");
  write("ignored-leftovers/large/old.bin", "ignored bytes two\n");
  assert.equal(computeLiveEngineHash(root).hash, baseline, "nested repositories and Git-ignored directories do not enter the live engine fingerprint");

  write("src/untracked.mjs", "export const live = true;\n");
  assert.notEqual(computeLiveEngineHash(root).hash, baseline, "ordinary untracked engine files still invalidate the live fingerprint");
  console.log("test_capability_lease_fingerprint: PASS (nested repositories and ignored directories are skipped by class)");
} finally {
  removeTempDirSafe(root);
}
