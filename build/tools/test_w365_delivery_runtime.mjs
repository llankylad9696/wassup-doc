import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {createPActualMediaReviewTransport} from "./lib/p_actual_media_review.mjs";

const fixtureEpisode = () => assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);
const digest = value => import("node:crypto").then(({default: crypto}) => crypto.createHash("sha256").update(value).digest("hex"));

test("P12 actual-media transport defers without a multimodal route and rejects stale packets", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w365d-review-"));
  try {
    const episode = fixtureEpisode(), context = {root, stageId: "P12", episode, runId: `run-v1-${"a".repeat(64)}`};
    const unavailable = createPActualMediaReviewTransport({context, routeClients: {lunaClient: {call: async () => { throw new Error("text route must not be promoted to media review"); }}}});
    await assert.rejects(() => unavailable({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [{}]}), error => error.code === "AUTH_UNAVAILABLE");

    const frame = Buffer.from("fixture frame bytes"), audio = Buffer.from("fixture wav bytes");
    fs.writeFileSync(path.join(root, "frame.jpg"), frame); fs.writeFileSync(path.join(root, "stem.wav"), audio);
    const frameHash = await digest(frame), audioHash = await digest(audio), producerId = "producer-session", producerRequestId = "producer-request";
    const actualMediaReviewTransport = async ({packets}) => {
      assert.equal(packets[0].frames[0].sha256, `sha256:${frameHash}`);
      assert.equal(packets[0].audio[0].sha256, `sha256:${audioHash}`);
      return {producerId, producerRequestId, reviewerId: "reviewer-session", requestId: "review-request", responseId: "review-response",
        route: {provider: "agent-space", model: "gpt-6-luna", reasoningEffort: "high", mayAccept: false}, observedAt: new Date().toISOString(), verdict: "PASS", findings: [],
        observedMediaHashes: {frames: [frameHash], audio: [audioHash]}};
    };
    const transport = createPActualMediaReviewTransport({context, routeClients: {}, services: {actualMediaReviewTransport}});
    const packet = {itemId: "assembled-final", path: "frame.jpg", sha256: frameHash, mediaType: "video/mp4",
      framePackets: [{path: "frame.jpg", sha256: frameHash, mediaType: "image/jpeg"}],
      audioStems: [{path: "stem.wav", sha256: audioHash, mediaType: "audio/wav", source: "P11-audited-chapter-audio"}]};
    const result = await transport({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [packet], producerId, producerRequestId});
    assert.equal(result.responseId, "review-response");
    fs.writeFileSync(path.join(root, "frame.jpg"), "changed");
    await assert.rejects(() => transport({episodeId: episode, runId: context.runId, scope: "P12_FINAL", packets: [packet], producerId, producerRequestId}), error => error.code === "STALE_CHECKPOINT");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
