import test from "node:test";
import assert from "node:assert/strict";
import {FIXTURE_RANGE_LABEL, assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {producePDeliveryPackage} from "./lib/p_delivery_packaging.mjs";

const fixtureEpisode = () => assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]);

test("P12 packaging requires current independently reviewed measured inputs and real package producers", async () => {
  const episode = fixtureEpisode(), runId = `run-v1-${"b".repeat(64)}`;
  const context = {root: process.cwd(), stageId: "P12", episode, runId, stageRunId: "stage-fixture"};
  const assembly = {episodeId: episode, runId, assemblyRunId: "assembly-fixture", finalHash: "a".repeat(64)};
  const chapterAudit = {episodeId: episode, runId};
  const review = {verdict: "PASS", reviewId: "review-fixture"};
  await assert.rejects(() => producePDeliveryPackage({context, assembly, chapterAudit, chapterReview: review, independentReview: review,
    audioEvidence: {status: "PASS", measured: true, finalSha256: assembly.finalHash}, services: {}}), error => error.code === "MISSING_FIELD");
  await assert.rejects(() => producePDeliveryPackage({context, assembly, chapterAudit, chapterReview: review, independentReview: review,
    audioEvidence: {status: "PASS", measured: false, finalSha256: assembly.finalHash}, services: {collectDeliveryPackageInputs: () => ({})}}), error => error.code === "MISSING_FIELD");
});
