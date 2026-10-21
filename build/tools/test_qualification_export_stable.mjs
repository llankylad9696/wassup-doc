#!/usr/bin/env node
// A re-export that differs from the installed projection only in issuedAt keeps the installed bytes, so the release identity
// (qualificationProjectionDigest) does not change for an unchanged qualification state (2026-10-21: a 28-minute engine:release
// re-ran for an unchanged engine because issuedAt alone changed).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {sameProjectionExceptIssuedAt} from "./export_provider_qualification.mjs";
import {snapshotBytes} from "./lib/provider_qualification_release.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const temp = makeTestTempDir("qes-");
try {
  const file = path.join(temp, "provider_qualification_release.json");
  const snapshot = {schemaVersion: 4, sourceKind: "W287", target: {slug: "x", episodeId: "EP001"}, generation: 1, issuedAt: "2026-10-21T17:56:10.942Z",
    rows: [{providerId: "a", status: "qualified", expiresAt: "2026-10-28T00:00:00.000Z"}, {providerId: "b", status: "absent", reason: "missing"}]};
  assert.equal(sameProjectionExceptIssuedAt(file, snapshot), false, "no installed projection means write");
  fs.writeFileSync(file, snapshotBytes(snapshot));
  assert.equal(sameProjectionExceptIssuedAt(file, {...snapshot, issuedAt: "2026-10-21T19:06:05.201Z"}), true, "only issuedAt differs: keep the installed bytes");
  assert.equal(sameProjectionExceptIssuedAt(file, {...snapshot, issuedAt: "2026-10-21T19:06:05.201Z", rows: snapshot.rows.slice(1)}), false, "a row change writes");
  assert.equal(sameProjectionExceptIssuedAt(file, {...snapshot, rows: [{...snapshot.rows[0], expiresAt: "2026-10-29T00:00:00.000Z"}, snapshot.rows[1]]}), false, "a validity change writes");
  fs.writeFileSync(file, "not json");
  assert.equal(sameProjectionExceptIssuedAt(file, snapshot), false, "an unreadable installed projection is rewritten");
  const source = fs.readFileSync(new URL("./export_provider_qualification.mjs", import.meta.url), "utf8");
  assert.match(source, /if\(!sameProjectionExceptIssuedAt\(outputFile,snapshot\)\)\{/u, "the export writes only when the projection changed beyond issuedAt");
} finally { removeTempDirSafe(temp); }
console.log("test_qualification_export_stable: PASS");
