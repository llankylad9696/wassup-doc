import assert from "node:assert/strict";
import {summarizeS12ProviderTiming} from "./lib/s12_provider_timing.mjs";

const summary = summarizeS12ProviderTiming({
  slot: {
    providersAttempted: [
      {provider: "pexels", status: "ok", returnedCount: 3, startedAt: "2026-10-01T00:00:00.000Z", finishedAt: "2026-10-01T00:00:02.000Z", durationMs: 2000},
      {provider: "pexels", status: "error", returnedCount: 0, error: "HTTP 429 api_key=must-not-persist", durationMs: 500},
    ],
    candidates: [{provider: "pexels"}, {provider: "pexels"}],
  },
});

assert.deepEqual(summary.pexels, {
  jobs: 2,
  successfulJobs: 1,
  positiveJobs: 1,
  returnedCount: 3,
  candidates: 2,
  failuresByCode: {"http-429": 1},
  firstStartedAt: "2026-10-01T00:00:00.000Z",
  lastFinishedAt: "2026-10-01T00:00:02.000Z",
  hitRate: 0.5,
  candidatesPerJob: 1.5,
  retainedCandidates: 2,
  timing: {samples: 2, medianMs: 500, p95Ms: 2000, maxMs: 2000},
});

const poolSummary = summarizeS12ProviderTiming({slot: {candidates: [{provider: "pixabay"}]}}, [{
  providerId: "pixabay",
  requests: [
    {status: "complete", returnedCount: 1, startedAt: "2026-10-01T01:00:00.000Z", finishedAt: "2026-10-01T01:00:00.250Z", durationMs: 250},
    {status: "provider-exhausted", returnedCount: 0, failureProof: {code: "rate-limited"}},
  ],
}]);
assert.equal(poolSummary.pixabay.jobs, 2);
assert.equal(poolSummary.pixabay.timing.p95Ms, 250);
assert.deepEqual(poolSummary.pixabay.failuresByCode, {"rate-limited": 1});
assert.equal(JSON.stringify(summary).includes("must-not-persist"), false);
console.log("S12 provider timing summary: PASS");
