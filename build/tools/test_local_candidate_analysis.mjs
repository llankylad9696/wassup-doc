#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createLocalCandidateAnalyzer, localCandidatePath} from "./lib/local_candidate_analysis.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("local-candidate-analysis-");
try {
  const file = path.join(root, "preview.jpg");
  fs.writeFileSync(file, "same-local-bytes\n");
  const analyzer = createLocalCandidateAnalyzer({root});
  const a = {id: "provider:a", localPreview: "preview.jpg"};
  const b = {id: "provider:b", downloadUrl: file};
  const remote = {id: "provider:remote", downloadUrl: "https://example.test/media.jpg"};
  assert.equal(localCandidatePath(a), "preview.jpg");
  assert.equal(localCandidatePath(remote), null);
  a.localAnalysis = analyzer.analysisFor(a);
  b.localAnalysis = analyzer.analysisFor(b);
  assert.equal(a.localAnalysis.contentHash, b.localAnalysis.contentHash, "identical local bytes share one asset identity");
  assert.equal(analyzer.assetKey(a), analyzer.assetKey(b));
  assert.notEqual(analyzer.assetKey(remote), analyzer.assetKey(a));
  console.log("local candidate analysis tests: ok");
} finally {
  removeTempDirSafe(root);
}
