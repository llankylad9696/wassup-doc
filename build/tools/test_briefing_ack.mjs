import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { BRIEFING_ACK_PATH, validateBriefingAcknowledgement, writeBriefingAcknowledgement } from "./lib/briefing_ack.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-briefing-ack-"));
const write = (relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
try {
  const productionMode = { mode: "claude+codex", episode: "EP321", declaredAt: "2026-08-30T22:00:00.000Z" };
  const channelProfile = { schemaVersion: 1, channel: "portable-fixture" };
  const creativeContract = { contractSha256: crypto.createHash("sha256").update("contract").digest("hex"), profiles: { dominant: "documentary", mix: { documentary: 1 } } };
  write("build/production_mode.json", productionMode);
  write("build/intelligence/channel_profile.json", channelProfile);
  write("build/creative_contract.json", creativeContract);

  const acknowledgement = writeBriefingAcknowledgement(root, { productionMode, creativeContract, ranAt: "2026-08-30T22:01:00.000Z" });
  assert.equal(acknowledgement.episode, "EP321");
  assert.equal(validateBriefingAcknowledgement(root, "EP321").ok, true);
  assert.equal(fs.readdirSync(path.join(root, "build")).some(name => name.endsWith(".tmp")), false);

  write("build/intelligence/channel_profile.json", { ...channelProfile, channel: "changed" });
  assert.match(validateBriefingAcknowledgement(root, "EP321").reason, /binding is stale/);
  write("build/intelligence/channel_profile.json", channelProfile);
  assert.equal(validateBriefingAcknowledgement(root, "EP322").ok, false);

  fs.rmSync(path.join(root, BRIEFING_ACK_PATH), { force: true });
  fs.mkdirSync(path.join(root, BRIEFING_ACK_PATH));
  assert.throws(() => writeBriefingAcknowledgement(root, { productionMode, creativeContract }), /EISDIR|EPERM|directory|exist/i);
  assert.equal(fs.readdirSync(path.join(root, "build")).some(name => name.endsWith(".tmp")), false);
  console.log("briefing acknowledgement tests PASS");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
