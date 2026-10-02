// Regression: the episode cursor embedded the full gate manifest and validation evidence. The
// evidence now lives in content-addressed sidecars; the cursor still carries only gate summary.
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("./refresh_episode_cursor.mjs", import.meta.url), "utf8");
assert.match(source, /gateState: cursorGateState\(gateState\)/, "cursor recovery must use the gate-state projection");
const fnSource = source.match(/function cursorGateState\(state\) \{[\s\S]*?\n\}\n/)?.[0];
assert.ok(fnSource, "cursorGateState projection must exist");
const cursorGateState = new Function(`${fnSource}; return cursorGateState;`)();
const state = {ok: true, reason: "ready", manifest: {pinnedAt: "2026-10-02T00:00:00.000Z",
  delegatedApprovals: Array.from({length: 535}, (_, index) => ({id: index, validationEvidenceHash: String(index).padStart(64, "0")})), autoApprovals: [{files: []}]}};
const projected = cursorGateState(state);
assert.equal(projected.ok, true);
assert.equal(projected.reason, "ready");
assert.equal(projected.manifest, undefined, "the full manifest must not be embedded");
assert.deepEqual(projected.manifestSummary, {delegatedApprovals: 535, autoApprovals: 1, pinnedAt: "2026-10-02T00:00:00.000Z"});
assert.ok(JSON.stringify(projected).length < 1000, "projection stays small regardless of manifest size");
assert.deepEqual(cursorGateState({ok: false, reason: "gate state not inspected"}), {ok: false, reason: "gate state not inspected"});
console.log("episode cursor gate projection: PASS");
