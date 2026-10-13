import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {runAffectedTests} from "./affected_tests.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

// W541: a pool whose tests change the worktree fails fast with the changed paths, never a silent serial re-run.
const root = makeTestTempDir("pool-source-mutation-");
try {
  for (const name of ["a.mjs", "b.mjs"]) fs.writeFileSync(path.join(root, name), "console.log('ok');\n");
  let calls = 0;
  const status = () => (calls++ === 0 ? "" : "?? build/.tmp/leaked/");
  assert.throws(() => runAffectedTests(root, ["a.mjs", "b.mjs"], {cache: false, concurrency: 2, continueOnFailure: true, stdio: "pipe", recordLedger: false, status}),
    error => error.code === "POOL_SOURCE_MUTATION" && /build\/\.tmp\/leaked/.test(error.message), "pool source mutation names the leaked path and fails fast");
  assert.equal(calls, 2, "status is read once before and once after the pool; no serial re-run follows");
  console.log("test_pool_source_mutation: PASS");
} finally { removeTempDirSafe(root); }
