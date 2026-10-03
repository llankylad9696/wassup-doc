import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";

import { checkPreshipCommitRange, evaluatePreshipTestRequirement } from "./lib/preship_test_requirement.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

function git(root, ...args) {
  const result = spawnSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true, shell: false });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr || result.error?.message || "unknown error"}`);
  return String(result.stdout || "").trim();
}

test("preship rejects engine code without tests unless a commit explains the no-test change", () => {
  assert.equal(evaluatePreshipTestRequirement({ changedPaths: ["build/tools/lib/repair.mjs"] }).ok, false);
  assert.equal(evaluatePreshipTestRequirement({ changedPaths: ["engine/stages/S03/preflight/index.mjs", "engine/tests/test_preflight.mjs"] }).ok, true);
  assert.equal(evaluatePreshipTestRequirement({ changedPaths: ["build/tools/refactor.mjs"], commitMessages: "cleanup [no-test: pure mechanical refactor]" }).ok, true);
  assert.equal(evaluatePreshipTestRequirement({ changedPaths: ["build/tools/refactor.mjs"], commitMessages: "cleanup [no-test: ]" }).ok, false);
  assert.equal(evaluatePreshipTestRequirement({ changedPaths: ["docs/guide.md"] }).ok, true);
});

test("preship evaluates changed files and no-test markers across the requested commit range", () => {
  const root = makeTestTempDir("w119-preship-range-");
  try {
    git(root, "init", "-b", "main");
    git(root, "config", "user.name", "Fixture");
    git(root, "config", "user.email", "fixture@example.invalid");
    const write = (relative, text) => {
      const file = path.join(root, ...relative.split("/"));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const commit = (message) => {
      git(root, "add", "-A");
      git(root, "commit", "-m", message);
      return git(root, "rev-parse", "HEAD");
    };
    write("build/tools/lib/repair.mjs", "export const repair = 1;\n");
    const base = commit("baseline");
    write("build/tools/lib/repair.mjs", "export const repair = 2;\n");
    const codeOnly = commit("fix repair behavior");
    assert.match(checkPreshipCommitRange({ root, base, head: codeOnly }).reason, /require a test file/);

    write("engine/tests/test_repair.mjs", "import '../stages/repair.mjs';\n");
    const withTest = commit("add repair regression test");
    assert.equal(checkPreshipCommitRange({ root, base, head: withTest }).ok, true);

    write("build/tools/lib/repair.mjs", "export const repair = 3;\n");
    const noTestMarker = commit("cleanup [no-test: pure mechanical refactor]");
    assert.equal(checkPreshipCommitRange({ root: root, base: withTest, head: noTestMarker }).ok, true);

    write("build/tools/lib/repair.mjs", "export const repair = 4;\n");
    const transientEdit = commit("temporary engine edit");
    write("build/tools/lib/repair.mjs", "export const repair = 3;\n");
    const revertedEdit = commit("revert temporary engine edit");
    assert.equal(checkPreshipCommitRange({root, base: transientEdit, head: revertedEdit}).ok, false, "a code edit followed by a revert still requires a range test");
  } finally {
    removeTempDirSafe(root);
  }
});
