import assert from "node:assert/strict";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {encodeTraceInput} from "./lib/canonical_test_cache_inputs.mjs";
import {LIVE_STATE_PATTERNS, liveStateReads} from "./lib/test_live_state_guard.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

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

// The harness preparing its own temp root probes .tmp; that is not a read of live state (2026-10-22 preship).
assert.deepEqual(liveStateReads(["@probe/.tmp", "@probe/.tmp/t", ".tmp/t/x/fixture.json"], {root}), [], "harness temp probes are not a read of live mutable state");
assert.equal(liveStateReads(["@list/.tmp", ".tmp/storage_guard.log"], {root}).length, 2, "listing or reading .tmp is a read of live mutable state");
// This test is a unit test of the guard. It must not read the live canonical test cache: other tests write that cache during the
// same preship run, so a test reading it can never hold a current isolated PASS (2026-10-22 ship 20261022c).
console.log("test_w705d_no_live_state: PASS");
