import {FIXTURE_RANGE_LABEL} from "./lib/fixture_episode.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {AutopilotSupervisor, rebuildSupervisorStateProjection} from "./lib/autopilot_supervisor.mjs";
import {readArtifactJournal} from "./lib/artifact_journal.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("supervisor-state-reference-");
const jobId = "job-reference-test";
try {
  const job = {jobId, episode: FIXTURE_RANGE_LABEL.split("-").at(-1), state: {status: "claimed"}};
  const supervisor = new AutopilotSupervisor({root, executor: async () => ({ok: true}), now: () => Date.parse("2026-10-02T10:00:00.000Z")});
  const staleProjection = structuredClone(job);
  const patch = {
    status: "claimed",
    materialized: {candidateIds: ["cand-alpha"], marker: "candidate-payload-must-not-enter-journal"},
  };
  supervisor.persist(path.join(root, "production/jobs", jobId), job, patch);
  const firstRef = job.state.artifactJournalRef;
  // Simulate a crash after the journal append but before the small job projection was published.
  supervisor.persist(path.join(root, "production/jobs", jobId), staleProjection, patch);
  assert.deepEqual(staleProjection.state.artifactJournalRef, firstRef);

  const entries = readArtifactJournal({root});
  assert.equal(entries.length, 1);
  assert.equal(entries[0].status, "completed");
  assert.equal(job.state.artifactJournalRef.outputManifestHash, entries[0].outputManifestHash);
  const journalBytes = fs.readFileSync(path.join(root, "build/runtime/stage_journal/artifacts.jsonl"), "utf8");
  assert.doesNotMatch(journalBytes, /cand-alpha|candidate-payload-must-not-enter-journal/);

  const manifestPath = path.join(root, "build/runtime/stage_journal/manifests", `${entries[0].outputManifestHash.slice("sha256:".length)}.json`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.equal(manifest.schemaVersion, "SupervisorStatePatchV1");
  assert.deepEqual(manifest.patch.materialized.candidateIds, ["cand-alpha"]);
  const projection = rebuildSupervisorStateProjection({root, jobId, initialState: {status: "queued"}});
  assert.equal(projection.status, "claimed");
  assert.deepEqual(projection.materialized.candidateIds, ["cand-alpha"]);
  assert.equal(projection.artifactJournalRef.outputManifestHash, entries[0].outputManifestHash);
  console.log("SUPERVISOR STATE REFERENCE PASS: manifest-first durable patch, hash-only journal reference, and replayed projection");
} finally {
  removeTempDirSafe(root);
}
