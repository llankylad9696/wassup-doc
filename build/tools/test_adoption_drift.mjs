import assert from "node:assert/strict";
import {adoptionDriftFiles} from "./lib/adoption_drift.mjs";

const prior = {"build/tools/lib/auto.mjs": "a1", "build/tools/hard.mjs": "h1", "production/CHANNEL_PROFILE.md": "c1", "channel/owned.json": "o1"};
const engineOwned = file => file.startsWith("build/");
const drift = live => adoptionDriftFiles({gateHashes: live, priorFiles: prior, hardcoded: ["build/tools/hard.mjs", "production/CHANNEL_PROFILE.md"], isEngineOwned: engineOwned});
assert.deepEqual(drift({...prior, "build/tools/lib/auto.mjs": "a2"}), ["build/tools/lib/auto.mjs"], "an AUTO-only release is re-pinned (ships 90-91)");
assert.deepEqual(drift({...prior, "production/CHANNEL_PROFILE.md": "c2"}), ["production/CHANNEL_PROFILE.md"], "a channel-owned HARDCODED file still re-pins");
assert.deepEqual(drift({...prior, "channel/owned.json": "o2"}), [], "channel-owned AUTO files are the channel's own business");
assert.deepEqual(drift(prior), [], "no drift, no pin");
assert.deepEqual(drift({...prior, "build/tools/lib/new.mjs": "n1"}), ["build/tools/lib/new.mjs"], "a new engine gate file is pinned");
console.log("test_adoption_drift: PASS");
