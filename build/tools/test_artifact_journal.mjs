import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {appendArtifactJournalEntry, indexArtifactJournal, readArtifactJournal, validateArtifactJournalEntry} from "./lib/artifact_journal.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("artifact-journal-");
const hash = value => `sha256:${crypto.createHash("sha256").update(value).digest("hex")}`;
const workUnitId = `work-v1-${"a".repeat(64)}`;
const makeEntry = ({id = crypto.randomUUID(), status = "completed", attempt = 1, manifest = hash("manifest"), startedAt = "2026-10-02T10:00:00.000Z", completedAt = "2026-10-02T10:00:01.000Z"} = {}) => ({
  schemaVersion: "ArtifactJournalEntryV1",
  journalEntryId: id,
  workUnitId,
  inputHashes: {script: hash("script")},
  outputManifestHash: manifest,
  status,
  attempt,
  recoveryAction: null,
  startedAt,
  completedAt: status === "started" ? null : completedAt,
});

try {
  const started = makeEntry({status: "started"});
  const complete = makeEntry({status: "completed"});
  assert.equal(validateArtifactJournalEntry(started).ok, true);
  assert.equal(validateArtifactJournalEntry({...complete, candidatePayload: {url: "https://private.invalid/media"}}).ok, false);
  assert.equal(appendArtifactJournalEntry({root, entry: started}).appended, true);
  assert.equal(appendArtifactJournalEntry({root, entry: complete}).appended, true);
  const entries = readArtifactJournal({root});
  assert.deepEqual(entries.map(row => row.status), ["started", "completed"]);
  assert.deepEqual(indexArtifactJournal(entries).byWorkUnitId.get(workUnitId).map(row => row.attempt), [1, 1]);
  assert.equal(appendArtifactJournalEntry({root, entry: complete}).appended, false);
  assert.throws(() => appendArtifactJournalEntry({root, entry: makeEntry({manifest: hash("different")})}), /conflicts/);
  const raw = fs.readFileSync(path.join(root, "build/runtime/stage_journal/artifacts.jsonl"), "utf8");
  assert.match(raw, /outputManifestHash/);
  assert.doesNotMatch(raw, /candidatePayload|private\.invalid|media bytes/i);
  assert.equal(raw.trimEnd().split("\n").length, 2);
  console.log("ARTIFACT JOURNAL PASS: ordered hash-only append, replay/index, idempotent duplicate, and conflict rejection");
} finally {
  removeTempDirSafe(root);
}
