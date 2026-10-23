import assert from "node:assert/strict";
import {receiptFixtureDrift} from "./fixtures/w705d/sync_w287_receipts.mjs";

// Fails in seconds, at commit time, instead of five fixture tests failing deep in preship (ship af 2026-10-23: dvids).
const drift = receiptFixtureDrift();
assert.deepEqual(drift, [], `W705d frozen W287 receipts drifted from HEAD; run node build/tools/fixtures/w705d/sync_w287_receipts.mjs --write\n${drift.join("\n")}`);
console.log("test_w705d_receipt_fixture_current: PASS");
