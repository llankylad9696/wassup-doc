import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import {computeCanonicalReportHash, sha256File} from "./lib/stage_input_fingerprint.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("retained-hash-helpers-");
try {
  const file = path.join(root, "retained.bin");
  const bytes = Buffer.from("retained bytes");
  await fs.writeFile(file, bytes);
  const expectedHash = crypto.createHash("sha256").update(bytes).digest("hex");
  assert.equal(await sha256File(file), expectedHash, "sha256File returns the content digest");

  const report = `before\nbaselineReportHash:\t${"b".repeat(64)}  \nafter\n`;
  const changedReport = report.replace("b".repeat(64), "c".repeat(64));
  assert.equal(computeCanonicalReportHash(report), computeCanonicalReportHash(changedReport), "the self-hash field is normalized before hashing");
} finally {
  removeTempDirSafe(root);
}
process.stdout.write("retained hash helper tests: PASS (content digest and self-hash normalization)\n");
