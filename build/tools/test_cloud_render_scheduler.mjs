import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { assertLedgerBudget, chapterRenderShards, classifyRenderError, estimatedCost, recordLedgerCharge, renderShards, verifyAssembly, weightedLeastUsed } from "./cloud_render_scheduler.mjs";
import { collectChapterInputs, readModalWorkspaces } from "./lib/render_providers/provider.mjs";
import { ModalRenderProvider } from "./lib/render_providers/modal.mjs";

const hash = "a".repeat(64);
const config = overrides => ({ enabled: true, backend: "modal", mode: "NORMAL", ceilingUsdPerWorkspaceCycle: 25,
  resources: { cpu: 1, memoryGiB: 2 }, maxContainers: { NORMAL: 4, FAST: 4, TURBO: 4 }, frameRangeSharding: false, ...overrides });
const makeShard = (i, expectedFrameCount = 4) => ({ videoId: "video", renderRunId: "run", shardId: `s${i}`,
  chapterId: `chapter-${i}`, chapterInputFingerprint: hash, frameRange: [i, i], frameCount: 1, expectedFrameCount, estimatedSeconds: 1 });
const result = (shard, workspaceId) => ({ ...shard, workspaceId, rendererGitSha: hash, renderContractSha: hash,
  assetManifestSha: hash, segmentSha256: hash, renderMs: 500 });
const tempLedger = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "w207-ledger-")), "ledger.json");

test("weighted least-used distributes shards across available workspaces", async () => {
  const ledgerFile = tempLedger(), used = { alpha: 0, beta: 0 };
  const providers = ["alpha", "beta"].map(workspaceId => ({ workspaceId, async renderShard(shard) { used[workspaceId]++; return result(shard, workspaceId); } }));
  const shards = [0, 1, 2, 3].map(i => makeShard(i));
  const outputs = await renderShards(shards, { config: config({ mode: "TURBO", maxContainers: { TURBO: 1 } }), providers,
    localProvider: { renderShard() { throw new Error("unexpected local fallback"); } }, ledgerFile });
  assert.equal(outputs.length, 4);
  assert.deepEqual(used, { alpha: 2, beta: 2 });
  assert.ok(fs.existsSync(ledgerFile));
});

test("workspace ceiling refuses dispatch and uses local provider", async () => {
  const ledgerFile = tempLedger(), ledger = { schemaVersion: 1, workspaces: {} };
  recordLedgerCharge(ledger, "alpha", "2026-10", 0.99);
  fs.writeFileSync(ledgerFile, JSON.stringify(ledger));
  let remoteCalls = 0, localCalls = 0;
  const outputs = await renderShards([makeShard(0, 1)], { config: config({ ceilingUsdPerWorkspaceCycle: 0.99 }),
    providers: [{ workspaceId: "alpha", async renderShard() { remoteCalls++; return result(makeShard(0, 1), "alpha"); } }],
    localProvider: { async renderShard(shard) { localCalls++; return result(shard, "local"); } }, ledgerFile,
    now: new Date("2026-10-01T00:00:00Z") });
  assert.equal(remoteCalls, 0);
  assert.equal(localCalls, 1);
  assert.equal(outputs.length, 1);
  assert.ok(estimatedCost({ cpu: 1, memoryGiB: 2, estimatedSeconds: 60 }) > 0);
});

test("transient shard failure retries a container, then fails over to another workspace", async () => {
  const ledgerFile = tempLedger(); let aCalls = 0, bCalls = 0;
  const providers = [
    { workspaceId: "alpha", async renderShard() { aCalls++; const error = new Error("temporary timeout"); error.classification = "timeout"; throw error; } },
    { workspaceId: "beta", async renderShard(shard) { bCalls++; return result(shard, "beta"); } },
  ];
  const outputs = await renderShards([makeShard(0, 1)], { config: config({ mode: "TURBO", maxContainers: { TURBO: 1 } }), providers,
    localProvider: { renderShard() { throw new Error("unexpected local fallback"); } }, ledgerFile });
  assert.equal(aCalls, 2);
  assert.equal(bCalls, 1);
  assert.equal(outputs[0].workspaceId, "beta");
  assert.equal(classifyRenderError(Object.assign(new Error(), { classification: "timeout" })), "transient");
});

test("Modal workspace credentials are paired by suffix and never logged", () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "w207-env-")), ".env");
  fs.writeFileSync(file, "MODAL_BLUE_TOKEN_ID=id-secret-value\nMODAL_BLUE_TOKEN_SECRET=key-secret-value\nMODAL_PARTIAL_TOKEN_ID=unused\n");
  const original = console.log; let output = ""; console.log = (...args) => { output += args.join(" "); };
  try {
    const workspaces = readModalWorkspaces({}, file, `${file}.missing-profiles`);
    assert.deepEqual(workspaces.map(({ id }) => id), ["BLUE"]);
  } finally { console.log = original; }
  assert.equal(output.includes("id-secret-value"), false);
  assert.equal(output.includes("key-secret-value"), false);
});

test("Modal named profiles are discovered without exposing their values", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w207-profile-"));
  try {
    const profileFile = path.join(dir, ".modal.toml");
    fs.writeFileSync(profileFile, '[munyad123]\ntoken_id = "id-from-profile"\ntoken_secret = "secret-from-profile"\n');
    const workspaces = readModalWorkspaces({}, path.join(dir, "missing.env"), profileFile);
    assert.deepEqual(workspaces.map(({ id, profile }) => ({ id, profile })), [{ id: "munyad123", profile: "munyad123" }]);
    assert.equal(workspaces[0].tokenId, "id-from-profile");
    assert.equal(workspaces[0].tokenSecret, "secret-from-profile");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("chapter input manifest includes chapter files and only referenced local assets", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w207-inputs-"));
  fs.mkdirSync(path.join(root, "chapters", "ch1"), { recursive: true });
  fs.mkdirSync(path.join(root, "assets"));
  fs.writeFileSync(path.join(root, "chapters", "ch1", "index.html"), '<video src="../../assets/clip.mp4"></video>');
  fs.writeFileSync(path.join(root, "chapters", "ch1", "scene.css"), "body{}");
  fs.writeFileSync(path.join(root, "assets", "clip.mp4"), "clip");
  fs.writeFileSync(path.join(root, "assets", "unused.mp4"), "unused");
  const files = collectChapterInputs(root, "chapters/ch1").map(item => item.path);
  assert.deepEqual(files, ["assets/clip.mp4", "chapters/ch1/index.html", "chapters/ch1/scene.css"]);
  fs.rmSync(root, { recursive: true, force: true });
});

test("Modal provider passes explicit credentials and returns mocked shard result", async () => {
  let auth, passed, downloaded, deployCount = 0, uploadCount = 0, deleteCount = 0;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w207-modal-run-"));
  fs.mkdirSync(path.join(root, "chapter"));
  fs.writeFileSync(path.join(root, "chapter", "index.html"), "<html></html>");
  const outputBytes = Buffer.from("fake-mp4-output");
  const outputSha = await import("node:crypto").then(({ default: crypto }) => crypto.createHash("sha256").update(outputBytes).digest("hex"));
  const provider = new ModalRenderProvider({ workspaceId: "alpha", tokenId: "id-secret", tokenSecret: "secret-value",
    videoVerifier: async () => ({ frameCount: 1, durationSeconds: 0.04 }),
    cliRunner(args, workspace) {
      assert.deepEqual({ id: workspace.tokenId, secret: workspace.tokenSecret }, { id: "id-secret", secret: "secret-value" });
      if (args[0] === "deploy") deployCount++;
      if (args[1] === "put") uploadCount++;
      if (args[1] === "get") { downloaded = args[4]; fs.writeFileSync(downloaded, outputBytes); }
      if (args[1] === "delete") deleteCount++;
      return { status: 0 };
    },
    clientFactory: async value => { auth = value; return { functions: { async fromName(app, name) {
      assert.equal(app, "wassup-render-worker"); assert.equal(name, "render_shard");
      return { withOptions(options) { passed = options; return this; }, async remote(args) { assert.equal(args[0].workspaceId, "alpha"); return { ...result(args[0], "alpha"), segmentSha256: outputSha, outputPath: "outputs/run/s0.mp4" }; } };
    } }, close() {} }; } });
  const shard = { ...makeShard(0, 1), renderRunId: "run", workspaceId: "alpha", resources: { cpu: 2, memoryGiB: 4 }, maxContainers: 48,
    localInputRoot: root, chapterPath: "chapter", inputFiles: [{ source: "chapter/index.html", path: "chapter/index.html" }] };
  await provider.prepareRun([shard]);
  const returned = await provider.renderShard(shard);
  assert.deepEqual(auth, { tokenId: "id-secret", tokenSecret: "secret-value" });
  assert.deepEqual(passed, { cpu: 2, memoryMiB: 4096, maxContainers: 48, scaledownWindowMs: 0 });
  assert.equal(returned.workspaceId, "alpha");
  assert.equal(fs.existsSync(downloaded), true);
  assert.deepEqual([deployCount, uploadCount], [1, 1]);
  await provider.cleanupRuns();
  assert.equal(deleteCount, 1);
  assert.equal(fs.existsSync(downloaded), true);
  fs.rmSync(path.resolve(downloaded, "../../.."), { recursive: true, force: true });
  fs.rmSync(root, { recursive: true, force: true });
  await provider.close();
});

test("provenance verifier refuses missing coverage, overlap, and hash mismatch", () => {
  const base = [0, 1].map(i => ({ ...makeShard(i), ...result(makeShard(i), "alpha") }));
  assert.throws(() => verifyAssembly([base[0]], { videoId: "video", renderRunId: "run", expectedFrameCount: 2, expectedShardIds: ["s0", "s1"] }), /missing shard/);
  assert.throws(() => verifyAssembly([base[0], { ...base[1], frameRange: [2, 2] }], { videoId: "video", renderRunId: "run", expectedFrameCount: 3 }), /gap/);
  assert.throws(() => verifyAssembly([base[0], { ...base[1], frameRange: [0, 0] }], { videoId: "video", renderRunId: "run", expectedFrameCount: 2 }), /overlapping/);
  assert.throws(() => verifyAssembly([base[0], { ...base[1], assetManifestSha: "b".repeat(64) }], { videoId: "video", renderRunId: "run", expectedFrameCount: 2 }), /assetManifestSha mismatch/);
  assert.equal(weightedLeastUsed([{ workspaceId: "beta" }, { workspaceId: "alpha" }], {}, "cycle")[0].workspaceId, "alpha");
  const ledger = { workspaces: { alpha: { cycles: { c: { estimatedUsd: 0.9 } } } } };
  assert.throws(() => assertLedgerBudget(ledger, "alpha", "c", 0.2, 1), /ceiling/);
});

test("chapter shard builder binds fingerprints and frame-range sharding stays disabled", async () => {
  const shards = chapterRenderShards({ videoId: "video", renderRunId: "run", rendererGitSha: hash, renderContractSha: hash,
    assetManifestSha: hash, chapters: [{ id: "intro", inputFingerprint: hash, frameStart: 0, frameEnd: 59, totalFrameCount: 120, estimatedSeconds: 2 }] });
  assert.equal(shards[0].chapterInputFingerprint, hash);
  await assert.rejects(() => renderShards([makeShard(0, 1)], { config: config({ frameRangeSharding: true }),
    providers: [{ workspaceId: "alpha", renderShard() { throw new Error("must not dispatch"); } }],
    localProvider: { renderShard(shard) { return result(shard, "local"); } }, ledgerFile: tempLedger() }), /disabled/);
});
