#!/usr/bin/env node
// W736 (W735 ship 2026-10-25): a git killed during preship left the release worktree's index.lock and the release's git add failed
// after a 38-minute preship. ship_release.sh removes a regular-file lock older than 120 s and leaves a younger one (a live git).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";

const ship = fs.readFileSync(new URL("./ship_release.sh", import.meta.url), "utf8");
const fn = ship.match(/\nclear_stale_index_lock\(\) \{\n[\s\S]*?\n\}\n/)?.[0];
assert.ok(fn, "ship_release.sh defines clear_stale_index_lock");
assert.ok(ship.indexOf('clear_stale_index_lock "$rel"') < ship.indexOf('say "engine:release at'), "the guard runs before the release git steps");

const repo = fs.mkdtempSync(path.join(os.tmpdir(), "w736-"));
const run = script => spawnSync("bash", ["-c", `say() { echo "[ship] $*"; }\n${fn}\n${script}`], {encoding: "utf8", windowsHide: true, shell: false});
try {
  assert.equal(spawnSync("git", ["init", "-q", repo], {windowsHide: true, shell: false}).status, 0);
  const lock = path.join(repo, ".git", "index.lock");
  fs.writeFileSync(lock, "");
  let out = run(`clear_stale_index_lock "${repo.replaceAll("\\", "/")}"`);
  assert.ok(fs.existsSync(lock), "a fresh lock (a git may be running) is left alone");
  assert.match(out.stdout, /may be running/);
  const old = (Date.now() - 300_000) / 1000;
  fs.utimesSync(lock, old, old);
  out = run(`clear_stale_index_lock "${repo.replaceAll("\\", "/")}"`);
  assert.ok(!fs.existsSync(lock), "a lock older than 120 s is removed");
  assert.match(out.stdout, /SHIP_STALE_LOCK removed .*index\.lock age=\d+s/);
  out = run(`clear_stale_index_lock "${repo.replaceAll("\\", "/")}"`);
  assert.equal(out.status, 0, "no lock is a no-op");
} finally { fs.rmSync(repo, {recursive: true, force: true}); }
console.log("test_w736_stale_index_lock: PASS");
