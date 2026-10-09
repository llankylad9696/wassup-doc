import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import crypto from "node:crypto";
import {lineageState, formatState, selectGenesisTag, approvalStatement, freshReceipts, parseArgs, authorizationStatus} from "./bootstrap_qualification_lineage.mjs";
import {exactDigest} from "../../build/tools/lib/provider_qualification_release.mjs";
import {makeTestTempDir, removeTempDirSafe} from "../../build/tools/lib/test_temp.mjs";

const EP = ["EP", "9", "71"].join("");
const h = c => c.repeat(64);
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const writeJson = (file, value) => { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n"); };

test("lineage state classifies absent, migration root and successors", () => {
  const absent = lineageState({root: ".", target: {}, readLineage: () => { throw Object.assign(new Error("absent"), {code: "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED"}); }});
  assert.deepEqual(absent, {state: "absent"});
  assert.throws(() => lineageState({root: ".", target: {}, readLineage: () => { throw Object.assign(new Error("bad"), {code: "QUALIFICATION_LINEAGE_CORRUPT"}); }}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT");
  const releaseTag = "engine-release-" + h("b") + "-" + h("c"), M = {kind: "MigrationRootV1", sequence: 0, generation: 0, manifestDigest: h("a"), manifest: {releaseTag}};
  const migration = lineageState({root: ".", target: {}, readLineage: () => ({tail: M, rows: [M]})});
  assert.deepEqual(migration, {state: "migration-root", manifestDigest: h("a"), releaseTag});
  assert.equal(formatState(absent), "STATE absent");
  assert.equal(formatState(migration), "STATE migration-root manifestDigest=" + h("a") + " releaseTag=" + releaseTag);
  const root = makeTestTempDir("w449-lineage-state-");
  try {
    const projection = {rows: [{status: "qualified"}, {status: "qualified"}, {status: "absent"}]}, bytes = Buffer.from(JSON.stringify(projection)), projectionDigest = exactDigest(bytes);
    const file = path.join(root, "build/audit/provider_qualification_release.json");
    fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, bytes);
    const A = {sequence: 1, generation: 1, acceptedIdentity: {generation: 1, projectionDigest}};
    const successor = lineageState({root, target: {}, readLineage: () => ({tail: A, rows: [M, A]})});
    assert.deepEqual(successor, {state: "accepted", generation: 1, root: "migration-root", qualified: 2});
    assert.equal(formatState(successor), "STATE generation=1 root=migration-root qualified=2");
    const A0 = {sequence: 0, generation: 0, acceptedIdentity: {generation: 0, projectionDigest}};
    const acceptedGenesis = lineageState({root: path.join(root, "missing"), target: {}, readLineage: () => ({tail: A0, rows: [A0]})});
    assert.deepEqual(acceptedGenesis, {state: "accepted", generation: 0, root: "accepted-genesis", qualified: null});
    assert.equal(formatState(acceptedGenesis), "STATE generation=0 root=accepted-genesis qualified=unknown");
  } finally { removeTempDirSafe(root); }
});

test("genesis tag selection prefers the authorized tag then the newest valid tag", () => {
  const tags = [{tag: "t1", createdAt: 10, valid: true}, {tag: "t2", createdAt: 20, valid: true}, {tag: "t3", createdAt: 30, valid: false}];
  assert.equal(selectGenesisTag({tags}), "t2");
  assert.equal(selectGenesisTag({tags, authorizationTag: "t1"}), "t1");
  assert.throws(() => selectGenesisTag({tags, authorizationTag: "t3"}), error => error.code === "BOOTSTRAP_REFUSED");
  assert.equal(selectGenesisTag({tags: []}), null);
  assert.equal(selectGenesisTag({tags: [{tag: "t2", createdAt: 20, valid: true}, {tag: "t0", createdAt: 20, valid: true}]}), "t0");
});

test("approval statement binds every manifest identity", () => {
  const manifest = {manifestDigest: h("1"), target: {slug: "titanic-works", episodeId: EP}, projectionDigest: h("2"), engineTreeHash: h("3"), releaseTag: "engine-release-" + h("3") + "-" + h("2")};
  assert.equal(approvalStatement(manifest), "I approve qualification migration root " + h("1") + " for titanic-works " + EP + " with projection " + h("2") + ", engine " + h("3") + ", release " + manifest.releaseTag + ".");
  for (const value of [manifest.manifestDigest, manifest.target.slug, manifest.target.episodeId, manifest.projectionDigest, manifest.engineTreeHash, manifest.releaseTag]) assert.ok(approvalStatement(manifest).includes(value));
});

test("fresh receipts require a recent live PASS from a production provider", () => {
  const root = makeTestTempDir("w449-fresh-receipts-"), now = Date.parse("2026-10-09T12:00:00.000Z");
  const record = (providerId, age, verdict = "PASS") => ({providerId, probeType: "live", verdict, recordedAt: new Date(now - age).toISOString()});
  try {
    const rows = [["a.live.receipt.json", record("a", 3600000)], ["b.live.receipt.json", record("b", 10800001)], ["c.live.receipt.json", record("c", 3600000, "FAIL")], ["fixture-local.live.receipt.json", record("fixture-local", 3600000)], ["d.live.receipt.json", {providerId: "d", probeType: "live", verdict: "PASS", recordedAt: new Date(now + 60000).toISOString()}]];
    for (const [name, row] of rows) writeJson(path.join(root, name), row);
    fs.writeFileSync(path.join(root, "e.live.receipt.json"), "not json");
    writeJson(path.join(root, "f.fixture.receipt.json"), record("f", 3600000));
    assert.deepEqual(freshReceipts({receiptsDir: root, now}), ["a"]);
    assert.deepEqual(freshReceipts({receiptsDir: path.join(root, "missing"), now}), []);
  } finally { removeTempDirSafe(root); }
});

test("argument parsing is exact", () => {
  assert.deepEqual(parseArgs(["status", "--engine-root", "r", "--channel", "s", "--episode", EP]), {command: "status", options: {"--engine-root": "r", "--channel": "s", "--episode": EP}});
  for (const argv of [["status", "--engine-root", "r", "--channel", "s"], ["status", "--engine-root", "r", "--channel", "s", "--episode", EP, "--force", "x"], ["status", "--engine-root", "r", "--channel", "s", "--channel", "z", "--episode", EP], ["status", "--engine-root", "--channel", "s", "--episode", EP], ["write", "--engine-root", "r"]]) assert.throws(() => parseArgs(argv), error => error.code === "BOOTSTRAP_USAGE");
  assert.throws(() => parseArgs(["record-approval", "--engine-root", "r", "--channel", "s", "--episode", EP, "--release-tag", "t", "--statement-file", "f", "--source-message-id", "m"]), error => error.code === "BOOTSTRAP_USAGE");
});

test("runbook never records approval and guards every write", () => {
  const sh = fs.readFileSync("plan/tools/bootstrap_qualification_lineage.sh", "utf8");
  const ship = fs.readFileSync("plan/tools/ship_release.sh", "utf8");
  for (const forbidden of ["record-approval", "recordMigrationRootAuthorization", "verbatimUserStatement", "--statement-file"]) assert.equal(sh.includes(forbidden), false, "runbook contains " + forbidden);
  for (const line of sh.split(/\r?\n/)) {
    if (line.trimStart().startsWith("#") || line.includes("echo ")) continue;
    if (["plan/tools/ship_release.sh\"", "commit-root", "provider_probe.mjs\" --live", "git -C \"$channel\" add", "git -C \"$channel\" commit"].some(token => line.includes(token))) assert.ok(line.trimStart().startsWith("run "), "unguarded state-changing line: " + line);
  }
  assert.ok(sh.includes("exit 10")); assert.ok(sh.includes("exit 11"));
  assert.ok(sh.indexOf("authorization-status") < sh.indexOf("exit 10"));
  assert.ok(sh.indexOf("exit 10") < sh.indexOf("commit-root --engine-root"));
  assert.ok(sh.includes("set -euo pipefail")); assert.ok(sh.includes("--genesis-release"));
});

test("ship release genesis mode stops before sync and commits the ledger after adoption", t => {
  const ship = fs.readFileSync("plan/tools/ship_release.sh", "utf8");
  assert.ok(ship.includes("--genesis-release) genesis=1; shift ;;"));
  assert.ok(ship.includes("genesis_export[@]"));
  assert.ok(ship.indexOf('[ "$(th "$root" "$relcommit")" = "$hash" ]') < ship.indexOf('echo "GENESIS_RELEASE_TAG=$tag"'));
  assert.ok(ship.indexOf('echo "GENESIS_RELEASE_TAG=$tag"') < ship.indexOf('say "stopping autopilot for $slug"'));
  assert.ok(ship.indexOf('git -C "$channel" add -f build/gate_manifest.json build/gate_evidence') < ship.indexOf('lineage_ledger="research/channel/provider-qualification/$episode/lineage.jsonl"'));
  assert.ok(ship.indexOf('lineage_ledger="research/channel/provider-qualification/$episode/lineage.jsonl"') < ship.indexOf('git -C "$channel" diff --cached --quiet || git -C "$channel" commit'));
  assert.ok(ship.indexOf("\n}\nchannel=") > ship.indexOf("refresh_packet_identity() {"));
  for (const file of ["plan/tools/ship_release.sh", "plan/tools/bootstrap_qualification_lineage.sh"]) {
    const result = spawnSync("bash", ["-n", file], {encoding: "utf8", windowsHide: true, shell: false});
    if (result.error?.code === "EPERM") { t.diagnostic("bash spawn not permitted"); continue; }
    assert.equal(result.error, undefined, result.error?.message); assert.equal(result.status, 0, result.stderr);
  }
});

test("authorization status validates canonical exact records", () => {
  const root = makeTestTempDir("w449-auth-status-"), manifest = {manifestDigest: h("1"), target: {slug: "titanic-works", episodeId: EP}, projectionDigest: h("2"), engineTreeHash: h("3"), releaseTag: "engine-release-" + h("3") + "-" + h("2")}, plan = {manifest}, recordPath = path.join(root, "build/runtime/authorizations", "root.json");
  const statement = approvalStatement(manifest), record = {schemaVersion: 1, verbatimUserStatement: statement, statementSha256: sha(statement), sourceMessageId: "synthetic:w449-test", approvedAt: "2026-10-09T00:00:00.000Z", target: manifest.target, manifestDigest: manifest.manifestDigest, projectionDigest: manifest.projectionDigest, releaseTag: manifest.releaseTag, engineTreeHash: manifest.engineTreeHash};
  try {
    assert.deepEqual(authorizationStatus({plan, recordPath}), {status: "absent"});
    writeJson(recordPath, record);
    assert.deepEqual(authorizationStatus({plan, recordPath}), {status: "valid", releaseTag: manifest.releaseTag});
    fs.writeFileSync(recordPath, JSON.stringify(record));
    assert.throws(() => authorizationStatus({plan, recordPath}), error => error.code === "MIGRATION_AUTHORIZATION_INVALID");
    const wrong = {...record, verbatimUserStatement: "I approve " + manifest.manifestDigest + " for " + EP + " with projection " + manifest.projectionDigest + " engine " + manifest.engineTreeHash};
    wrong.statementSha256 = sha(wrong.verbatimUserStatement); writeJson(recordPath, wrong);
    assert.throws(() => authorizationStatus({plan, recordPath}), error => error.code === "MIGRATION_AUTHORIZATION_INVALID");
  } finally { removeTempDirSafe(root); }
});

