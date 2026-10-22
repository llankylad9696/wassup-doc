import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {encodeTraceInput} from "./lib/canonical_test_cache_inputs.mjs";
import {getCanonicalTestCache, readTraceSet} from "./affected_tests.mjs";
import {LIVE_STATE_PATTERNS, liveStateReads} from "./lib/test_live_state_guard.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const orderedTests = [
  "build/tools/test_w690f_claim_sources.mjs",
  "build/tools/test_w358_p04_p06_real.mjs",
  "build/tools/test_provider_qualification_genesis.mjs",
  "build/tools/test_provider_qualification_release.mjs",
  "build/tools/test_provider_revalidation.mjs",
  "build/tools/test_w593_lineage_incremental.mjs",
  "build/tools/test_p04_frontier_scale.mjs",
  "build/tools/test_audio_source_classes.mjs",
  "build/tools/test_w467_p09_readiness.mjs",
];

assert.equal(LIVE_STATE_PATTERNS.length, 5);
const externalChannel = `@external/${encodeTraceInput(path.resolve(root, "../../../channels/titanic-works/scripts/EP001/script.md"))}`;
assert.deepEqual(liveStateReads([".tmp/t/run/trace.json", "build/tools/fixtures/w705d/manifest.json"], {root}), []);
assert.equal(liveStateReads([
  "plan/orders/W287/receipts/commons-agency.live.receipt.json",
  ".tmp/preship.log",
  "build/runtime/jobs/EP001/state.json",
  "build/audit/global_inventory.json",
  externalChannel,
], {root}).length, 5, "the guard recognizes every declared live-state family");

const treeHash = computeEngineTreeHash(root).hash;
let checked = 0;
let skipped = 0;
for (const test of orderedTests) {
  const row = getCanonicalTestCache(root, test, {candidateTreeHash: treeHash, allowCrossTree: true, allowBaseline: true});
  if (!row?.traceSetSha256) {
    skipped++;
    console.log(`SKIP (no canonical trace yet): ${test}`);
    continue;
  }
  const inputPaths = readTraceSet(root, row.traceSetSha256);
  assert.ok(inputPaths, `canonical trace set is missing or invalid for ${test}`);
  const findings = liveStateReads(inputPaths, {root});
  assert.deepEqual(findings, [], `${test} read live mutable state`);
  checked++;
}
console.log(`test_w705d_no_live_state: PASS (${checked} traced, ${skipped} skipped)`);
