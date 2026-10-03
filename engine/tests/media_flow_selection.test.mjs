import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {FLOW_IDS, resolveEpisodeMediaFlow, resolveMediaFlow} from "../../build/tools/lib/media_flow_identity.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const episode = ordinal => `EP${String(ordinal).padStart(3, "0")}`;

test("Titanic Works routes every ordinal to pool-first and remains fail-closed until W103 is current", () => {
  const root = makeTestTempDir("media-flow-selection-");
  try {
    const configDir = path.join(root, "build", "config");
    fs.mkdirSync(configDir, {recursive: true});
    fs.copyFileSync(new URL("../../build/config/media_flow.json", import.meta.url), path.join(configDir, "media_flow.json"));
    fs.copyFileSync(new URL("../../build/config/media_flow_selection.json", import.meta.url), path.join(configDir, "media_flow_selection.json"));

    for (const ordinal of [1, 2, 3, 235]) {
      const selected = resolveEpisodeMediaFlow({root, episode: episode(ordinal), channelProfile: {channel_id: "titanic-works"}});
      if (!selected.ok) {
        assert.equal(selected.requestedFlowId, FLOW_IDS.POOL_FIRST);
        assert.ok(["W103_CUTOVER_GATE_NOT_PASSED", "W103_EVIDENCE_STALE"].includes(selected.reason.code));
      } else assert.equal(selected.flowId, FLOW_IDS.POOL_FIRST);
      assert.equal(selected.selectionSource, "channel-config");
    }
    assert.equal(resolveEpisodeMediaFlow({root, episode: episode(1), channelProfile: {channel_id: "titanic-works"}, requestedFlowId: FLOW_IDS.LEGACY}).code, "MEDIA_FLOW_SELECTION_MISMATCH", "an explicit CLI flow cannot override the Titanic Works route");
    assert.equal(resolveEpisodeMediaFlow({root, episode: episode(1), channelProfile: {channel_id: "other-channel"}}).flowId, FLOW_IDS.LEGACY, "other channels retain the legacy default");
  } finally {
    removeTempDirSafe(root);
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
  const poolChannelChoice = resolveEpisodeMediaFlow({episode: episode(1), channelProfile: {mediaFlowSelection: {
    schemaVersion: 1,
    defaultFlowId: FLOW_IDS.POOL_FIRST,
    episodeOrdinalOverrides: {},
  }}});
  assert.equal(poolChannelChoice.ok ? poolChannelChoice.flowId : poolChannelChoice.requestedFlowId, FLOW_IDS.POOL_FIRST);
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
