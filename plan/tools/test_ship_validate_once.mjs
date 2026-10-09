import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {checkValidation, main, recordValidation, validationIdentityDigest} from "./ship_validation_record.mjs";
import {freshReceipts, FRESH_RECEIPT_IDENTITY_MAX_AGE_MS, FRESH_RECEIPT_MAX_AGE_MS} from "./bootstrap_qualification_lineage.mjs";
import {receiptIdentityFor} from "../../build/tools/lib/provider_qualification_release.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const at = Date.parse("2026-10-09T12:00:00.000Z"), F = "f".repeat(64), G = "e".repeat(64);
const identity = () => ({kind: "PreshipIdentityV1", engineTreeHash: "a".repeat(64), packageLockSha256: "b".repeat(64), preshipScriptSha256: "c".repeat(64), nodeVersion: "v0", platform: "x"});
const writeReceipt = (dir, id, recordedAt) => {const row = {providerId: id, probeType: "live", verdict: "PASS", recordedAt}, bytes = Buffer.from(JSON.stringify(row)); fs.writeFileSync(path.join(dir, `${id}.live.receipt.json`), bytes); return {row, bytes};};

test("preship pass is reused only while its identity and ceiling hold", () => {
  const temp = makeTestTempDir("ship-validate-once-");
  try {
    const engineRoot = path.join(temp, "engine"), releaseRoot = path.join(temp, "release"); fs.mkdirSync(engineRoot, {recursive: true}); fs.mkdirSync(releaseRoot, {recursive: true});
    const id = identity(); assert.deepEqual(checkValidation({engineRoot, releaseRoot, now: at, identity: id}), {status: "required", reason: "absent"});
    recordValidation({engineRoot, releaseRoot, now: at, identity: id});
    assert.deepEqual(checkValidation({engineRoot, releaseRoot, now: at, identity: id}), {status: "required", reason: "dependencies-missing"});
    fs.mkdirSync(path.join(releaseRoot, "node_modules"), {recursive: true}); fs.writeFileSync(path.join(releaseRoot, "node_modules/.package-lock.json"), "{}");
    assert.deepEqual(checkValidation({engineRoot, releaseRoot, now: at, identity: id}), {status: "reused", identityDigest: validationIdentityDigest(id), recordedAt: new Date(at).toISOString()});
    assert.equal(checkValidation({engineRoot, releaseRoot, now: at, identity: {...id, engineTreeHash: "d".repeat(64)}}).reason, "identity-changed");
    assert.equal(checkValidation({engineRoot, releaseRoot, now: at + 604800000, identity: id}).reason, "ceiling-expired");
    assert.equal(checkValidation({engineRoot, releaseRoot, now: at - 1, identity: id}).reason, "future-dated");
    const file = path.join(engineRoot, "build/runtime/ship/preship_pass.json"), record = JSON.parse(fs.readFileSync(file, "utf8")); record.identityDigest = "0".repeat(64); fs.writeFileSync(file, JSON.stringify(record));
    assert.equal(checkValidation({engineRoot, releaseRoot, now: at, identity: id}).reason, "unreadable");
    assert.equal(main(["check"], {stdout: {write() {}}, stderr: {write() {}}}), 2);
  } finally { removeTempDirSafe(temp); }
});

test("ship release reuses preship, records passes and has no idle escape", (t) => {
  const ship = fs.readFileSync(new URL("./ship_release.sh", import.meta.url), "utf8");
  assert.ok(ship.includes('plan/tools/ship_validation_record.mjs" check --kind preship'));
  assert.ok(ship.includes('record_release_step preship "$step_started_ms" "$step_started_at" not-required'));
  assert.ok(ship.includes('grep -Fq "would stay idle"; then'));
  assert.ok(!ship.includes("SHIP_ALLOW_IDLE"));
  const positions = ['say "preship check"', "check --kind preship", 'plan/tools/preship_check.sh"', 'record --kind preship', 'say "preship completed"'].map(text => ship.indexOf(text));
  assert.ok(positions.every(value => value >= 0)); assert.ok(positions.every((value, index) => index === 0 || positions[index - 1] < value));
  assert.ok(ship.includes("resolveQualificationLineageLocation({root,target:{slug:project.slug,episodeId:null}}).ledgerPath"));
  for (const file of ["./ship_release.sh", "./bootstrap_qualification_lineage.sh"]) {
    const result = spawnSync("bash", ["-n", fileURLToPath(new URL(file, import.meta.url))], {encoding: "utf8", windowsHide: true, shell: false});
    if (result.error?.code === "EPERM") { t.diagnostic("bash spawn not permitted"); continue; }
    assert.equal(result.error, undefined, result.error?.message); assert.equal(result.status, 0, result.stderr);
  }
});

test("bootstrap receipts accept identity-bound receipts for seven days", () => {
  const temp = makeTestTempDir("bootstrap-receipts-");
  try {
    const receiptsDir = temp, a = writeReceipt(receiptsDir, "a", new Date(at - 2 * 86400000).toISOString()), b = writeReceipt(receiptsDir, "b", new Date(at - 2 * 86400000).toISOString()), c = writeReceipt(receiptsDir, "c", new Date(at - 2 * 86400000).toISOString()), d = writeReceipt(receiptsDir, "d", new Date(at - 3600000).toISOString());
    for (const [id, item, fingerprint] of [["a", a, F], ["c", c, F]]) fs.writeFileSync(path.join(receiptsDir, `${id}.live.identity.json`), JSON.stringify(receiptIdentityFor({providerId: id, receiptBytes: item.bytes, receipt: item.row, credentialFingerprint: fingerprint})));
    assert.deepEqual(freshReceipts({receiptsDir, now: at, currentFingerprints: new Map([["a", F], ["b", F], ["c", G], ["d", F]])}), ["a", "d"]);
    assert.equal(FRESH_RECEIPT_IDENTITY_MAX_AGE_MS, 604800000 - 3600000); assert.equal(FRESH_RECEIPT_MAX_AGE_MS, 10800000);
    assert.ok(fs.readFileSync(new URL("./bootstrap_qualification_lineage.sh", import.meta.url), "utf8").includes("s/^LINEAGE_LEDGER //p"));
  } finally { removeTempDirSafe(temp); }
});
