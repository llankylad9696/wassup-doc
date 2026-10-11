import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {after, test} from "node:test";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {readGitObjects, readGitObjectSizes} from "./lib/git_batch.mjs";

const roots = [];
after(() => { for (const root of roots) removeTempDirSafe(root); });

function git(root, args, options = {}) {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, ...options});
  if (result.error || result.status !== 0) throw new Error(result.stderr || result.error?.message || "git fixture command failed");
  return String(result.stdout || "").trim();
}

function write(root, relative, bytes) {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, bytes);
}

function fixtureRepo() {
  const root = makeTestTempDir("git-batch-");
  roots.push(root);
  git(root, ["init", "-q"]);
  git(root, ["config", "user.email", "fixture@example.invalid"]);
  git(root, ["config", "user.name", "fixture"]);
  write(root, ".gitattributes", Buffer.from("* -text\n"));
  const text = Buffer.from("first line\r\nsecond line\n", "utf8");
  const binary = Buffer.from([0x00, 0x41, 0x0d, 0x0a, 0xff, 0x00]);
  const empty = Buffer.alloc(0);
  write(root, "text.txt", text);
  write(root, "binary.bin", binary);
  write(root, "empty.dat", empty);
  git(root, ["add", "."]);
  git(root, ["commit", "-qm", "fixture"]);
  const commit = git(root, ["rev-parse", "HEAD"]);
  const oid = relative => git(root, ["rev-parse", `${commit}:${relative}`]);
  return {root, commit, text, binary, empty, oid};
}

test("batch object reads preserve exact bytes, sizes, revision paths, and missing objects", () => {
  const repo = fixtureRepo();
  const missing = "f".repeat(40);
  let calls = 0;
  const countingSpawn = (...args) => { calls++; return spawnSync(...args); };
  const specs = [repo.oid("text.txt"), repo.oid("binary.bin"), repo.oid("empty.dat"), missing, `${repo.commit}:text.txt`];
  const objects = readGitObjects(repo.root, specs, {spawn: countingSpawn});
  assert.equal(calls, 1);
  assert.deepEqual(objects.get(specs[0]).bytes, repo.text);
  assert.equal(objects.get(specs[0]).size, repo.text.length);
  assert.deepEqual(objects.get(specs[1]).bytes, repo.binary);
  assert.equal(objects.get(specs[1]).size, repo.binary.length);
  assert.deepEqual(objects.get(specs[2]).bytes, repo.empty);
  assert.equal(objects.get(specs[2]).size, 0);
  assert.equal(objects.get(specs[3]).missing, true);
  assert.deepEqual(objects.get(specs[4]).bytes, repo.text);

  calls = 0;
  const sizes = readGitObjectSizes(repo.root, specs, {spawn: countingSpawn});
  assert.equal(calls, 1);
  assert.deepEqual([sizes.get(specs[0]).size, sizes.get(specs[1]).size, sizes.get(specs[2]).size], [repo.text.length, repo.binary.length, 0]);
  assert.equal(sizes.get(specs[3]).missing, true);
  assert.equal(sizes.get(specs[4]).size, repo.text.length);
});

test("truncated batch object output fails closed", () => {
  const repo = fixtureRepo();
  const oid = repo.oid("text.txt");
  const fakeSpawn = (_command, _args, options) => {
    assert.equal(options.shell, false);
    return {status: 0, error: null, stderr: Buffer.alloc(0), stdout: Buffer.from(`${oid} blob ${repo.text.length}\nshort`)};
  };
  assert.throws(() => readGitObjects(repo.root, [oid], {spawn: fakeSpawn}), /malformed stream/);
});
