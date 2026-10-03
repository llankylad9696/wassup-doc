import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {assertFixtureEpisode, FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import {verifyDelivery, verifyFinalMedia} from "./p12_delivery.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const fixtureSeries = FIXTURE_RANGE_LABEL.match(/^EP(\d)/)?.[1];
const episode = assertFixtureEpisode(`EP${fixtureSeries}04`, "exercise delivery verification");
const root = makeTestTempDir("delivery-verification-");
try {
  assert.throws(() => verifyFinalMedia({root, episode}), /missing required evidence|ENOENT|cannot|missing/i);
  assert.throws(() => verifyDelivery({root, episode}), /missing required evidence|ENOENT|cannot|missing/i);
  assert.equal(fs.existsSync(path.join(root, "build/delivery_verification.json")), false, "failed verification must not publish a receipt");
} finally {
  removeTempDirSafe(root);
}
console.log("test_final_delivery_verification: PASS");
