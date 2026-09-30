import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {FLOW_IDS, MEDIA_FLOW_CONFIG, resolveEpisodeMediaFlow, resolveMediaFlow} from "../../build/tools/lib/media_flow_identity.mjs";

const episode = ordinal => `EP${String(ordinal).padStart(3, "0")}`;

test("episode flow defaults come from data and keep the first episode on legacy", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "media-flow-selection-"));
  try {
    const configDir = path.join(root, "build", "config");
    fs.mkdirSync(configDir, {recursive: true});
    fs.copyFileSync(new URL("../../build/config/media_flow_selection.json", import.meta.url), path.join(configDir, "media_flow_selection.json"));

    const first = resolveEpisodeMediaFlow({root, episode: episode(1)});
    assert.equal(first.ok, true);
    assert.equal(first.flowId, FLOW_IDS.LEGACY);
    assert.equal(first.selectionSource, "engine-default");

    const second = resolveEpisodeMediaFlow({root, episode: episode(2)});
    assert.equal(second.ok, false, "the episode default requests pool-first, but W103 remains authoritative");
    assert.equal(second.requestedFlowId, FLOW_IDS.POOL_FIRST);
    assert.equal(second.reason.code, "W103_CUTOVER_GATE_NOT_PASSED");
    assert.equal(second.selectionSource, "engine-default");
    assert.equal(MEDIA_FLOW_CONFIG.poolFirst.selectable, false, "episode defaults cannot open the protected cutover gate");
    assert.equal(resolveEpisodeMediaFlow({root, episode: episode(1), requestedFlowId: FLOW_IDS.POOL_FIRST}).code, "MEDIA_FLOW_SELECTION_MISMATCH", "an explicit CLI flow cannot override Video 1's data pin");
    assert.equal(resolveEpisodeMediaFlow({root, episode: episode(2), requestedFlowId: FLOW_IDS.LEGACY}).code, "MEDIA_FLOW_SELECTION_MISMATCH", "an explicit CLI flow cannot override the configured new-episode default");
  } finally {
    fs.rmSync(root, {recursive: true, force: true});
  }
});

test("channel profile data can override the episode defaults and malformed selection fails closed", () => {
  const channelProfile = {mediaFlowSelection: {
    schemaVersion: 1,
    defaultFlowId: FLOW_IDS.LEGACY,
    episodeOrdinalOverrides: {"1": FLOW_IDS.LEGACY, "2": FLOW_IDS.LEGACY},
  }};
  const channelChoice = resolveEpisodeMediaFlow({episode: episode(2), channelProfile});
  assert.equal(channelChoice.ok, true);
  assert.equal(channelChoice.flowId, FLOW_IDS.LEGACY);
  assert.equal(channelChoice.selectionSource, "channel-profile");
  assert.throws(() => resolveEpisodeMediaFlow({episode: episode(1), channelProfile: {mediaFlowSelection: {
    schemaVersion: 1,
    defaultFlowId: FLOW_IDS.POOL_FIRST,
    episodeOrdinalOverrides: {"1": FLOW_IDS.POOL_FIRST},
  }}}), /media flow episode selection is malformed/);
  assert.throws(() => resolveEpisodeMediaFlow({episode: episode(2), channelProfile: {mediaFlowSelection: {schemaVersion: 1, defaultFlowId: "pool-first-v1", episodeOrdinalOverrides: {"1": FLOW_IDS.LEGACY, "02": FLOW_IDS.LEGACY}}}}), /ordinal override is malformed/);
  assert.throws(() => resolveEpisodeMediaFlow({episode: ""}), /active EP### identity/);
  assert.throws(() => resolveEpisodeMediaFlow({episode: "EP000"}), /positive ordinal/);

  const schema = JSON.parse(fs.readFileSync(new URL("../../build/schemas/channel_profile.schema.json", import.meta.url), "utf8"));
  assert.deepEqual(schema.properties.mediaFlowSelection.required, ["schemaVersion", "defaultFlowId", "episodeOrdinalOverrides"]);
  assert.equal(schema.properties.mediaFlowSelection.properties.defaultFlowId.enum.includes(FLOW_IDS.POOL_FIRST), true);
});

test("the selector without an episode remains backward-compatible with legacy", () => {
  assert.equal(resolveMediaFlow().flowId, FLOW_IDS.LEGACY);
});
