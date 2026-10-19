#!/usr/bin/env node
// lane_close.sh --sweep must never retire a worktree whose lane commits are not on HEAD (2026-10-19: the sweep retired the W684
// worktree because its committed-but-uncollected work left a clean status that the file-only check read as integrated).
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runEngineOnly} from "../../build/tools/lib/director_tooling.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const git = (cwd, ...args) => { const result = spawnSync("git", args, {cwd, encoding: "utf8", shell: false}); assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`); return result.stdout.trim(); };

runEngineOnly(root, "lane_close sweep keeps worktrees with unmerged commits", () => {
  const source = fs.readFileSync(path.join(root, "plan/tools/lane_close.sh"), "utf8");
  assert.match(source, /git merge-base --is-ancestor "\$wt_head" HEAD/, "integrated() requires the worktree HEAD to be on HEAD");
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "lane-close-"));
  try {
    fs.mkdirSync(path.join(temp, "plan/tools"), {recursive: true});
    fs.copyFileSync(path.join(root, "plan/tools/lane_close.sh"), path.join(temp, "plan/tools/lane_close.sh"));
    fs.writeFileSync(path.join(temp, "plan/tools/retire_worktrees.sh"), "#!/usr/bin/env bash\necho \"retired $1\"\n");
    git(temp, "init", "-q", "-b", "main");
    git(temp, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "base");
    const wt = path.join(temp, ".worktrees", "W999");
    git(temp, "worktree", "add", "-q", "--detach", wt, "HEAD");
    fs.writeFileSync(path.join(wt, "lane.txt"), "lane work\n");
    git(wt, "add", "lane.txt");
    git(wt, "-c", "user.email=t@example.test", "-c", "user.name=t", "commit", "-q", "-m", "lane commit");
    // Age every file past the sweep's 15-minute activity window.
    const old = new Date(Date.now() - 3600_000);
    for (const name of fs.readdirSync(wt)) if (name !== ".git") fs.utimesSync(path.join(wt, name), old, old);
    fs.utimesSync(wt, old, old);
    const result = spawnSync("bash", ["plan/tools/lane_close.sh", "--sweep"], {cwd: temp, encoding: "utf8", shell: false});
    assert.match(result.stdout, /keep W999: unmerged lane work/, `sweep output: ${result.stdout}${result.stderr}`);
    assert.ok(fs.existsSync(path.join(wt, "lane.txt")), "the worktree with an unmerged commit is kept");
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", path.join(temp, ".worktrees", "W999")], {cwd: temp, shell: false});
    fs.rmSync(temp, {recursive: true, force: true});
  }
});
console.log("test_lane_close: PASS");
