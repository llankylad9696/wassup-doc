import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import test from "node:test";
import {SHIP_BOOTSTRAP_INPUTS, SHIP_SNAPSHOT_INPUTS, assertShipBootstrapInputs, assertShipSnapshotInputs, snapshotReceiptState} from "../../build/tools/lib/ship_phase_reuse.mjs";

const source = fs.readFileSync(new URL("./ship_release.sh", import.meta.url), "utf8");
const preship = fs.readFileSync(new URL("./preship_check.sh", import.meta.url), "utf8");
const release = fs.readFileSync(new URL("../../build/tools/engine_release.mjs", import.meta.url), "utf8");
const hash = "a".repeat(64);

test("qualification snapshot uses a closed input table", () => {
  const inputs = Object.fromEntries(SHIP_SNAPSHOT_INPUTS.map(name => [name, hash]));
  assert.equal(assertShipSnapshotInputs(inputs), inputs);
  assert.throws(() => assertShipSnapshotInputs({...inputs, undeclared: hash}), /SHIP_UNDECLARED_INPUT/);
  const missing = {...inputs}; delete missing[SHIP_SNAPSHOT_INPUTS[0]];
  assert.throws(() => assertShipSnapshotInputs(missing), /SHIP_UNDECLARED_INPUT/);
  assert.throws(() => assertShipSnapshotInputs({...inputs, [SHIP_SNAPSHOT_INPUTS[0]]: "unhashed"}), /SHIP_UNDECLARED_INPUT/);
});

test("preship bootstrap uses a closed input table and records only after its gates", () => {
  const inputs = Object.fromEntries(SHIP_BOOTSTRAP_INPUTS.map(name => [name, hash]));
  assert.equal(assertShipBootstrapInputs(inputs), inputs);
  assert.throws(() => assertShipBootstrapInputs({...inputs, extra: hash}), /SHIP_UNDECLARED_INPUT/);
  const guard = preship.indexOf("preship_untracked_guard.mjs");
  const check = preship.indexOf("bootstrap-check");
  const scan = preship.indexOf("check_undefined_identifiers.mjs");
  const record = preship.indexOf("bootstrap-record");
  assert(guard >= 0 && guard < check && check < scan && scan < record);
});

test("snapshot receipt reuses unchanged inputs and invalidates changed or expired inputs", () => {
  const now = Date.parse("2026-10-13T12:00:00Z");
  const bytes = Buffer.from(JSON.stringify({target: {slug: "fixture", episodeId: "EP123"}, rows: [{status: "qualified", expiresAt: "2026-10-14T00:00:00Z"}]}));
  const receipt = {identity: hash, recordedAt: "2026-10-13T11:00:00Z", outputSha256: crypto.createHash("sha256").update(bytes).digest("hex"), outputBase64: bytes.toString("base64")};
  const args = {identity: hash, slug: "fixture", episode: "EP123", now};
  assert.equal(snapshotReceiptState(receipt, args).reused, true);
  assert.equal(snapshotReceiptState(receipt, {...args, identity: "b".repeat(64)}).reused, false);
  assert.equal(snapshotReceiptState(receipt, {...args, now: Date.parse("2026-10-14T00:00:00Z")}).reused, false);
  assert.equal(snapshotReceiptState({...receipt, outputSha256: "b".repeat(64)}, args).reused, false);
});

test("ship restores a current snapshot before re-export and skips a completed release", () => {
  const restore = source.indexOf('ship_phase_reuse.mjs" check');
  const exportStep = source.indexOf("export_provider_qualification.mjs", restore);
  const record = source.indexOf('ship_phase_reuse.mjs" record', exportStep);
  assert(restore >= 0 && restore < exportStep && exportStep < record);
  assert.match(source, /SHIP_PHASE_REUSED engine:release/);
  assert.match(source, /SHIP_PHASE_REUSED channel_sync/);
  assert.match(source, /SHIP_PHASE_REUSED adopt/);
  assert.match(source, /adopted\.tagName !== tag \|\| current !== hash/);
  assert.match(release, /RELEASE_SUITE_REUSED.*source=preship/);
});

test("a failed preship pool exits before validation evidence is recorded", () => {
  assert.match(preship, /\[ "\$rc" -eq 0 \] \|\| exit "\$rc"[\s\S]*VALIDATION_RECORDED preship/);
  assert.match(source, /preship FAILED \(release not started\)/);
});
