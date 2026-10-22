import {test, before, after} from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {assertFixtureEpisode} from "./lib/fixture_episode.mjs";
import {computeEngineTreeHash} from "./lib/engine_tree.mjs";
import {exactDigest, inventoryBindings, readQualificationLineage, readQualificationPredecessor, resolveQualificationLineageLocation, snapshotBytes, validateProviderQualificationSnapshot, validateQualificationInventory} from "./lib/provider_qualification_release.mjs";
import {planQualificationMigrationRoot, commitQualificationMigrationRoot} from "./lib/provider_qualification_migration_root.mjs";
import {exportProviderQualification, assertQualificationLineageAbsent, validateGenesisProjection, GENESIS_PREDECESSOR} from "./export_provider_qualification.mjs";
import {createW705dAdoptedProviderChannelFixture} from "./fixtures/w705d/adopted_provider_channel.mjs";
import {probeLineageState} from "./supervisor_probe.mjs";

let fixture, fresh, genesisTagE = null;
before(() => { fixture = createW705dAdoptedProviderChannelFixture(); fresh = createW705dAdoptedProviderChannelFixture({seedLineage: false}); });
after(() => { fresh?.cleanup(); fixture?.cleanup(); });
const ep = n => assertFixtureEpisode(["EP", "9", String(n)].join(""), "exercise W449 genesis fixtures");
const sha = text => crypto.createHash("sha256").update(text).digest("hex");
const outputFileOf = fx => path.join(fx.engineRoot, "build/audit/provider_qualification_release.json");
const exportOn = (fx, episode, extra = {}) => exportProviderQualification({root: fx.engineRoot, engineRoot: fx.engineRoot, sourceRoot: fx.engineRoot, sourceReceipts: path.join(fx.engineRoot, "plan/orders/W287/receipts"), targetRoot: fx.channelRoot, targetSlug: fx.target.slug, targetEpisode: episode, outputFile: outputFileOf(fx), ...extra});
const exportFor = (episode, extra = {}) => exportOn(fixture, episode, extra);
const outputFile = () => outputFileOf(fixture);
const git = (root, args) => {
  const result = spawnSync("git", args, {cwd: root, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, TEMP: fixture.processTemp, TMP: fixture.processTemp, TMPDIR: fixture.processTemp}});
  assert.equal(result.error, undefined, "git failed: " + result.error?.message);
  assert.equal(result.status, 0, "git failed: " + result.stderr);
  return String(result.stdout || "").trim();
};

test("genesis export writes generation zero with zero qualified providers", {timeout: 120000}, () => {
  const EP_A = ep(61), before = git(fresh.channelRoot, ["status", "--porcelain"]);
  const snapshot = exportOn(fresh, EP_A, {genesis: true}), registry = JSON.parse(fs.readFileSync(path.join(fresh.engineRoot, "build/config/provider_registry.json"), "utf8")), contracts = JSON.parse(fs.readFileSync(path.join(fresh.engineRoot, "build/config/provider_contracts.json"), "utf8")), inventory = inventoryBindings(registry, contracts);
  assert.equal(snapshot.generation, 0);
  assert.deepEqual(snapshot.predecessor, GENESIS_PREDECESSOR);
  assert.equal(snapshot.schemaVersion, 3);
  assert.equal(snapshot.sourceKind, "W287");
  assert.deepEqual(snapshot.target, {slug: fresh.target.slug, episodeId: EP_A});
  assert.equal(snapshot.rows.length, registry.providers.length);
  assert.equal(snapshot.rows.filter(row => row.status === "qualified").length, 0);
  for (const row of snapshot.rows) {
    const binding = inventory.find(item => item.providerId === row.providerId);
    if (binding.contractHash === null) assert.deepEqual(row, {providerId: row.providerId, status: "unqualified", contractHash: null, reason: "contract-unavailable"});
    else assert.deepEqual(row, {providerId: row.providerId, status: "unqualified", contractHash: binding.contractHash, reason: "unqualified"});
  }
  assert.equal(validateProviderQualificationSnapshot(snapshot, {target: snapshot.target, allowExpired: true}).ok, true);
  assert.equal(validateQualificationInventory(snapshot, registry, contracts), true);
  assert.deepEqual(validateGenesisProjection(snapshot, {target: snapshot.target}), {ok: true, errors: []});
  assert.equal(snapshot.validatorEngineTreeHash, computeEngineTreeHash(fresh.engineRoot).hash);
  assert.equal(snapshot.policyHash, sha(fs.readFileSync(path.join(fresh.engineRoot, "build/config/provider_qualification_policy.json"))));
  assert.equal(snapshot.sourceHashes.receipts, sha(JSON.stringify([])));
  assert.deepEqual(fs.readFileSync(outputFileOf(fresh)), snapshotBytes(snapshot));
  assert.throws(() => readQualificationLineage({root: fresh.channelRoot, target: snapshot.target}), error => error.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED");
  assert.equal(git(fresh.channelRoot, ["status", "--porcelain"]), before);
  const firstContract = snapshot.rows.find(row => row.contractHash !== null);
  const qualified = structuredClone(snapshot);
  qualified.rows[snapshot.rows.indexOf(firstContract)] = {providerId: firstContract.providerId, status: "qualified", contractHash: firstContract.contractHash, receiptHash: "a".repeat(64), docsHash: "b".repeat(64), requestHash: "c".repeat(64), responseHash: "d".repeat(64), observedAt: snapshot.issuedAt, expiresAt: snapshot.issuedAt};
  const invalidQualified = validateGenesisProjection(qualified, {target: snapshot.target});
  assert.equal(invalidQualified.ok, false);
  assert.match(invalidQualified.errors.join("; "), /must not qualify any provider|snapshot validation/);
  const wrongGeneration = structuredClone(snapshot);
  wrongGeneration.generation = 1;
  wrongGeneration.predecessor = {generation: 0, digest: "a".repeat(64), adoptionDigest: "a".repeat(64)};
  const invalidGeneration = validateGenesisProjection(wrongGeneration, {target: snapshot.target});
  assert.equal(invalidGeneration.ok, false);
  assert.ok(invalidGeneration.errors.some(error => /generation must be 0/.test(error)));
});

test("genesis export refuses an existing lineage and a predecessor file", {timeout: 120000}, () => {
  assert.throws(() => exportFor(fixture.target.episodeId, {genesis: true}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
  assert.equal(fs.existsSync(outputFile()), false);
  const EP_B = ep(62);
  assert.throws(() => exportFor(EP_B, {genesis: true, predecessorFile: path.join(fixture.channelRoot, "build/runtime/engine_release_adoption.json")}), error => error.code === "QUALIFICATION_GENESIS_REFUSED" && error.message === "genesis export takes no predecessor file");
  assert.throws(() => assertQualificationLineageAbsent({root: fixture.channelRoot, target: fixture.target}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
});

test("genesis export refuses a one-sided lineage state", {timeout: 120000}, () => {
  const EP_C = ep(63), dir = path.join(fixture.channelRoot, "research/channel/provider-qualification", EP_C), file = path.join(dir, "lineage.jsonl");
  fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(file, "{}\n");
  try { assert.throws(() => exportFor(EP_C, {genesis: true}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT"); }
  finally { fs.rmSync(file); fs.rmdirSync(dir); }
});

test("normal export still refuses a missing lineage", {timeout: 120000}, () => {
  const EP_D = ep(64);
  assert.throws(() => exportOn(fresh, EP_D), error => error.code === "QUALIFICATION_LINEAGE_MIGRATION_REQUIRED");
  assert.equal(fs.existsSync(outputFileOf(fresh)), false);
});

test("exporter CLI passes --genesis through", {timeout: 120000}, () => {
  // Reuse the still-unseeded fixture before the migration-root test advances it.
  const cli = fresh;
  const EP_F = ep(66), repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), script = path.join(repoRoot, "build/tools/export_provider_qualification.mjs");
  const argsFor = (fx, episode) => ["--engine-root", fx.engineRoot, "--source-root", fx.engineRoot, "--source-receipts", path.join(fx.engineRoot, "plan/orders/W287/receipts"), "--target-root", fx.channelRoot, "--target-slug", fx.target.slug, "--target-episode", episode, "--genesis", "--output", outputFileOf(fx)];
  const env = {...process.env, TEMP: cli.processTemp, TMP: cli.processTemp, TMPDIR: cli.processTemp};
  fs.rmSync(outputFileOf(cli), {force: true});
  const good = spawnSync(process.execPath, [script, ...argsFor(cli, EP_F)], {cwd: cli.engineRoot, encoding: "utf8", windowsHide: true, shell: false, env});
  assert.equal(good.error, undefined, good.error?.message); assert.equal(good.status, 0, good.stderr);
  assert.equal(JSON.parse(fs.readFileSync(outputFileOf(cli), "utf8")).target.episodeId, EP_F);
  fs.rmSync(outputFileOf(cli));
  const bad = spawnSync(process.execPath, [script, ...argsFor(fixture, fixture.target.episodeId)], {cwd: fixture.engineRoot, encoding: "utf8", windowsHide: true, shell: false, env: {...process.env, TEMP: fixture.processTemp, TMP: fixture.processTemp, TMPDIR: fixture.processTemp}});
  assert.equal(bad.error, undefined, bad.error?.message); assert.equal(bad.status, 1); assert.match(bad.stderr, /^qualification export refused: QUALIFICATION_GENESIS_REFUSED: /m);
});

test("normal export extends a migration root to generation one", {timeout: 120000}, () => {
  const EP_E = ep(65), genesis = exportOn(fresh, EP_E, {genesis: true});
  assert.equal(genesis.generation, 0);
  git(fresh.engineRoot, ["add", "-f", "--", "build/audit/provider_qualification_release.json"]);
  git(fresh.engineRoot, ["commit", "-q", "-m", "fixture W449 genesis projection", "--", "build/audit/provider_qualification_release.json"]);
  const commit = git(fresh.engineRoot, ["rev-parse", "HEAD"]), tree = computeEngineTreeHash(fresh.engineRoot, commit).hash, projectionDigest = exactDigest(fs.readFileSync(outputFileOf(fresh)));
  const tag = "engine-release-" + tree + "-" + projectionDigest;
  git(fresh.engineRoot, ["tag", "-a", tag, "-m", "engineTreeHash=" + tree, "-m", "qualificationProjectionDigest=" + projectionDigest, commit]);
  genesisTagE = tag;
  const plan = planQualificationMigrationRoot({engineRoot: fresh.engineRoot, targetRoot: fresh.channelRoot, targetSlug: fresh.target.slug, targetEpisode: EP_E, releaseTag: tag, engineTreeHash: tree, projectionDigest});
  assert.deepEqual(plan.manifest.qualifiedProviders, []);
  const d = plan.manifest.manifestDigest, statement = "I approve qualification migration root " + d + " for " + fresh.target.slug + " " + EP_E + " with projection " + projectionDigest + ", engine " + tree + ", release " + tag + ".";
  const record = {schemaVersion: 1, verbatimUserStatement: statement, statementSha256: sha(statement), sourceMessageId: "synthetic:w449-genesis-fixture", approvedAt: "2026-10-09T00:00:00.000Z", target: plan.manifest.target, manifestDigest: d, projectionDigest, releaseTag: tag, engineTreeHash: tree};
  const recordPath = path.join(fresh.channelRoot, "build/runtime/authorizations", "qualification-migration-root-" + EP_E + ".json");
  fs.mkdirSync(path.dirname(recordPath), {recursive: true}); fs.writeFileSync(recordPath, JSON.stringify(record, null, 2) + "\n");
  const result = commitQualificationMigrationRoot({plan, authorization: {recordPath}});
  assert.equal(result.replay, false);
  const predecessor = readQualificationPredecessor({root: fresh.channelRoot, target: {slug: fresh.target.slug, episodeId: EP_E}});
  assert.equal(predecessor.generation, 0); assert.equal(predecessor.digest, d); assert.equal(predecessor.adoptionDigest, d); assert.equal(predecessor.identity, null);
  const next = exportOn(fresh, EP_E);
  assert.equal(next.generation, 1);
  assert.deepEqual(next.predecessor, {generation: 0, digest: d, adoptionDigest: d});
  assert.equal(validateProviderQualificationSnapshot(next, {target: next.target, allowExpired: true}).ok, true);
  assert.deepEqual(probeLineageState(fresh.channelRoot), {state: "migration-root", rootEpisodeId: EP_E});
  assert.throws(() => exportOn(fresh, EP_E, {genesis: true}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
});

test("later episodes inherit the channel lineage without a new migration root", {timeout: 120000}, () => {
  const EP_E = ep(65), EP_G = ep(67), slug = fresh.target.slug;
  assert.deepEqual(resolveQualificationLineageLocation({root: fresh.channelRoot, target: {slug, episodeId: EP_G}}), {slug, episodeId: EP_E, ledgerPath: `research/channel/provider-qualification/${EP_E}/lineage.jsonl`, refName: `refs/wassup-doc/provider-qualification/${slug}/${EP_E}`});
  const later = readQualificationPredecessor({root: fresh.channelRoot, target: {slug, episodeId: EP_G}}), root = readQualificationPredecessor({root: fresh.channelRoot, target: {slug, episodeId: EP_E}});
  for (const key of ["generation", "digest", "adoptionDigest", "identity", "anchorOid"]) assert.deepEqual(later[key], root[key]);
  const inherited = exportOn(fresh, EP_G);
  assert.equal(inherited.generation, 1); assert.deepEqual(inherited.target, {slug, episodeId: EP_G});
  assert.deepEqual(inherited.predecessor, {generation: root.generation, digest: root.digest, adoptionDigest: root.adoptionDigest});
  assert.throws(() => exportOn(fresh, EP_G, {genesis: true}), error => error.code === "QUALIFICATION_GENESIS_REFUSED");
  const [, engineTreeHash, projectionDigest] = genesisTagE.match(/^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/);
  assert.throws(() => planQualificationMigrationRoot({engineRoot: fresh.engineRoot, targetRoot: fresh.channelRoot, targetSlug: slug, targetEpisode: EP_G, releaseTag: genesisTagE, engineTreeHash, projectionDigest}), error => error.code === "MIGRATION_ROOT_CONFLICT" && new RegExp(`already has a qualification lineage rooted at ${EP_E}`).test(error.message));
  const dir = path.join(fresh.channelRoot, "research/channel/provider-qualification", EP_G), file = path.join(dir, "lineage.jsonl");
  fs.mkdirSync(dir, {recursive: true}); fs.writeFileSync(file, "{}\n");
  try { assert.throws(() => readQualificationLineage({root: fresh.channelRoot, target: {slug, episodeId: EP_G}}), error => error.code === "QUALIFICATION_LINEAGE_CORRUPT" && /more than one qualification lineage/.test(error.message)); }
  finally { fs.rmSync(file); fs.rmdirSync(dir); }
});
