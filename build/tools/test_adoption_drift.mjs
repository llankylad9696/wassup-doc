import assert from "node:assert/strict";
import fs from "node:fs";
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

import {delegatedRepinRefused} from "./lib/adoption_drift.mjs";
const pin = overrides => delegatedRepinRefused({reapprove: true, priorCommit: "old", commit: "new", affectedProtected: [], affectedAuto: [], ...overrides});
assert.equal(pin({affectedAuto: ["build/tools/lib/auto.mjs"]}), false, "an AUTO-only release the adoption rule re-pins is accepted (ship 113)");
assert.equal(pin({affectedProtected: ["build/tools/hard.mjs"]}), false, "HARDCODED drift is accepted");
assert.equal(pin({}), true, "no drift is refused");
assert.equal(pin({affectedAuto: ["x"], commit: "old"}), true, "an unchanged baseline commit is refused");
assert.equal(pin({affectedProtected: ["x"], reapprove: false}), true, "a non-reapproval delegated pin is refused");
// Every drift the adoption rule reports must be a drift the pin accepts.
for (const live of [{...prior, "build/tools/lib/auto.mjs": "a2"}, {...prior, "build/tools/hard.mjs": "h2"}, {...prior, "build/tools/lib/new.mjs": "n1"}]) {
  const files = drift(live), hard = new Set(["build/tools/hard.mjs", "production/CHANNEL_PROFILE.md"]);
  assert.equal(pin({affectedProtected: files.filter(file => hard.has(file)), affectedAuto: files.filter(file => !hard.has(file))}), false, `adoption drift ${files} is pinnable`);
}
// An AUTO-only delegated re-pin must not build a delegated approval: appendDelegatedApproval requires named protected state, and
// building one for AUTO-only drift failed the 2026-10-21 channel adoption after the manifest was already written.
{
  const source = fs.readFileSync(new URL("./lib/gate_integrity.mjs", import.meta.url), "utf8");
  assert.match(source, /const delegatedRecord=authority\.kind==="delegated"&&affectedProtected\.length\?\{/u, "delegated record only for protected drift");
}
console.log("test_adoption_drift: delegated re-pin agrees with adoption drift");
