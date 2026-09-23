#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {spawnSync} from "node:child_process";
import {hashGateFiles} from "./lib/gate_integrity.mjs";

const root = process.cwd();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
};
const episode = `EP${"002"}`;
const copyFile = (from, to) => {
  fs.mkdirSync(path.dirname(to), {recursive: true});
  fs.copyFileSync(from, to);
};
const copyTracked = (fromRoot, toRoot) => {
  const listing = spawnSync("git", ["ls-files", "-z"], {cwd: fromRoot, encoding: "buffer"});
  assert.equal(listing.status, 0, `git ls-files failed: ${listing.stderr?.toString() || ""}`);
  for (const relative of listing.stdout.toString("utf8").split("\0").filter(Boolean)) {
    const source = path.join(fromRoot, relative);
    if (!fs.existsSync(source) || !fs.statSync(source).isFile()) continue;
    copyFile(source, path.join(toRoot, relative));
  }
};

const manifestRelative = "assets/history/_review/typed_brandfetch_query_propagation.json";
const sourceManifest = path.join(root, `assets/history/_review/s15_deficiency_successor.S15R-${episode}-0b43c0c9721935cc717418cd3d0a0e69.json`);
const manifestDoc = readJson(sourceManifest);
const sourceRows = manifestDoc.sourceQueries;
assert.equal(sourceRows.length, 7, "production-shaped fixture keeps the exact seven-unit frontier");
const workOrdersFile = path.join(root, "production/jobs/phase35-canary-20260809-225535/work_orders.json");
const workOrders = readJson(workOrdersFile).orders;
const workHashes = Object.fromEntries(sourceRows.map(row => {
  const order = Object.values(workOrders).find(candidate => candidate.inputs?.sourceWorkId === row.sourceWorkId && candidate.inputs?.recoveryId === manifestDoc.recoveryId);
  assert.ok(order?.immutableHash, `sealed work order exists for ${row.sourceWorkId}`);
  return [row.sourceWorkId, order.immutableHash];
}));

const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "s15-source-query-propagation-"));
try {
  copyTracked(root, tempRoot);
  for (const relative of [
    "build/tools/fetch_history_media.mjs",
    "build/tools/lib/candidate_identity.mjs",
    "build/tools/lib/provider_clients.mjs",
    "build/tools/lib/source_query_contract.mjs",
    "build/tools/lib/autopilot_supervisor.mjs",
  ]) copyFile(path.join(root, relative), path.join(tempRoot, relative));
  for (const relative of [
    "build/media_plan.json",
    "build/media_preflight_pass.json",
    "assets/history/_review/candidates.json",
    "build/runtime/maintenance/s15_exact_dispatch_summary.json",
  ]) copyFile(path.join(root, relative), path.join(tempRoot, relative));
  copyFile(sourceManifest, path.join(tempRoot, manifestRelative));
  for (const name of fs.readdirSync(path.join(root, "assets/history/_review"))) {
    if (name.startsWith("s15_deficiency_successor.") && name.endsWith(".json"))
      copyFile(path.join(root, "assets/history/_review", name), path.join(tempRoot, "assets/history/_review", name));
  }
  // Rebind only the isolated fixture after the historical successor copies are
  // complete. The live source-only continuation has legitimately advanced the
  // candidate batch and no longer has a selections file; the real package must
  // validate against the bytes in this temporary root, not mutable live state.
  const isolatedCandidatesFile = path.join(tempRoot, "assets/history/_review/candidates.json");
  const isolatedCandidates = readJson(isolatedCandidatesFile);
  // Legacy candidate batches bind the episode at the sheet level. The current
  // producer's episode-scoped reuse contract is per record, so normalize this
  // isolated fixture without changing the production artifact.
  for (const record of Object.values(isolatedCandidates.items || {})) {
    if (record && typeof record === "object" && !record.episode) record.episode = isolatedCandidates.episode;
  }
  writeJson(isolatedCandidatesFile, isolatedCandidates);
  const isolatedManifestFile = path.join(tempRoot, manifestRelative);
  const isolatedManifest = readJson(isolatedManifestFile);
  const isolatedCandidatesSha = sha256(fs.readFileSync(isolatedCandidatesFile));
  isolatedManifest.current = {...(isolatedManifest.current || {}), batchHash: isolatedCandidates.batchHash, candidatesSha256: isolatedCandidatesSha};
  isolatedManifest.solverProof = {
    ...(isolatedManifest.solverProof || {}),
    batchHash: isolatedCandidates.batchHash,
    candidatesSha256: isolatedCandidatesSha,
  };
  writeJson(isolatedManifestFile, isolatedManifest);
  fs.writeFileSync(path.join(tempRoot, ".env"), "BRANDFETCH_API_KEY=fixture-brandfetch-key\nDOCUMENTARY_USER_AGENT=source-query-propagation-fixture\n");
  try { fs.symlinkSync(path.join(root, "node_modules"), path.join(tempRoot, "node_modules"), "junction"); }
  catch { fs.cpSync(path.join(root, "node_modules"), path.join(tempRoot, "node_modules"), {recursive: true}); }

  const preflight = readJson(path.join(tempRoot, "build/media_preflight_pass.json"));
  preflight.expiresAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  preflight.priorCandidatesSha256 = isolatedCandidatesSha;
  if (preflight.coverage && typeof preflight.coverage === "object") preflight.coverage.priorCandidatesSha256 = isolatedCandidatesSha;
  writeJson(path.join(tempRoot, "build/media_preflight_pass.json"), preflight);
  writeJson(path.join(tempRoot, "build/production_mode.json"), {schemaVersion: 1, episode, mode: "production"});
  writeJson(path.join(tempRoot, "build/tool_invocation_log.json"), []);
  const runId = `source-query-propagation-${Date.now()}`;
  const token = crypto.randomBytes(32).toString("hex");
  writeJson(path.join(tempRoot, "build/stage_journal.json"), {
    schemaVersion: 1,
    project: path.basename(tempRoot),
    episode,
    updatedAt: new Date().toISOString(),
    active: {[runId]: {pid: process.pid, updatedAt: new Date().toISOString(), details: {internalTokenHash: sha256(token), allowDescendants: true}}},
  });
  writeJson(path.join(tempRoot, "build/gate_manifest.json"), {
    schemaVersion: 1,
    pinnedAt: new Date().toISOString(),
    pinnedBy: "fixture",
    authority: "fixture",
    commit: "source-query-propagation-fixture",
    files: hashGateFiles(tempRoot),
  });

  const counterFile = path.join(tempRoot, "brandfetch_mock_counter.json");
  const preload = path.join(tempRoot, "brandfetch_mock_preload.mjs");
  fs.writeFileSync(preload, `import fs from "node:fs";\nconst counter = process.env.BRANDFETCH_MOCK_COUNTER;\nconst bump = (url) => { let value = {requests: [], rejected: []}; try { value = JSON.parse(fs.readFileSync(counter, "utf8")); } catch {} value.requests.push(url); fs.writeFileSync(counter, JSON.stringify(value)); };\nconst reject = (url) => { let value = {requests: [], rejected: []}; try { value = JSON.parse(fs.readFileSync(counter, "utf8")); } catch {} value.rejected.push(url); fs.writeFileSync(counter, JSON.stringify(value)); };\nfs.writeFileSync(counter, JSON.stringify({requests: [], rejected: []}));\nglobalThis.fetch = async (input) => { const url = String(input?.url || input); if (!url.includes("api.brandfetch.io/v2/brands/domain/")) { reject(url); throw new Error("unexpected network URL in Brandfetch propagation fixture: " + url); } bump(url); const domain = decodeURIComponent(url.split("/").pop()).toLowerCase(); const name = domain.split(".")[0]; const formats = ["png", "jpg", "svg", "webp", "jpeg", "png"].map((format, index) => ({format, src: "https://assets.invalid/" + domain + "-" + index + "." + format, width: 1200 - index * 100, height: 400})); return new Response(JSON.stringify({id: "mock-" + name, name, domain, logos: [{type: "logo", theme: "default", formats}]}), {status: 200, headers: {"content-type": "application/json"}}); };\n`);
  writeJson(counterFile, {requests: [], rejected: []});

  const env = {
    ...process.env,
    PRODUCTION_AGENT: "agent",
    STAGE_RUN_ID: runId,
    PIPELINE_INTERNAL_TOKEN: token,
    PIPELINE_STAGE_OWNER_PID: String(process.pid),
    EPISODE_ID: episode,
    BRANDFETCH_MOCK_COUNTER: counterFile,
    NODE_OPTIONS: `${process.env.NODE_OPTIONS || ""} --import=${pathToFileURL(preload).href}`.trim(),
    S15_EXACT_SOURCE_WORK_ORDER_HASHES: JSON.stringify(workHashes),
  };
  const manifestSha = sha256(fs.readFileSync(path.join(tempRoot, manifestRelative)));
  const result = spawnSync(process.execPath, [
    path.join(tempRoot, "build/tools/fetch_history_media.mjs"),
    "--candidates", "--episode", episode,
    "--s15-deficiency-manifest", manifestRelative,
    "--s15-deficiency-manifest-sha256", manifestSha,
  ], {cwd: tempRoot, env, encoding: "utf8", timeout: 180000, maxBuffer: 32 * 1024 * 1024});
  assert.equal(result.status, 0, `real sealed Brandfetch package path must run: ${result.stderr || result.stdout}`);

  const telemetryFiles = fs.readdirSync(path.join(tempRoot, "build/runtime/maintenance"))
    .filter(name => name.startsWith("source_query_telemetry."));
  assert.equal(telemetryFiles.length, 1, "one exact source telemetry receipt is emitted");
  const telemetry = readJson(path.join(tempRoot, "build/runtime/maintenance", telemetryFiles[0]));
  assert.equal(telemetry.logicalSourceWorkUnits, 7, "logical source work remains seven sealed units");
  assert.equal(telemetry.dispatchTrace.filter(row => row.phase === "provider-bound").length, 7, "every sealed unit reaches provider-bound with typed identity");
  assert.equal(telemetry.dispatchTrace.filter(row => row.phase === "adapter" || row.phase === "cache").length, 7, "every sealed unit has exactly one adapter/cache execution");
  assert.ok(telemetry.dispatchTrace.every(row => row.queryKind === "domain" && row.operation === "brand-domain-lookup" && row.endpoint.includes("api.brandfetch.io/v2/brands/domain")), "queryKind remains domain through provider/cache traces");
  const sara = sourceRows.find(row => row.query === "saraleebread.com");
  const saraTrace = telemetry.dispatchTrace.filter(row => row.sourceWorkId === sara.sourceWorkId);
  assert.equal(saraTrace.filter(row => row.phase === "provider-bound").length, 1, "the Sara Lee sealed unit has one provider-bound trace");
  assert.equal(saraTrace.filter(row => row.phase === "adapter").length, 1, "the Sara Lee sealed unit reaches the adapter exactly once");
  assert.equal(saraTrace.filter(row => row.phase === "cache").length, 0, "the Sara Lee sealed unit does not silently reuse a keyword cache entry");
  assert.ok(saraTrace.every(row => row.query === "saraleebread.com" && row.queryKind === "domain" && row.recoveryId === manifestDoc.recoveryId && row.recoveryToken === manifestDoc.recoveryToken && row.workOrderHash === workHashes[sara.sourceWorkId]), "the sealed Sara Lee identity is unchanged at provider/cache boundary");

  const counter = readJson(counterFile);
  assert.equal(counter.rejected.length, 0, "the production-shaped run opens no non-Brandfetch network route");
  assert.equal(counter.requests.filter(url => url.includes("saraleebread.com")).length, 1, "the exact Sara Lee domain is dispatched once");
  assert.equal(counter.requests.every(url => url.includes("api.brandfetch.io/v2/brands/domain/")), true, "all mocked network requests use the sealed Brandfetch endpoint");
  const source = fs.readFileSync(path.join(root, "build/tools/fetch_history_media.mjs"), "utf8");
  assert.match(source, /const searchErrors = exactSourceItem \? \[\] : validateSearchPasses/, "exact sealed source work bypasses the ordinary keyword validator");
  assert.match(source, /sourceQueryDescriptor\(\{providerId: provider\.id, queryKind, query, operation, endpoint, requireQueryKind: Boolean\(deficiencyManifest\)\}\)/, "exact sealed source work uses the typed domain validator");
  console.log("test_source_query_propagation: PASS (real package boundary, 7 sealed units, domain queryKind preserved, no keyword replay, Brandfetch adapter trace verified)");
} finally {
  fs.rmSync(tempRoot, {recursive: true, force: true});
}
