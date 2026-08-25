#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {runWithS15RestoredResidualPreflight} from "./lib/autopilot_s15_restored_residual_preflight.mjs";
import {runS15RestoredResidualAutopilotOnce} from "./autopilot_s15_resume.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-restored-preflight-"));

{
  let runs = 0;
  const supervisor = {root, run: () => { runs += 1; return {status: "idle"}; }};
  const result = runWithS15RestoredResidualPreflight({
    supervisor,
    prepare: () => ({ok: true, applicable: false, prepared: false}),
  });
  assert.equal(result.status, "idle");
  assert.equal(runs, 1);
}

{
  let runs = 0;
  const supervisor = {root, run: () => { runs += 1; return {status: "unexpected"}; }};
  const result = runWithS15RestoredResidualPreflight({
    supervisor,
    options: {dryRun: true},
    prepare: () => ({
      ok: true,
      applicable: true,
      prepared: false,
      wouldPrepare: true,
      status: "restored-residual-provider-free-handoff-planned",
    }),
  });
  assert.equal(result.status, "planned");
  assert.equal(result.providerCalls, 0);
  assert.equal(result.networkRequests, 0);
  assert.equal(result.transmissionOpened, false);
  assert.equal(runs, 0, "dry-run preflight never enters the mutating supervisor");
}

{
  let runs = 0;
  const supervisor = {root, run: () => { runs += 1; return {status: "unexpected"}; }};
  const result = runWithS15RestoredResidualPreflight({
    supervisor,
    prepare: () => ({
      ok: false,
      applicable: true,
      blocked: true,
      status: "restored-residual-canonical-manifest-conflict",
      reason: "fixture drift",
    }),
  });
  assert.equal(result.status, "repair-required");
  assert.equal(result.stage, "S15");
  assert.match(result.error, /fixture drift/);
  assert.equal(runs, 0);
}

{
  let runs = 0;
  const supervisor = {root, run: () => { runs += 1; return {status: "unexpected"}; }};
  const result = runWithS15RestoredResidualPreflight({
    supervisor,
    prepare: () => ({
      ok: true,
      applicable: true,
      requiresExternalReview: true,
      status: "restored-residual-external-review-pending",
      reason: "one exact unit still needs inference",
    }),
  });
  assert.equal(result.status, "parked");
  assert.equal(result.providerCalls, 0);
  assert.equal(runs, 0);
}

{
  let runs = 0;
  const supervisor = {root, run: () => { runs += 1; return {status: "progressed"}; }};
  const result = runWithS15RestoredResidualPreflight({
    supervisor,
    prepare: () => ({
      ok: true,
      applicable: true,
      prepared: true,
      status: "restored-residual-continuation-compiled",
      result: {
        manifestPath: "assets/history/_review/typed_review_gap_recovery.continuation.json",
        manifestSha256: "a".repeat(64),
        planIdentity: "b".repeat(64),
        exactUnitCount: 3,
      },
    }),
  });
  assert.equal(result.status, "progressed");
  assert.equal(result.restoredResidualPreflight.prepared, true);
  assert.equal(result.restoredResidualPreflight.exactUnitCount, 3);
  assert.equal(runs, 1);
}

{
  let authorityCalls = 0;
  let runs = 0;
  const supervisor = {
    root,
    inspectBoundary: () => ({job: {jobId: "other", episode: "EP003", state: {}}}),
    run: () => { runs += 1; return {status: "idle"}; },
  };
  const result = runS15RestoredResidualAutopilotOnce({
    supervisor,
    authorityResolver: () => { authorityCalls += 1; return null; },
  });
  assert.equal(result.status, "idle");
  assert.equal(authorityCalls, 0, "unrelated jobs bypass the recovery authority lookup");
  assert.equal(runs, 1);
}

fs.rmSync(root, {recursive: true, force: true});
console.log("s15 restored residual autopilot preflight: PASS");
