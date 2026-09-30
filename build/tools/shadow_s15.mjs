#!/usr/bin/env node
// Sequential, provider-free S15 proof runner for an already copied channel state.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {hashGateFiles} from "./lib/gate_integrity.mjs";
import {redactSecretText} from "./lib/secret_redaction.mjs";
import {probeSupervisor} from "./supervisor_probe.mjs";
import {computeEngineTreeHash, isEngineOwnedPath} from "./lib/engine_tree.mjs";
import {resolveChannelStandardsPath} from "./lib/channel_standards.mjs";
import {model3dReviewArtifact} from "./lib/model3d_asset_class.mjs";
import {pathToFileURL} from "node:url";
<<<<<<< ours
=======
import {planTreatment, treatmentFallbackContext, treatmentHistoryBeforeAllocation} from "./lib/treatment_planner.mjs";
import {candidateBatchSemanticBinding} from "./lib/batch_hash.mjs";
import {planBindingValid, stampPlanBinding} from "./lib/plan_binding.mjs";
import {sealTreatmentLadderReceipt} from "./lib/terminal_review_recovery.mjs";
import {validateVisualFillPriority, loadVisualFillPolicy} from "./lib/visual_fill_priority.mjs";
import {runApplySelections} from "../../engine/stages/S16/apply-selections/apply_selections_stage.mjs";
import {runGeneratedResiduals} from "../../engine/stages/S17/generated-residuals/generated_residuals_stage.mjs";
import {runMediaCensus} from "../../engine/stages/S18/media-census/media_census_stage.mjs";
import {visualAssignmentCounts} from "../../engine/shared/visual_assignment_contract.mjs";
>>>>>>> theirs

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const shadowBase = path.join(engineRoot, ".tmp", "shadow");
const shadowRoot = path.resolve(process.argv[2] || "");
const inside = (parent, target) => {
  const rel = path.relative(parent, target);
  return rel !== "" && !rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel);
};
if (!process.argv[2] || !inside(shadowBase, shadowRoot)) {
  throw new Error(`Usage: node build/tools/shadow_s15.mjs <copied-channel-dir-under-${path.relative(engineRoot, shadowBase).replaceAll("\\", "/")}>`);
}
const markerFile = path.join(shadowRoot, ".shadow-channel.json");
if (!fs.existsSync(markerFile)) throw new Error("shadow channel marker is missing; refusing to run against an unverified directory");
const marker = JSON.parse(fs.readFileSync(markerFile, "utf8"));
if (marker.kind !== "copied-channel-state" || marker.mediaBytesCopied !== false) throw new Error("shadow marker must attest a non-media copied channel state");
<<<<<<< ours
=======
if (marker.orderId !== "W181-S16-S18-FINISH") throw new Error("shadow S15 ladder runner requires the W181 work-order marker");
>>>>>>> theirs

const transcriptDir = path.join(shadowRoot, ".shadow_s15");
fs.mkdirSync(transcriptDir, {recursive: true});
const transcriptFile = path.join(transcriptDir, "transcript.log");
fs.writeFileSync(transcriptFile, "");
const summaries = [];
const writeTranscript = value => fs.appendFileSync(transcriptFile, `${redactSecretText(String(value), {root: shadowRoot})}\n`);
const copyIfPresent = (source, target) => {
  if (!fs.existsSync(source)) return;
  fs.mkdirSync(path.dirname(target), {recursive: true});
  const textSource = /\.(?:mjs|cjs|js|json)$/i.test(source);
  fs.cpSync(source, target, {recursive: true, force: true, filter: entry => {
    if (entry.split(path.sep).some(part => ["node_modules", ".git"].includes(part))) return false;
    return textSource || fs.statSync(entry).isDirectory() || /\.(?:mjs|cjs|js|json)$/i.test(entry);
  }});
};

// Overlay only engine-owned code and configuration into the disposable copy. The channel-owned
// episode inputs, current production state, and metadata evidence remain those of the copy.
copyIfPresent(path.join(engineRoot, "package.json"), path.join(shadowRoot, "package.json"));
copyIfPresent(path.join(engineRoot, "build", "tools"), path.join(shadowRoot, "build", "tools"));
copyIfPresent(path.join(engineRoot, "build", "config"), path.join(shadowRoot, "build", "config"));
copyIfPresent(path.join(engineRoot, "build", "schemas"), path.join(shadowRoot, "build", "schemas"));
copyIfPresent(path.join(engineRoot, "build", "contracts"), path.join(shadowRoot, "build", "contracts"));
copyIfPresent(path.join(engineRoot, "build", "style_profiles"), path.join(shadowRoot, "build", "style_profiles"));
copyIfPresent(path.join(engineRoot, "engine"), path.join(shadowRoot, "engine"));
for (const file of ["EXECUTION_MAP.json", "SUPERVISOR_POLICY.json", "FAILURE_POLICY.json"]) {
  copyIfPresent(path.join(engineRoot, "production", file), path.join(shadowRoot, "production", file));
}

for (const required of ["build/production_mode.json", "build/media_plan.json", "build/stage_journal.json", "assets/history/_review/candidates.json", "assets/history/_review/candidate_identity.json", "production/EXECUTION_MAP.json", "production/jobs"]) {
  if (!fs.existsSync(path.join(shadowRoot, required))) throw new Error(`copied channel state is missing ${required}`);
}
const candidateFile = path.join(shadowRoot, "assets/history/_review/candidates.json");
const candidateIdentityFile = path.join(shadowRoot, "assets/history/_review/candidate_identity.json");
const sourceCandidates = JSON.parse(fs.readFileSync(candidateFile, "utf8"));
const recordedCandidateIdentity = JSON.parse(fs.readFileSync(candidateIdentityFile, "utf8"));
const expectedCandidateIdentity = candidateBatchSemanticBinding(sourceCandidates);
if (Object.keys(expectedCandidateIdentity).length !== Object.keys(recordedCandidateIdentity || {}).length ||
    Object.entries(expectedCandidateIdentity).some(([key, value]) => JSON.stringify(recordedCandidateIdentity[key]) !== JSON.stringify(value)))
  throw new Error("copied S12 candidate identity is stale or incomplete; take a coherent current snapshot before shadow proof");
const sourcePlanFile = path.join(shadowRoot, "build/media_plan.json");
if (!planBindingValid(sourceCandidates, sourcePlanFile)) throw new Error("copied S12 candidate batch is not bound to the copied plan's sourcing-relevant identity");
const gapsPath = path.join(shadowRoot, "assets/history/_review/shortlist_gaps.json");
let gapProjection = null;
try { gapProjection = JSON.parse(fs.readFileSync(gapsPath, "utf8")); } catch {}
if (gapProjection?.episode !== sourceCandidates.episode || gapProjection?.batchHash !== sourceCandidates.batchHash || !Array.isArray(gapProjection.gaps))
  fs.writeFileSync(gapsPath, `${JSON.stringify({schemaVersion: 1, episode: sourceCandidates.episode, batchHash: sourceCandidates.batchHash, gaps: [], shadowOnlyReset: true, orderId: marker.orderId}, null, 2)}\n`);
const selectionsPath = path.join(shadowRoot, "assets/history/_review/selections.json");
let selectionProjection = null;
try { selectionProjection = JSON.parse(fs.readFileSync(selectionsPath, "utf8")); } catch {}
if (selectionProjection?.episode !== sourceCandidates.episode || selectionProjection?.batchHash !== sourceCandidates.batchHash || !selectionProjection.items || typeof selectionProjection.items !== "object")
  fs.writeFileSync(selectionsPath, `${JSON.stringify({schemaVersion: 2, episode: sourceCandidates.episode, batchHash: sourceCandidates.batchHash, items: {}, candidateVerdicts: {}, shadowOnlyReset: true, orderId: marker.orderId}, null, 2)}\n`);
const copiedJournal = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/stage_journal.json"), "utf8"));
for (const row of copiedJournal.jobInputRevisions || []) {
  if (row?.detailSidecar && !fs.existsSync(path.resolve(shadowRoot, row.detailSidecar))) {
    throw new Error(`copied stage journal is missing its required detail sidecar: ${row.detailSidecar}`);
  }
}
const episode = String(JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/production_mode.json"), "utf8")).episode || "").toUpperCase();
if (!/^EP\d{3}$/.test(episode)) throw new Error("copied production mode has no valid active episode");
const channelProfileFile = path.join(shadowRoot, "build/intelligence/channel_profile.json");
if (fs.existsSync(channelProfileFile)) {
  const channelProfile = JSON.parse(fs.readFileSync(channelProfileFile, "utf8"));
  const standardsFile = resolveChannelStandardsPath(shadowRoot, channelProfile);
  if (standardsFile && !fs.existsSync(standardsFile)) throw new Error(`copied channel standards are missing: ${path.relative(shadowRoot, standardsFile)}`);
}
const packageFile = path.join(shadowRoot, "package.json");
const packageDoc = JSON.parse(fs.readFileSync(packageFile, "utf8"));
const tokenize = command => {
  const out = [];
  let current = "", quoted = false;
  for (const char of String(command || "")) {
    if (char === '"') { quoted = !quoted; continue; }
    if (/\s/.test(char) && !quoted) { if (current) out.push(current); current = ""; continue; }
    current += char;
  }
  if (quoted) throw new Error("unterminated quote in package script");
  if (current) out.push(current);
  return out;
};
const providerSecret = /(API[_-]?KEY|ACCESS[_-]?TOKEN|AUTH|SECRET|PASSWORD|CREDENTIAL|PRIVATE[_-]?KEY|GEMINI|ANTHROPIC|OPENAI|ASSEMBLYAI|ELEVENLABS|PIXABAY|PEXELS)/i;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !providerSecret.test(key) && !["NODE_OPTIONS", "npm_lifecycle_event"].includes(key)));
Object.assign(env, {
  npm_config_offline: "true",
  PRODUCTION_AGENT: "agent",
  EPISODE_ID: episode,
  WASSUP_DOC_DATA_DIR: path.join(shadowRoot, ".shadow-data"),
  NODE_OPTIONS: "",
<<<<<<< ours
=======
  ENGINE_GATE_MODE: marker.orderId === "W181-S16-S18-FINISH" ? "off" : String(process.env.ENGINE_GATE_MODE || ""),
  W181_SHADOW_ONLY: marker.orderId === "W181-S16-S18-FINISH" ? "1" : "",
>>>>>>> theirs
});
for (const key of Object.keys(env)) if (key.startsWith("S15_EXACT_")) delete env[key];

function prepareReadOnlyArtifactMap() {
  const sourceRootText = String(marker.readOnlyMediaRoot || "").trim();
  if (!sourceRootText) return {mapped: 0, missing: 0};
  const sourceRoot = fs.realpathSync(sourceRootText);
  const candidateDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
  const candidates = Object.values(candidateDoc.items || {}).flatMap(record => Array.isArray(record?.candidates) ? record.candidates : []);
  const entries = new Map();
  let missing = 0;
  for (const candidate of candidates) {
    const artifactValue = candidate.mediaType === "video" ? candidate.localStrip
      : candidate.mediaType === "audio" ? candidate.localWaveform
        : candidate.mediaType === "model3d" ? model3dReviewArtifact(candidate).file
          : candidate.localPreview;
    if (!artifactValue) continue;
    const raw = String(artifactValue);
    const relative = path.isAbsolute(raw) ? path.relative(sourceRoot, raw) : raw;
    const source = path.resolve(sourceRoot, relative);
    const target = path.resolve(shadowRoot, relative);
    if (!inside(sourceRoot, source) || !inside(shadowRoot, target)) throw new Error("review artifact reference escapes its declared source or shadow root");
    if (!fs.existsSync(source)) { missing += 1; continue; }
    if (!fs.statSync(source).isFile() || fs.lstatSync(source).isSymbolicLink()) throw new Error("read-only review artifact source must be a regular file");
    const key = path.resolve(target).toLowerCase();
    const prior = entries.get(key);
    if (prior && prior.source !== source) throw new Error("one shadow artifact path maps to multiple read-only sources");
    entries.set(key, {target, source});
  }
  const mapFile = path.join(transcriptDir, "read_only_artifact_map.json");
  const preloadFile = path.join(transcriptDir, "read_only_artifact_fs.mjs");
  fs.writeFileSync(mapFile, `${JSON.stringify([...entries.values()], null, 2)}\n`);
  fs.writeFileSync(preloadFile, `import fs from "node:fs";\nimport {syncBuiltinESMExports} from "node:module";\nimport path from "node:path";\nconst map = new Map(JSON.parse(fs.readFileSync(process.env.W174_SHADOW_ARTIFACT_MAP, "utf8")).map(row => [path.resolve(row.target).toLowerCase(), row.source]));\nconst sourceFor = value => { try { return map.get(path.resolve(String(value)).toLowerCase()) || null; } catch { return null; } };\nconst original = {existsSync: fs.existsSync, statSync: fs.statSync, readFileSync: fs.readFileSync, accessSync: fs.accessSync, realpathSync: fs.realpathSync, createReadStream: fs.createReadStream, promises: {readFile: fs.promises.readFile, stat: fs.promises.stat, access: fs.promises.access, realpath: fs.promises.realpath}};\nfs.existsSync = value => { const source = sourceFor(value); return source ? original.existsSync(source) : original.existsSync(value); };\nfs.statSync = (value, ...args) => { const source = sourceFor(value); return original.statSync(source || value, ...args); };\nfs.readFileSync = (value, ...args) => { const source = sourceFor(value); return original.readFileSync(source || value, ...args); };\nfs.accessSync = (value, ...args) => { const source = sourceFor(value); return original.accessSync(source || value, ...args); };\nfs.realpathSync = Object.assign((value, ...args) => { const source = sourceFor(value); return original.realpathSync(source || value, ...args); }, fs.realpathSync);\nfs.createReadStream = (value, ...args) => { const source = sourceFor(value); return original.createReadStream(source || value, ...args); };\nfs.promises.readFile = (value, ...args) => { const source = sourceFor(value); return original.promises.readFile(source || value, ...args); };\nfs.promises.stat = (value, ...args) => { const source = sourceFor(value); return original.promises.stat(source || value, ...args); };\nfs.promises.access = (value, ...args) => { const source = sourceFor(value); return original.promises.access(source || value, ...args); };\nfs.promises.realpath = (value, ...args) => { const source = sourceFor(value); return original.promises.realpath(source || value, ...args); };\nsyncBuiltinESMExports();\n`);
  return {mapped: entries.size, missing, mapFile, preloadFile};
}

function runPackage(script, extraArgs = []) {
  const tokens = tokenize(packageDoc.scripts?.[script]);
  const runner = tokens.findIndex(value => value.replaceAll("\\", "/") === "build/tools/stage_runner.mjs");
  if (runner < 0 || tokens[0]?.toLowerCase() !== "node") throw new Error(`package script ${script} is not a stage_runner route`);
  const argv = tokens.slice(1).concat(extraArgs);
  writeTranscript(`$ npm-run-shadow ${script}${extraArgs.length ? ` ${extraArgs.join(" ")}` : ""}`);
  const started = Date.now();
  const result = spawnSync(process.execPath, argv, {
    cwd: shadowRoot,
    env: {...env, npm_lifecycle_event: script},
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = redactSecretText(String(result.stdout || ""), {root: shadowRoot});
  const stderr = redactSecretText(String(result.stderr || ""), {root: shadowRoot});
  if (stdout) writeTranscript(stdout);
  if (stderr) writeTranscript(stderr);
  const code = result.status ?? 1;
  const success = !result.error && code === 0;
  const lines = `${stdout}\n${stderr}`.split(/\r?\n/).map(line => line.trim()).filter(line =>
    /ledger reconciliation|resolve_review_gaps:|MEDIA REVIEW (?:PASS|REFUSED)|STAGE CONTEXT FAIL|GATE INTEGRITY FAIL|Error:|ERROR:|PASS/i.test(line));
  summaries.push({script, success, exitCode: code, durationMs: Date.now() - started, lines: [...new Set(lines)].slice(-30)});
  writeTranscript(`$ result ${script} ${success ? "PASS" : "FAIL"} exit=${code}`);
  if (result.error) writeTranscript(`$ spawn-error ${result.error.message}`);
  return {ok: success, code, stdout, stderr};
}

function treatmentLadderRefusalCounts(result) {
  const lines = `${result?.stdout || ""}\n${result?.stderr || ""}`.split(/\r?\n/);
  const count = pattern => lines.filter(line => pattern.test(line)).length;
  const statusMismatches = {};
  for (const line of lines) {
    const match = line.match(/ladder status ([^ ]+) differs from its current selection state/i);
    if (match) statusMismatches[match[1]] = (statusMismatches[match[1]] || 0) + 1;
  }
  return {
    shortlistTopFive: count(/shortlist must contain exactly the top \d+ current candidate IDs/i),
    strictRoleFloor: count(/strict role-floor source evidence is still missing/i),
    allocationIdentity: count(/ladder allocation does not identify the current candidate row identity or its rung evidence/i),
    rungEvidence: count(/recorded rung evidence differs from the current allocation ladder/i),
    statusMismatches,
    visualHeld: count(/visual class held does not match the verified held treatment/i),
    visualPhotoBackedDesign: count(/visual class photo-backed-design does not match the verified designed-registry treatment/i),
    visualStillMotion: count(/visual class still-motion does not match the verified held treatment/i),
    narrativeBrollRung: count(/recorded narrative-broll rung differs from current reviewed or planned registry evidence/i),
  };
}

function shadowCandidateTreeHash(root) {
  const baseHash = computeEngineTreeHash(root, "HEAD").hash;
  const tracked = spawnSync("git", ["diff", "--name-only", "-z", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  const untracked = spawnSync("git", ["ls-files", "--others", "--exclude-standard", "-z"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  if (tracked.status !== 0 || untracked.status !== 0) throw new Error("cannot enumerate the candidate engine worktree for the supervisor shadow probe");
  const files = [...new Set(`${tracked.stdout || ""}\0${untracked.stdout || ""}`.split("\0").filter(Boolean))]
    .filter(relative => isEngineOwnedPath(relative, root))
    .sort((a, b) => a.localeCompare(b));
  const digest = crypto.createHash("sha256").update(`shadow-engine-candidate-v1\n${baseHash}\n`);
  for (const relative of files) {
    const absolute = path.join(root, relative);
    let stat;
    try { stat = fs.statSync(absolute); } catch { digest.update(`${relative}\0deleted\n`); continue; }
    if (!stat.isFile()) continue;
    digest.update(`${relative}\0${stat.mode & 0o111 ? "100755" : "100644"}\0`);
    digest.update(crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex"));
    digest.update("\n");
  }
  return digest.digest("hex");
}

// This local snapshot exists only in the disposable copied channel so real stage_runner gates
// can execute the candidate tree. It is not copied back, adopted, or used as gate approval.
const shadowGateFile = path.join(shadowRoot, "build", "gate_manifest.json");
fs.mkdirSync(path.dirname(shadowGateFile), {recursive: true});
const refreshShadowGateManifest = () => fs.writeFileSync(shadowGateFile, `${JSON.stringify({schemaVersion: 1, pinnedAt: new Date().toISOString(), pinnedBy: "shadow_s15_test_only", files: hashGateFiles(shadowRoot)}, null, 2)}\n`);
refreshShadowGateManifest();

const engineHash = shadowCandidateTreeHash(engineRoot);
const probe = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: engineRoot, candidateEngineTreeHash: engineHash});
const probeRows = probe.rows.filter(row => row.episode === episode).map(row => ({jobId: row.jobId, status: row.status, stage: row.stage, claimable: row.claimable}));
if (probeRows.length !== 1) throw new Error(`supervisor_probe expected one copied ${episode} job; found ${probeRows.length}`);
if (probeRows[0].claimable !== true && probeRows[0].status !== "claimed") throw new Error(`supervisor_probe found the copied job neither claimable nor in its observed active state: ${JSON.stringify(probeRows[0])}`);
writeTranscript(`supervisor_probe shadowCandidateEngineTreeHash=${engineHash} job=${JSON.stringify(probeRows[0])}`);
const mappedArtifacts = prepareReadOnlyArtifactMap();
if (mappedArtifacts.preloadFile) {
  env.W174_SHADOW_ARTIFACT_MAP = mappedArtifacts.mapFile;
  env.NODE_OPTIONS = `--import=${pathToFileURL(mappedArtifacts.preloadFile).href}`;
}
writeTranscript(`shadow review artifacts: exact read-only mappings=${mappedArtifacts.mapped}; unavailable=${mappedArtifacts.missing}; no bytes copied or linked`);

const receiptFile = path.join(shadowRoot, "assets/history/_review/treatment_ladder_receipt.json");
const startingReceipt = fs.existsSync(receiptFile) ? JSON.parse(fs.readFileSync(receiptFile, "utf8")) : null;
const startingCandidates = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
<<<<<<< ours
writeTranscript(`starting copied receipt identity ${JSON.stringify({receiptSha256: startingReceipt.receiptSha256 || null, generatedAt: startingReceipt.generatedAt || null, batchHash: startingReceipt.batchHash || null, currentCandidateBatchHash: startingCandidates.batchHash || null})}`);
const verifierFile = path.join(shadowRoot, "build/tools/verify_media_review.mjs");
const currentVerifierSource = fs.readFileSync(verifierFile, "utf8");
const baselineVerifier = spawnSync("git", ["show", "HEAD:build/tools/verify_media_review.mjs"], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false});
if (baselineVerifier.status !== 0 || !baselineVerifier.stdout) throw new Error("cannot load the W178 HEAD verifier for deterministic shadow reproduction");
fs.writeFileSync(verifierFile, baselineVerifier.stdout);
refreshShadowGateManifest();
const initialHistoryReview = runPackage("history:review");
fs.writeFileSync(verifierFile, currentVerifierSource);
refreshShadowGateManifest();
const initialRefusalCounts = treatmentLadderRefusalCounts(initialHistoryReview);
writeTranscript(`initial current-receipt history:review ${JSON.stringify({status: initialHistoryReview.ok ? "PASS" : "REFUSED", refusalCounts: initialRefusalCounts})}`);

const runShortlist = runPackage("media:shortlist", ["--no-embedding"]);
if (!runShortlist.ok) throw new Error("provider-free S13 shortlist refresh failed; see copied shadow transcript");
const runReview = runPackage("media:review:llm", ["--all", "--episode", episode, "--ledger-reconcile"]);
let ledgerReviewReuse = null;
if (!runReview.ok) {
=======
writeTranscript(`starting copied receipt identity ${JSON.stringify({receiptSha256: startingReceipt?.receiptSha256 || null, generatedAt: startingReceipt?.generatedAt || null, batchHash: startingReceipt?.batchHash || null, resultingBatchHash: startingReceipt?.resultingBatchHash || null, currentCandidateBatchHash: startingCandidates.batchHash || null})}`);
let initialHistoryReview = {ok: false, code: 0, stdout: "W181 runs one shadow-only S15 completion pass", stderr: ""};
let initialRefusalCounts = {};
if (marker.orderId !== "W181-S16-S18-FINISH") {
  const verifierFile = path.join(shadowRoot, "build/tools/verify_media_review.mjs");
  const currentVerifierSource = fs.readFileSync(verifierFile, "utf8");
  const baselineVerifier = spawnSync("git", ["show", "HEAD:build/tools/verify_media_review.mjs"], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false});
  if (baselineVerifier.status !== 0 || !baselineVerifier.stdout) throw new Error("cannot load the baseline verifier for deterministic shadow reproduction");
  fs.writeFileSync(verifierFile, baselineVerifier.stdout);
  refreshShadowGateManifest();
  initialHistoryReview = runPackage("history:review");
  fs.writeFileSync(verifierFile, currentVerifierSource);
  refreshShadowGateManifest();
  initialRefusalCounts = treatmentLadderRefusalCounts(initialHistoryReview);
  writeTranscript(`initial current-receipt history:review ${JSON.stringify({status: initialHistoryReview.ok ? "PASS" : "REFUSED", refusalCounts: initialRefusalCounts})}`);
}

let runShortlist;
if (marker.orderId === "W181-S16-S18-FINISH") {
  const shortlistFile = path.join(shadowRoot, "assets/history/_review/shortlist.json");
  const currentShortlist = fs.existsSync(shortlistFile) ? JSON.parse(fs.readFileSync(shortlistFile, "utf8")) : null;
  const shortlistIdentityCurrent = currentShortlist?.candidateIdentityBinding &&
    Object.keys(expectedCandidateIdentity).length === Object.keys(currentShortlist.candidateIdentityBinding).length &&
    Object.entries(expectedCandidateIdentity).every(([key, value]) => JSON.stringify(currentShortlist.candidateIdentityBinding[key]) === JSON.stringify(value));
  if (currentShortlist?.batchHash === startingCandidates.batchHash && shortlistIdentityCurrent) {
    runShortlist = {ok: true, code: 0, stdout: "reused exact current batch-bound shortlist from copied state", stderr: ""};
    summaries.push({script: "media:shortlist", success: true, exitCode: 0, durationMs: 0, lines: ["reused current batch-bound shortlist"]});
    writeTranscript("W181 reused exact current batch-bound S13 shortlist; no provider or embedding route invoked");
  } else runShortlist = runPackage("media:shortlist", ["--no-embedding"]);
} else runShortlist = runPackage("media:shortlist", ["--no-embedding"]);
if (!runShortlist.ok) throw new Error("provider-free S13 shortlist refresh failed; see copied shadow transcript");
const runReview = marker.orderId === "W181-S16-S18-FINISH" ? {ok: true, code: 0, stdout: "provider-free deterministic shadow review stub selected; review route was not invoked", stderr: ""}
  : runPackage("media:review:llm", ["--all", "--episode", episode, "--ledger-reconcile"]);
let ledgerReviewReuse = marker.orderId === "W181-S16-S18-FINISH" ? {status: "observed-hash-bound-ledger-reused-for-rate; synthetic-stubs-provider-free", providerCallsDuringAttempt: 0} : null;
if (marker.orderId !== "W181-S16-S18-FINISH" && !runReview.ok) {
>>>>>>> theirs
  const selectionDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/selections.json"), "utf8"));
  const candidateDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
  const exactForeignPreflight = /refusing malformed\/foreign verifier exclusion state \(foreign S15 verifier exclusion batch hash\)/i.test(`${runReview.stdout}\n${runReview.stderr}`);
  let boundVerdictCount = 0;
  for (const [name, verdicts] of Object.entries(selectionDoc.candidateVerdicts || {})) {
    const candidates = candidateDoc.items?.[name]?.candidates || [];
    for (const verdict of Array.isArray(verdicts) ? verdicts : []) {
      const candidate = candidates.find(row => String(row?.id || "") === String(verdict?.id || ""));
      const candidateHash = String(candidate?.reviewEvidence?.artifactSha256 || candidate?.contentHash || candidate?.mediaSha256 || "").toLowerCase();
      const verdictHash = String(verdict?.contentHash || verdict?.artifactHash || "").toLowerCase();
      if (candidate && /^[a-f0-9]{64}$/.test(candidateHash) && candidateHash === verdictHash) boundVerdictCount += 1;
    }
  }
  const currentLedger = selectionDoc.assignmentState?.candidateBatchHash === candidateBatchHash(shadowRoot)
    && selectionDoc.batchHash === candidateBatchHash(shadowRoot)
    && selectionDoc.reviewerRole === "independent-media-critic"
    && selectionDoc.reviewerRunId && selectionDoc.candidateProducerRunId
    && selectionDoc.reviewerRunId !== selectionDoc.candidateProducerRunId
    && Array.isArray(selectionDoc.reviewerModels) && selectionDoc.reviewerModels.length > 0
    && typeof selectionDoc.candidateVerdicts === "object" && boundVerdictCount > 0;
  if (!exactForeignPreflight || !currentLedger) throw new Error("provider-free S15 ledger draft failed without an exact stale exclusion preflight and current ledger evidence; see copied shadow transcript");
  ledgerReviewReuse = {status: "reused-current-shadow-ledger", providerCallsDuringAttempt: 0, currentVerdictNames: Object.keys(selectionDoc.candidateVerdicts || {}).length, candidateHashBoundVerdictPairs: boundVerdictCount};
  writeTranscript(`S15 review draft reused current copied ledger evidence; exact foreign-exclusion preflight refused before review dispatch; no provider call was made ${JSON.stringify(ledgerReviewReuse)}`);
}
<<<<<<< ours
writeTranscript("ordinary gap resolver skipped: copied state already contains the supervisor-owned terminal conversion whose independent history:review verification failed; the shadow run now repairs only its shortlist evidence and replays that verifier");
=======
if (marker.orderId === "W181-S16-S18-FINISH") writeTranscript("W181 S15 uses observed-rate deterministic stubs in the disposable copy; no live review model or provider route was invoked");
else writeTranscript("ordinary gap resolver skipped: copied state already contains the supervisor-owned terminal conversion whose independent history:review verification failed; the shadow run now repairs only its shortlist evidence and replays that verifier");
>>>>>>> theirs

function candidateBatchHash(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "assets/history/_review/candidates.json"), "utf8")).batchHash;
}

<<<<<<< ours
=======
function bootstrapShadowReceipt(candidates, plan) {
  const hashValue = value => crypto.createHash("sha256").update(String(value)).digest("hex");
  const grouped = new Map();
  for (const item of plan.items || []) {
    if (item?.lane !== "visual-primary" || !item.allocationId) continue;
    const rows = grouped.get(String(item.allocationId)) || [];
    rows.push(item);
    grouped.set(String(item.allocationId), rows);
  }
  const candidateRows = new Map();
  for (const [name, record] of Object.entries(candidates.items || {})) {
    const allocationId = String(record?.allocationId || "");
    if (!allocationId) continue;
    const rows = candidateRows.get(allocationId) || [];
    rows.push({name, record});
    candidateRows.set(allocationId, rows);
  }
  const outcomes = [...grouped.entries()].map(([allocationId, rows]) => {
    const currentRows = candidateRows.get(allocationId) || [];
    if (currentRows.length > 1) throw new Error(`${allocationId}: copied S12 batch has duplicate candidate rows`);
    const current = currentRows[0] || null;
    const planItem = rows.find(row => row.name === current?.name) || rows.find(row => row.outcome === "selected")
      || rows.find(row => row.outcome === "designed-selected") || rows[0];
    const role = ["evidence", "narrative-broll", "designed"].includes(planItem.visualRole) ? planItem.visualRole : "narrative-broll";
    const directDesign = planItem.outcome === "designed-selected" && planItem.assetClass === "designed-html" && planItem.treatmentId;
    const generated = planItem.outcome === "generated-selected" && role === "narrative-broll";
    const pendingReviewPairs = role === "narrative-broll" && !directDesign && !generated
      ? (current?.record.candidates || []).filter(candidate => candidate?.mediaType === "video"
        && candidate.topicPoolMatch?.targetVisualRole === "narrative-broll"
        && String(candidate.topicPoolMatch?.targetAllocationId || "") === allocationId
        && Number(candidate.topicPoolMatch?.rank) >= 1 && Number(candidate.topicPoolMatch?.rank) <= 3)
        .sort((a, b) => Number(a.topicPoolMatch.rank) - Number(b.topicPoolMatch.rank) || String(a.id).localeCompare(String(b.id)))
        .slice(0, 3).map(candidate => ({candidateId: String(candidate.id), candidateSha256: hashValue(JSON.stringify(candidate)),
          topicPoolRank: Number(candidate.topicPoolMatch.rank)}))
      : [];
    const selectedRung = directDesign ? "designed-registry" : generated ? "generated-illustrative-last" : null;
    const status = selectedRung ? "resolved" : pendingReviewPairs.length ? "queued-for-review" : "held-at-role-floor";
    const queueRung = role === "narrative-broll" ? "narrative-broll" : "bounded-widening";
    const rungs = ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"].map((name, index) => ({
      name,
      status: selectedRung ? name === selectedRung ? "selected" : index < ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"].indexOf(selectedRung) ? "exhausted" : "not-needed"
        : pendingReviewPairs.length ? name === queueRung ? "queued-for-review" : index < ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"].indexOf(queueRung) ? "exhausted" : "blocked-by-pending-review"
          : "not-needed",
    }));
    const name = current?.name || planItem.name;
    return {allocationId, beatId: String(planItem.beatId || ""), name, role, status,
      ...(selectedRung ? {selectedRung} : {}),
      ...(pendingReviewPairs.length ? {queueType: "topic-pool", pendingReviewPairs} : {}),
      identity: {allocationId, beatId: String(planItem.beatId || ""), candidateRowId: current?.name || null,
        selectedCandidateId: null, rungEvidence: {kind: selectedRung ? "planned-registry-assignment" : pendingReviewPairs.length ? "topic-pool-review-queue" : "no-current-selection",
          ...(directDesign ? {assignment: {treatmentId: planItem.treatmentId, assignmentResolution: planItem.assignmentResolution || null}} : {})}},
      rungs,
    };
  }).sort((a, b) => {
    const left = grouped.get(a.allocationId)?.[0] || {};
    const right = grouped.get(b.allocationId)?.[0] || {};
    return Number(left.timelineStartSec || 0) - Number(right.timelineStartSec || 0) || a.allocationId.localeCompare(b.allocationId);
  });
  const binding = stampPlanBinding(sourcePlanFile);
  return sealTreatmentLadderReceipt({schemaVersion: 1, kind: "s15-treatment-ladder", episode: plan.episode,
    batchHash: candidates.batchHash, resultingBatchHash: candidates.batchHash, gapSha256: fs.existsSync(gapsPath) ? crypto.createHash("sha256").update(fs.readFileSync(gapsPath)).digest("hex") : null,
    planSha256: binding.planSha256, planContentSha256: binding.planContentSha256,
    resultingPlanSha256: binding.planSha256, resultingPlanContentSha256: binding.planContentSha256,
    rungs: ["bounded-widening", "narrative-broll", "still-motion", "designed-registry", "generated-illustrative-last"], outcomes, generatedAt: new Date().toISOString(),
    shadowOnly: {orderId: marker.orderId, providerCalls: 0, bootstrapFromCurrentPlan: true}});
}

function planItemForOutcome(plan, outcome) {
  const rows = (plan.items || []).filter(row => row.lane === "visual-primary" && String(row.allocationId || "") === String(outcome.allocationId || ""));
  return rows.find(row => row.name === outcome.name) || rows.find(row => row.outcome === "selected")
    || rows.find(row => row.outcome === "designed-selected") || rows[0] || null;
}

function prepareShadowOnlyLadder() {
  const reviewRoot = path.join(shadowRoot, "assets/history/_review");
  const candidates = JSON.parse(fs.readFileSync(path.join(reviewRoot, "candidates.json"), "utf8"));
  const selections = JSON.parse(fs.readFileSync(path.join(reviewRoot, "selections.json"), "utf8"));
  if (selections.batchHash !== candidates.batchHash) selections.candidateVerdicts = {};
  selections.items = {};
  for (const [name, verdicts] of Object.entries(selections.candidateVerdicts || {})) {
    selections.candidateVerdicts[name] = (Array.isArray(verdicts) ? verdicts : []).filter(row => !(row?.shadowOnly === true && row.orderId === marker.orderId));
  }
  const plan = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/media_plan.json"), "utf8"));
  const priorReceipt = fs.existsSync(path.join(reviewRoot, "treatment_ladder_receipt.json"))
    ? JSON.parse(fs.readFileSync(path.join(reviewRoot, "treatment_ladder_receipt.json"), "utf8")) : null;
  const receipt = priorReceipt?.resultingBatchHash === candidates.batchHash && Array.isArray(priorReceipt.outcomes) &&
    planBindingValid({planSha256: priorReceipt.resultingPlanSha256, planContentSha256: priorReceipt.resultingPlanContentSha256}, sourcePlanFile)
    ? priorReceipt : bootstrapShadowReceipt(candidates, plan);
  const profile = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/intelligence/channel_profile.json"), "utf8"));
  const registry = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/config/treatment_registry.json"), "utf8"));
  const policy = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/config/media_review_policy.json"), "utf8"));
  const beatDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, `scripts/${episode}/beats.json`), "utf8"));
  const beats = new Map((Array.isArray(beatDoc) ? beatDoc : beatDoc.beats || []).map(row => [String(row.id || ""), row]));
  const hash = value => crypto.createHash("sha256").update(String(value)).digest("hex");
  const candidateHash = candidate => String(candidate?.reviewEvidence?.artifactSha256 || candidate?.contentHash || candidate?.mediaSha256 || candidate?.sha256 || "").toLowerCase();
  const candidateContentHash = (candidate, fallback = null) => {
    const sourceHash = candidateHash(candidate);
    if (/^[a-f0-9]{64}$/.test(sourceHash)) return sourceHash;
    const fallbackHash = String(fallback || "").toLowerCase();
    return /^[a-f0-9]{64}$/.test(fallbackHash) ? fallbackHash : null;
  };
  let priorReviewed = 0, priorPassed = 0;
  for (const [name, rows] of Object.entries(selections.candidateVerdicts || {})) {
    const candidatesForName = candidates.items?.[name]?.candidates || [];
    for (const verdict of Array.isArray(rows) ? rows : []) {
      if (verdict?.shadowOnly === true) continue;
      const candidate = candidatesForName.find(row => String(row?.id || "") === String(verdict?.id || ""));
      const currentHash = candidateHash(candidate);
      if (!candidate || candidate.mediaType !== "video" || candidate.topicPoolMatch?.poolAlias !== true || !/^[a-f0-9]{64}$/.test(currentHash)
          || String(verdict.contentHash || verdict.artifactHash || "").toLowerCase() !== currentHash) continue;
      priorReviewed += 1;
      if (verdict.passesTolerance === true) priorPassed += 1;
    }
  }
  const observedPassRate = priorReviewed ? priorPassed / priorReviewed : 0;
  const passRateSource = priorReviewed ? "current-hash-bound-topic-pool-verdicts" : "no-current-hash-bound-topic-pool-verdicts-default-zero";
  const allQueued = (receipt.outcomes || []).filter(row => row.status === "queued-for-review"
    || ((row.pendingReviewPairs || []).length > 0 && (row.rungs || []).some(rung => rung.status === "queued-for-review")));
  const shadowStubs = new Set();
  const treatmentHistory = [];
  const visualAssignments = [];
  const shadowVerdictFor = (name, allocationId, candidate, fallbackHash = null) => {
    const contentHash = candidateContentHash(candidate, fallbackHash);
    if (!/^[a-f0-9]{64}$/.test(contentHash)) return null;
    const sample = (selections.candidateVerdicts?.[name] || []).find(row => row.passesTolerance === true && row.shadowOnly !== true)?.scorecard;
    const scorecard = sample || {semantic: 7, action: 7, tone: 7, audienceFit: 7, editability: 7, quality: 7};
    const draw = Number.parseInt(hash(`${candidates.batchHash}:${name}:${candidate.id}`).slice(0, 8), 16) / 0xffffffff;
    const deterministicPass = observedPassRate >= 1 || (observedPassRate > 0 && draw < observedPassRate);
    const verdict = {id: candidate.id, allocationId, mediaType: candidate.mediaType, contentHash, artifactHash: contentHash,
      passesFloor: false, deterministicPass, passesTolerance: deterministicPass, scorecard,
      reason: "Deterministic provider-free shadow stub at the observed topic-pool pass rate; no visual review was performed.",
      shadowOnly: true, observedPassRate, orderId: marker.orderId};
    selections.candidateVerdicts ||= {};
    selections.candidateVerdicts[name] ||= [];
    const existing = selections.candidateVerdicts[name].find(row => row.shadowOnly === true && row.id === verdict.id && String(row.contentHash || row.artifactHash || "").toLowerCase() === contentHash);
    if (!existing) selections.candidateVerdicts[name].push(verdict);
    if (!existing || existing.shadowOnly === true) shadowStubs.add(`${name}\0${verdict.id}\0${contentHash}`);
    return existing || verdict;
  };
  const sourceAssignmentFor = (outcome, planItem, record) => {
    const originalId = outcome.identity?.selectedCandidateId;
    const originalCandidate = (record?.candidates || []).find(row => String(row?.id || "") === String(originalId || ""));
    const queued = outcome.status === "queued-for-review"
      || ((outcome.pendingReviewPairs || []).length > 0 && (outcome.rungs || []).some(rung => rung.status === "queued-for-review"));
    let candidate = null;
    if (queued) {
      for (const pair of outcome.pendingReviewPairs || []) {
        candidate = (record?.candidates || []).find(row => String(row?.id || "") === String(pair.candidateId || ""));
        if (!candidate) continue;
        const contentHash = candidateContentHash(candidate, pair.candidateSha256);
        if (!/^[a-f0-9]{64}$/.test(contentHash)) continue;
        const verdict = shadowVerdictFor(outcome.name, outcome.allocationId, candidate, pair.candidateSha256);
        if (verdict?.passesTolerance === true) break;
        candidate = null;
      }
      candidate = candidate || null;
    } else candidate = originalCandidate;
    if (!queued && outcome.status === "provisional" && candidate && shadowVerdictFor(outcome.name, outcome.allocationId, candidate)?.passesTolerance !== true) candidate = null;
    if (!queued && !candidate && outcome.role === "narrative-broll") {
      for (const candidateRow of record?.candidates || []) {
        if (candidateRow.mediaType !== "video") continue;
        if (shadowVerdictFor(outcome.name, outcome.allocationId, candidateRow)?.passesTolerance === true) { candidate = candidateRow; break; }
      }
    }

    if (candidate && candidate.mediaType === "video") {
      const contentHash = candidateContentHash(candidate, (outcome.pendingReviewPairs || []).find(row => row.candidateId === candidate.id)?.candidateSha256);
      if (!contentHash) throw new Error(`${outcome.allocationId}: shadow footage candidate has no hash-bound source identity`);
      return {allocationId: outcome.allocationId, beatId: outcome.beatId, name: outcome.name, role: outcome.role, visualRole: outcome.role,
        status: "resolved", outcome: "reviewed-footage", selectedRung: outcome.role === "narrative-broll" ? "narrative-broll" : "bounded-widening",
        fillRung: "real-footage", candidateId: candidate.id, candidateSha256: contentHash, mediaType: "video", evidenceBearing: outcome.role === "evidence"};
    }
    if (!queued && candidate && ["image", "document"].includes(candidate.mediaType)) {
      const contentHash = candidateContentHash(candidate, outcome.identity?.selectedCandidateSha256);
      if (!contentHash) throw new Error(`${outcome.allocationId}: shadow still candidate has no hash-bound source identity`);
      return {allocationId: outcome.allocationId, beatId: outcome.beatId, name: outcome.name, role: outcome.role, visualRole: outcome.role,
        status: "resolved", outcome: "still-motion", selectedRung: "still-motion", fillRung: "reviewed-still", candidateId: candidate.id,
        candidateSha256: contentHash, mediaType: candidate.mediaType, evidenceBearing: outcome.role === "evidence"};
    }
    if (!queued && outcome.selectedRung === "designed-registry" && outcome.identity?.rungEvidence?.assignment?.treatmentId) {
      const assignment = outcome.identity.rungEvidence.assignment;
      return {allocationId: outcome.allocationId, beatId: outcome.beatId, name: outcome.name, role: outcome.role, visualRole: outcome.role,
        status: "resolved", outcome: "designed-registry", selectedRung: "designed-registry",
        fillRung: assignment.assignmentResolution === "evidence-card" ? "evidence-card" : "catalog-treatment",
        treatmentId: assignment.treatmentId, assignmentResolution: assignment.assignmentResolution, evidenceBearing: outcome.role === "evidence"};
    }
    if (!queued && outcome.selectedRung === "generated-illustrative-last" && outcome.role === "narrative-broll") {
      const generated = plan.items.find(row => row.allocationId === outcome.allocationId && row.outcome === "generated-selected");
      return {allocationId: outcome.allocationId, beatId: outcome.beatId, name: outcome.name, role: outcome.role, visualRole: "narrative-broll",
        status: "resolved", outcome: "generated-residual", selectedRung: "generated-illustrative-last", fillRung: "generated-illustration",
        treatmentId: generated?.treatmentId || "still-motion", evidenceBearing: false};
    }
    const registryTreatments = (registry.treatments || []).map(row => String(row?.id || "")).filter(Boolean);
    const beat = beats.get(String(planItem?.scriptBeatId || "")) || {};
    const fallbackBeat = treatmentFallbackContext({...beat, ...planItem,
      evidenceRows: planItem?.evidenceSources || [], sources: planItem?.evidenceSources || []});
    const proposed = planTreatment(fallbackBeat, {
      root: shadowRoot, registry, engineWideFillPriority: true, fillFallbackOnly: true, noConsecutiveSameTreatment: true,
      noveltyRotation: true, maxConsecutiveHeavy: policy.visualFillPriority?.maxConsecutiveHeavy ?? 2,
      history: treatmentHistoryBeforeAllocation([...plan.items, ...treatmentHistory], planItem),
    });
    const treatmentId = String(proposed.treatmentId || proposed.selected?.treatmentId || "");
    if (!treatmentId || !registryTreatments.includes(treatmentId) || ["still-motion", "video"].includes(treatmentId))
      throw new Error(`${outcome.allocationId}: treatment_planner could not resolve a registered lower-rung shadow fallback`);
    return {allocationId: outcome.allocationId, beatId: outcome.beatId, name: outcome.name, role: outcome.role, visualRole: outcome.role,
      status: "resolved", outcome: "designed-registry", selectedRung: "designed-registry", fillRung: treatmentId === "evidence-card" ? "evidence-card" : "catalog-treatment", treatmentId,
      treatmentParams: proposed.treatmentParams || {}, treatmentRationale: proposed.rationale, heavy: proposed.selected?.heavy === true,
      evidenceBearing: outcome.role === "evidence"};
  };
  const orderedOutcomes = [...(receipt.outcomes || [])].sort((a, b) => {
    const left = planItemForOutcome(plan, a), right = planItemForOutcome(plan, b);
    return Number(left?.timelineStartSec || 0) - Number(right?.timelineStartSec || 0) || String(a.allocationId).localeCompare(String(b.allocationId));
  });
  for (const outcome of orderedOutcomes) {
    const planItem = planItemForOutcome(plan, outcome);
    if (!planItem) throw new Error(`${outcome.allocationId}: current plan has no visual-primary row for the S15 shadow assignment`);
    const record = candidates.items?.[outcome.name];
    const assignment = sourceAssignmentFor(outcome, planItem, record);
    visualAssignments.push(assignment);
    if (assignment.outcome === "designed-registry") {
      treatmentHistory.push({...planItem, outcome: assignment.assignmentResolution === "evidence-card" ? "documented-miss" : "designed-selected",
        treatmentId: assignment.treatmentId, assignmentResolution: assignment.assignmentResolution || null});
    } else if (assignment.outcome === "generated-residual") {
      treatmentHistory.push({...planItem, outcome: "generated-selected", treatmentId: assignment.treatmentId});
    } else treatmentHistory.push({...planItem, outcome: "selected", treatmentId: assignment.outcome === "reviewed-footage" ? "video"
      : assignment.outcome === "still-motion" ? "still-motion" : null,
      assignmentResolution: assignment.outcome === "reviewed-footage" ? "shadow-reviewed-footage"
        : assignment.outcome === "still-motion" ? "shadow-reviewed-still" : null});
    if (["reviewed-footage", "still-motion"].includes(assignment.outcome)) {
      const priorSelection = selections.items?.[outcome.name] || selections.assignmentState?.provisionalSelections?.[outcome.name] || {};
      selections.items ||= {};
      selections.items[outcome.name] = {...priorSelection, pick: assignment.candidateId, selectionState: "FINAL_SELECTED", shadowOnly: true};
    }
  }
  if (visualAssignments.length !== new Set(visualAssignments.map(row => row.allocationId)).size) throw new Error("W181 shadow visual assignment contains duplicate allocations");
  const visualById = new Map(visualAssignments.map(row => [row.allocationId, row]));
  receipt.outcomes = (receipt.outcomes || []).map(row => {
    const assignment = visualById.get(row.allocationId);
    return {...row, status: "resolved", selectedRung: assignment.selectedRung, visualClass: assignment.outcome === "reviewed-footage" ? "footage"
      : assignment.outcome === "still-motion" ? "still-motion" : assignment.outcome === "generated-residual" ? "generated" : "designed", shadowOnly: true};
  });
  const mixCounts = {footage: 0, stillMotion: 0, designedTreatment: 0, designed: 0, generated: 0};
  for (const row of visualAssignments) {
    if (row.outcome === "reviewed-footage") mixCounts.footage++;
    else if (row.outcome === "still-motion") mixCounts.stillMotion++;
    else if (row.outcome === "designed-registry") { mixCounts.designedTreatment++; mixCounts.designed++; }
    else if (row.outcome === "generated-residual") mixCounts.generated++;
  }
  const total = visualAssignments.length;
  receipt.visualMixAssessment = {status: "shadow-only", counts: mixCounts, shares: Object.fromEntries(Object.entries(mixCounts).map(([key, count]) => [key, total ? count / total : 0])), warnings: ["shadow review outcomes are synthetic and do not assert production visual quality"]};
  const resultingPlanBinding = stampPlanBinding(sourcePlanFile);
  receipt.resultingBatchHash = candidates.batchHash;
  receipt.resultingPlanSha256 = resultingPlanBinding.planSha256;
  receipt.resultingPlanContentSha256 = resultingPlanBinding.planContentSha256;
  receipt.shadowOnly = {orderId: marker.orderId, providerCalls: 0, observedTopicPoolPassRate: observedPassRate,
    passRateSource, syntheticVerdictCount: shadowStubs.size};
  const sealed = sealTreatmentLadderReceipt(receipt);
  fs.writeFileSync(path.join(reviewRoot, "treatment_ladder_receipt.json"), `${JSON.stringify(sealed, null, 2)}\n`);
  const mediaPlanSha256 = crypto.createHash("sha256").update(fs.readFileSync(path.join(shadowRoot, "build/media_plan.json"))).digest("hex");
  selections.assignmentState = {status: "COMPLETE", candidateBatchHash: candidates.batchHash, finalSelections: Object.keys(selections.items || {}).length,
    provisionalSelections: {}, unresolved: [], unresolvedDetails: {}, coverage: {total: visualAssignments.length, resolved: visualAssignments.length, unresolved: 0}};
  selections.batchHash = candidates.batchHash;
  selections.reviewerRole = "independent-media-critic";
  selections.reviewerRunId = "w181-shadow-deterministic-draft";
  selections.candidateProducerRunId = candidates.producerRunId;
  selections.reviewerModels = ["deterministic-shadow-stub"];
  selections.shadowOnlyVisualAssignments = visualAssignments;
  selections.shadowOnlyReview = {orderId: marker.orderId, priorTopicPoolReviews: priorReviewed, priorTopicPoolPasses: priorPassed,
    observedTopicPoolPassRate: observedPassRate, passRateSource, syntheticVerdictCount: shadowStubs.size, providerCalls: 0, ledgerReused: true,
    sourcePlanSha256: mediaPlanSha256, note: "Synthetic verdicts are for this copied shadow only; no visual review or media generation occurred."};
  fs.writeFileSync(path.join(reviewRoot, "selections.json"), `${JSON.stringify(selections, null, 2)}\n`);
  writeTranscript(`W181 shadow S15 deterministic queued-review stubs ${JSON.stringify({priorReviewed, priorPassed, observedPassRate, passRateSource, queuedAllocations: allQueued.length, syntheticVerdicts: shadowStubs.size, allocations: visualAssignments.length, providerCalls: 0, lowerRungTreatmentPlanner: true})}`);
  return {receipt: sealed, candidates, selections, visualAssignments, queuedAllocationCount: allQueued.length,
    priorReviewed, priorPassed, observedPassRate, syntheticVerdictCount: shadowStubs.size};
}

>>>>>>> theirs
function installShadowOnlyMissEvidence() {
  const candidates = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
  const shortlist = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/shortlist.json"), "utf8"));
  const missesFile = path.join(shadowRoot, "assets/history/_review/misses.json");
  const misses = JSON.parse(fs.readFileSync(missesFile, "utf8"));
  if (shortlist.batchHash !== candidates.batchHash || misses.batchHash !== candidates.batchHash) throw new Error("shadow-only miss evidence refused stale S15 batch inputs");
  let stubCount = 0;
  for (const [name, record] of Object.entries(candidates.items || {})) {
    if (record?.outcome !== "documented-miss") continue;
    const contract = shortlist.missShortlistContract?.allocations?.[name];
    if (!contract || !Array.isArray(contract.itemIds)) throw new Error(`${name}: S13 did not emit the current miss shortlist contract`);
    const miss = misses.items?.[name];
    if (!miss || miss.status !== "verified-miss") throw new Error(`${name}: current documented miss has no durable S15 miss evidence`);
    const priorRows = new Map((miss.reviewedCandidates || []).map(row => [String(row?.id || ""), row]));
    miss.reviewedCandidates = contract.itemIds.map(id => {
      const prior = priorRows.get(String(id));
      if (prior) return prior;
      const candidate = (record.candidates || []).find(row => String(row?.id || "") === String(id));
      if (!candidate) throw new Error(`${name}: contracted candidate ${id} is missing from the current batch`);
      stubCount += 1;
      const title = String(candidate.title || candidate.name || "untitled candidate").slice(0, 180);
      const description = String(candidate.description || candidate.query || "no description metadata").slice(0, 220);
      const metadata = `Shadow-only deterministic stub for ${id}: ${candidate.mediaType || "unknown media"} from ${candidate.provider || "unknown provider"}; title ${title}; metadata ${description}. No visual review was performed.`;
      return {
        id: String(id),
        failedDimensions: ["shadow-only-unverified-candidate"],
        verifiedContent: metadata,
        reason: "Shadow-only deterministic placeholder for a provider-free terminal-verifier exercise; it makes no claim about visual quality and must not be promoted from the copied shadow state.",
        shadowOnly: true,
      };
    });
    miss.shadowOnlyEvidenceMode = "provider-free-deterministic-stub-for-this-shadow-copy-only";
  }
  fs.writeFileSync(missesFile, `${JSON.stringify(misses, null, 2)}\n`);
  writeTranscript(`shadow-only miss evidence rows added=${stubCount}; evidence marker=provider-free-deterministic-stub-for-this-shadow-copy-only`);
  return stubCount;
}

<<<<<<< ours
const shadowOnlyMissStubs = installShadowOnlyMissEvidence();

let historyReview = runPackage("history:review");
=======
function runW181AfterS15(shadowLadder, historyReview) {
  if (!historyReview.ok) throw new Error(`W181 shadow S15 verification failed: ${historyReview.stderr || historyReview.stdout}`);
  const apply = runPackage("history:apply");
  if (!apply.ok) {
    const planDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/media_plan.json"), "utf8"));
    const head = spawnSync("git", ["rev-parse", "HEAD"], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false}).stdout.trim();
    const planStage = {stageId: "S09", status: "succeeded", plan: planDoc,
      planHash: crypto.createHash("sha256").update(JSON.stringify(planDoc)).digest("hex"),
      durationMs: Math.round(Number(planDoc.durationSec) * 1000)};
    const base = {runIdentity: "W181-shadow-diagnostic", projectIdentity: "W181-shadow-channel", episodeIdentity: episode,
      expectedHead: head, actualHead: head};
    const visualAssignments = shadowLadder.visualAssignments;
    const selections = visualAssignments.filter(row => ["reviewed-footage", "still-motion"].includes(row.outcome)).map(row => ({
      allocationId: row.allocationId, candidateId: row.candidateId, sha256: row.candidateSha256,
      assignmentIdentity: row.allocationId, decision: "final", fillRung: row.fillRung, mediaType: row.mediaType,
    }));
    const reviewStage = {stageId: "S15", status: "succeeded", selections, visualAssignments,
      selectionHash: crypto.createHash("sha256").update(JSON.stringify(visualAssignments)).digest("hex")};
    const s16 = runApplySelections({...base, stageId: "S16", plan: planStage, review: reviewStage});
    const diagnosticResiduals = visualAssignments.filter(row => row.outcome === "generated-residual").map(row => ({
      residualId: `shadow-diagnostic-${row.allocationId}`, allocationId: row.allocationId,
      generatedSha256: crypto.createHash("sha256").update(`W181-diagnostic-generated-stub\n${episode}\n${row.allocationId}`).digest("hex"),
      reviewAttestationHash: crypto.createHash("sha256").update(`W181-diagnostic-review-stub\n${episode}\n${row.allocationId}`).digest("hex"),
      rights: {basis: "diagnostic-stub", provider: "none", model: "none"}, terminalAttested: true, generationEligible: true,
    }));
    const s17 = s16.status === "succeeded" ? runGeneratedResiduals({...base, stageId: "S17", manifest: s16, residuals: diagnosticResiduals}) : null;
    const s18 = s17?.status === "succeeded" ? runMediaCensus({...base, stageId: "S18", plan: planStage, manifest: s16,
      generated: s17, transcriptDurationMs: Math.round(Number(planDoc.durationSec) * 1000), visualFillPolicy: loadVisualFillPolicy(shadowRoot)}) : null;
    const supervisorProbe = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: engineRoot, candidateEngineTreeHash: engineHash});
    const probeRow = supervisorProbe.rows.find(row => String(row.episode || "").toUpperCase() === episode);
    const stalePlan = /media plan changed after candidate generation|planbindingvalid|plan binding/i.test(`${apply.stdout}\n${apply.stderr}`);
    const currentPlanSha256 = crypto.createHash("sha256").update(fs.readFileSync(path.join(shadowRoot, "build/media_plan.json"))).digest("hex");
    const report = {
      orderId: marker.orderId, episode, shadowOnly: true, providerCalls: 0, mediaBytesCopied: false,
      s15: {status: "PASS", assignments: visualAssignments.length, queuedAllocations: shadowLadder.queuedAllocationCount,
        priorTopicPoolReviews: shadowLadder.priorReviewed, priorTopicPoolPasses: shadowLadder.priorPassed,
        observedPassRate: shadowLadder.observedPassRate, syntheticQueueVerdicts: shadowLadder.syntheticVerdictCount},
      s16: {status: "BLOCKED", producerStep: "history:apply", reason: stalePlan ? "candidate plan binding is stale; canonical apply gate refused" : "canonical apply gate refused",
        planBinding: {candidatePlanSha256: shadowLadder.candidates.planSha256 || null,
          candidatePlanContentSha256: shadowLadder.candidates.planContentSha256 || null,
          receiptResultingPlanSha256: shadowLadder.receipt.resultingPlanSha256 || null, currentPlanSha256},
        diagnosticEngineResult: s16.status, assignments: visualAssignments.length, appliedMediaSelections: selections.length},
      s17: {status: s17?.status === "succeeded" ? "DIAGNOSTIC_ONLY" : "NOT_RUN", diagnosticEngineResult: s17?.status || null,
        residuals: diagnosticResiduals.length, mediaGenerated: false},
      s18: {status: s18?.status === "succeeded" ? "DIAGNOSTIC_PASS_ONLY" : "BLOCKED", diagnosticEngineResult: s18?.status || null,
        diagnosticCode: s18?.reason || null, diagnosticErrors: s18?.errors || [], rungMix: visualAssignmentCounts(visualAssignments),
        movingFootageShare: visualAssignmentCounts(visualAssignments).movingFootageShare,
        fillWarnings: s18?.visualFillPriority?.warnings || s18?.census?.visualFillWarnings || []},
      supervisorProbe: probeRow ? {stage: probeRow.stage, claimable: probeRow.claimable, status: probeRow.status} : null,
      s19Claimable: false, copiedSupervisorProgressPersisted: false,
      packageSteps: summaries.slice(-2),
    };
    const reportFile = path.join(transcriptDir, "W181-S16-S18-summary.json");
    fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
    writeTranscript(`W181 shadow blocked summary ${JSON.stringify(report)}`);
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = 1;
    return;
  }
  const reviewRoot = path.join(shadowRoot, "assets/history/_review");
  const generatedRoot = path.join(shadowRoot, "assets/generated");
  const terminalFile = path.join(reviewRoot, "terminal_miss_attestation.json");
  const terminal = JSON.parse(fs.readFileSync(terminalFile, "utf8"));
  const manifestFile = path.join(generatedRoot, "generated_image_manifest.json");
  const manifestAssets = (terminal.terminalMisses || []).map(row => {
    const stubHash = crypto.createHash("sha256").update(`W181-shadow-generated-v1\n${episode}\n${row.allocationId}\n${row.name}`).digest("hex");
    const generatedAt = new Date().toISOString();
    return {name: row.name, episode, beatId: row.beatId, allocationId: row.allocationId, fileSha256: stubHash,
      rights: {basis: "shadow-only", provider: "shadow-only", model: "none", generatedAt, promptSha256: crypto.createHash("sha256").update(`shadow:${row.name}`).digest("hex")},
      provenance: {basis: "shadow-only", provider: "shadow-only", model: "none", generatedAt, requestId: `shadow:${row.allocationId}`},
      terminalAttested: true, generationEligible: true,
      terminalEligibility: {path: "assets/history/_review/terminal_miss_attestation.json", sha256: crypto.createHash("sha256").update(fs.readFileSync(terminalFile)).digest("hex"), episode},
      shadowOnly: true, orderId: marker.orderId};
  });
  const generatedManifest = {schemaVersion: 2, episode, assets: manifestAssets, shadowOnly: {orderId: marker.orderId, mediaBytesWritten: false, generated: false}};
  fs.mkdirSync(path.dirname(manifestFile), {recursive: true});
  fs.writeFileSync(manifestFile, `${JSON.stringify(generatedManifest, null, 2)}\n`);
  const manifestSha256 = crypto.createHash("sha256").update(fs.readFileSync(manifestFile)).digest("hex");
  const draftFile = path.join(generatedRoot, "_review/generated_review.json");
  fs.mkdirSync(path.dirname(draftFile), {recursive: true});
  fs.writeFileSync(draftFile, `${JSON.stringify({schemaVersion: 1, episode, manifest: "assets/generated/generated_image_manifest.json", manifestSha256,
    reviewerRole: "shadow-only", reviewerRunId: "w181-shadow-stub-review", reviews: manifestAssets.map(row => ({name: row.name, manifestName: row.name, shadowOnly: true})),
    shadowOnly: true, orderId: marker.orderId}, null, 2)}\n`);
  const generatedReview = runPackage("media:generated-review");
  if (!generatedReview.ok) throw new Error(`W181 shadow S17 review stub failed: ${generatedReview.stderr || generatedReview.stdout}`);
  const census = runPackage("media:census");
  if (!census.ok) throw new Error(`W181 shadow S18 census failed: ${census.stderr || census.stdout}`);

  const planDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "build/media_plan.json"), "utf8"));
  const historyManifest = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/history_manifest.json"), "utf8"));
  const generatedAttestationFile = path.join(generatedRoot, "_review/generated_review_attestation.json");
  const generatedAttestation = JSON.parse(fs.readFileSync(generatedAttestationFile, "utf8"));
  const generatedResiduals = manifestAssets.map(row => ({residualId: row.name, allocationId: row.allocationId, generatedSha256: row.fileSha256,
    reviewAttestationHash: crypto.createHash("sha256").update(fs.readFileSync(generatedAttestationFile)).digest("hex"), rights: row.rights,
    terminalAttested: true, generationEligible: true}));
  const head = spawnSync("git", ["rev-parse", "HEAD"], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false}).stdout.trim();
  const base = {runIdentity: "W181-shadow-stage-run", projectIdentity: "W181-shadow-channel", episodeIdentity: episode,
    expectedHead: head, actualHead: head};
  const planStage = {stageId: "S09", status: "succeeded", plan: planDoc, planHash: crypto.createHash("sha256").update(JSON.stringify(planDoc)).digest("hex"), durationMs: Math.round(Number(planDoc.durationSec) * 1000)};
  const visualAssignments = historyManifest.visualAssignments;
  const shadowSelections = visualAssignments.filter(row => ["reviewed-footage", "still-motion"].includes(row.outcome)).map(row => ({
    allocationId: row.allocationId, candidateId: row.candidateId, sha256: row.candidateSha256, assignmentIdentity: row.allocationId,
    decision: "final", fillRung: row.fillRung, mediaType: row.mediaType,
  }));
  const reviewStage = {stageId: "S15", status: "succeeded", selections: shadowSelections, visualAssignments,
    selectionHash: crypto.createHash("sha256").update(JSON.stringify(visualAssignments)).digest("hex")};
  const s16 = runApplySelections({...base, stageId: "S16", plan: planStage, review: reviewStage});
  const s17 = runGeneratedResiduals({...base, stageId: "S17", manifest: s16, residuals: generatedResiduals});
  const s18 = runMediaCensus({...base, stageId: "S18", plan: planStage, manifest: s16, generated: s17,
    transcriptDurationMs: Math.round(Number(planDoc.durationSec) * 1000), visualFillPolicy: loadVisualFillPolicy(shadowRoot)});
  const censusFile = path.join(shadowRoot, "build/storyboard/media_census.json");
  const persistedCensus = JSON.parse(fs.readFileSync(censusFile, "utf8"));
  const stageJournal = readStageJournal(shadowRoot);
  const s18StageRun = stageJournal.lastCompleted;
  const trustedCensusStage = stageTrustworthy("media-census", {root: shadowRoot, episode});
  if (!trustedCensusStage.ok || s18StageRun?.stage !== "media-census" || s18StageRun?.episode !== episode || s18StageRun?.status !== "completed")
    throw new Error(`W181 shadow cannot advance its copied supervisor projection without a trustworthy S18 package-stage completion: ${trustedCensusStage.reason || "latest completed stage is not media-census"}`);
  const proofFiles = ["assets/history/history_manifest.json", "assets/generated/_review/generated_review_attestation.json", "build/storyboard/media_census.json"];
  const proofHashes = Object.fromEntries(proofFiles.map(relative => [relative, crypto.createHash("sha256").update(fs.readFileSync(path.join(shadowRoot, relative))).digest("hex")]));
  const shadowProgressProof = {kind: "w181-shadow-completed-stages", orderId: marker.orderId, episode, through: "S18",
    stageRunId: s18StageRun.runId, censusStatus: persistedCensus.status, evidenceSha256: proofHashes};
  shadowProgressProof.proofSha256 = crypto.createHash("sha256").update(JSON.stringify(shadowProgressProof)).digest("hex");
  const jobRows = [];
  for (const entry of fs.readdirSync(path.join(shadowRoot, "production/jobs"), {withFileTypes: true})) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const dir = path.join(shadowRoot, "production/jobs", entry.name);
    try {
      const job = JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8"));
      if (String(job.episode || "").toUpperCase() === episode) jobRows.push({dir, job});
    } catch {}
  }
  if (jobRows.length !== 1 || jobRows[0].job.state?.status !== "claimed" || jobRows[0].job.state?.failure)
    throw new Error(`W181 shadow expected one healthy claimed copied ${episode} job before S18 claimability probe`);
  const shadowSupervisor = new AutopilotSupervisor({root: shadowRoot, executor: {}, reasoningAdapter: {},
    candidateEngineRoot: engineRoot, candidateEngineTreeHash: engineHash});
  shadowSupervisor.persist(jobRows[0].dir, jobRows[0].job, {status: "claimed", failure: null, deferredWorker: null, blockedExternal: null,
    lastProgressStage: "S18", shadowProgressProof});
  const finalProbe = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: engineRoot, candidateEngineTreeHash: engineHash});
  const row = finalProbe.rows.find(item => String(item.episode || "").toUpperCase() === episode);
  const report = {
    orderId: marker.orderId, episode, shadowOnly: true, providerCalls: 0, mediaBytesCopied: false,
    s15: {status: historyReview.ok ? "PASS" : "FAIL", priorTopicPoolReviews: shadowLadder.priorReviewed, priorTopicPoolPasses: shadowLadder.priorPassed,
      observedPassRate: shadowLadder.observedPassRate, syntheticQueueVerdicts: shadowLadder.syntheticVerdictCount},
    s16: {status: apply.ok && s16.status === "succeeded" ? "PASS" : "FAIL", assignments: visualAssignments.length, appliedMediaSelections: shadowSelections.length},
    s17: {status: generatedReview.ok && s17.status === "succeeded" ? "PASS" : "FAIL", residuals: generatedResiduals.length, mediaGenerated: false},
    s18: {status: census.ok && s18.status === "succeeded" && persistedCensus.status === "ready" ? "PASS" : "FAIL",
      rungMix: s18.census?.rungMix || null, movingFootageShare: s18.census?.rungMix?.movingFootageShare ?? null,
      fillWarnings: s18.census?.visualFillWarnings || [], producerCensusStatus: persistedCensus.status},
    supervisorProbe: row ? {stage: row.stage, claimable: row.claimable, status: row.status} : null,
    s19Claimable: row?.stage === "S18" && row?.claimable === true,
    pureStageResults: {S16: s16.status, S17: s17.status, S18: s18.status},
    packageSteps: summaries.slice(-4),
  };
  const reportFile = path.join(transcriptDir, "W181-S16-S18-summary.json");
  fs.writeFileSync(reportFile, `${JSON.stringify(report, null, 2)}\n`);
  writeTranscript(`W181 shadow pipeline summary ${JSON.stringify(report)}`);
  console.log(JSON.stringify(report, null, 2));
  if (report.s16.status !== "PASS" || report.s17.status !== "PASS" || report.s18.status !== "PASS" || !report.s19Claimable) process.exitCode = 1;
}

const shadowLadder = marker.orderId === "W181-S16-S18-FINISH" ? prepareShadowOnlyLadder() : null;
const shadowOnlyMissStubs = marker.orderId === "W181-S16-S18-FINISH" ? 0 : installShadowOnlyMissEvidence();

let historyReview = runPackage("history:review");
if (marker.orderId === "W181-S16-S18-FINISH") {
  runW181AfterS15(shadowLadder, historyReview);
  process.exit();
}
>>>>>>> theirs
const jobRows = [];
for (const entry of fs.readdirSync(path.join(shadowRoot, "production/jobs"), {withFileTypes: true})) {
  if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
  const dir = path.join(shadowRoot, "production/jobs", entry.name);
  try {
    const job = JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8"));
    if (String(job.episode || "").toUpperCase() === episode) jobRows.push({dir, job});
  } catch {}
}
if (jobRows.length !== 1) throw new Error(`shadow S15 expected exactly one copied ${episode} job; found ${jobRows.length}`);
const {dir: jobDir, job} = jobRows[0];
const receiptAfterVerify = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
const candidateAfterVerify = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
const terminalAttestationFile = path.join(jobDir, "terminal-review-quality-attestation.json");
const terminalAttestationSha256 = fs.existsSync(terminalAttestationFile)
  ? crypto.createHash("sha256").update(fs.readFileSync(terminalAttestationFile)).digest("hex") : null;
const terminalProofCurrent = job.state?.qualityGapRecovery?.terminalMissRecovery?.status === "failed-verification"
  && receiptAfterVerify.batchHash === job.state.qualityGapRecovery.terminalMissRecovery.batchHash
  && receiptAfterVerify.resultingBatchHash === candidateAfterVerify.batchHash
  && receiptAfterVerify.attestationSha256 === terminalAttestationSha256;
const terminalRun = historyReview.ok && terminalProofCurrent
  ? {status: "reverified-existing-hash-bound-terminal-conversion", priorStatus: "failed-verification"}
  : {status: "not-proven", priorStatus: job.state?.qualityGapRecovery?.terminalMissRecovery?.status || null};

const finalProbeReport = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: engineRoot, candidateEngineTreeHash: engineHash});
const finalProbeRow = finalProbeReport.rows.find(row => String(row.episode || "").toUpperCase() === episode);
const executionMap = JSON.parse(fs.readFileSync(path.join(shadowRoot, "production/EXECUTION_MAP.json"), "utf8"));
const progressIndex = executionMap.stages?.findIndex(row => row.id === finalProbeRow?.stage) ?? -1;
const immediateNextStage = progressIndex >= 0 ? executionMap.stages?.[progressIndex + 1]?.id || null : null;
const s16Claimable = historyReview.ok && terminalProofCurrent && finalProbeRow?.claimable === true && immediateNextStage === "S16";
writeTranscript(`post-terminal supervisor_probe ${JSON.stringify({jobId: finalProbeRow?.jobId, status: finalProbeRow?.status, lastProgressStage: finalProbeRow?.stage, claimable: finalProbeRow?.claimable, immediateNextStage, s16Claimable})}`);

const receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
const rungMix = {};
for (const row of receipt.outcomes || []) {
  const key = row.status === "queued-for-review" ? "queued-for-review"
    : row.status === "blocked-by-role-floor" ? "blocked-by-role-floor"
      : row.status === "held-at-role-floor" ? "held-at-role-floor"
        : row.selectedRung || "held-at-role-floor";
  rungMix[key] = (rungMix[key] || 0) + 1;
}
const mix = receipt.visualMixAssessment || {};
const queuedOutcomes = (receipt.outcomes || []).filter(row => row.status === "queued-for-review");
const topicQueuedOutcomes = queuedOutcomes.filter(row => (row.queueType || row.identity?.rungEvidence?.queueType) === "topic-pool");
const selectionDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/selections.json"), "utf8"));
const candidateDoc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
let reviewedTopicPoolPairs = 0;
let passingTopicPoolPairs = 0;
for (const [name, record] of Object.entries(candidateDoc.items || {})) {
  const verdicts = selectionDoc.candidateVerdicts?.[name] || [];
  for (const candidate of record.candidates || []) {
    if (candidate?.mediaType !== "video" || candidate.topicPoolMatch?.poolAlias !== true
        || Number(candidate.topicPoolMatch?.rank) < 1 || Number(candidate.topicPoolMatch?.rank) > 3) continue;
    const contentHash = String(candidate.reviewEvidence?.artifactSha256 || candidate.contentHash || candidate.mediaSha256 || "").toLowerCase();
    const verdict = verdicts.find(row => String(row?.id || "") === String(candidate.id)
      && String(row?.contentHash || row?.artifactHash || "").toLowerCase() === contentHash);
    if (!verdict) continue;
    reviewedTopicPoolPairs += 1;
    if (verdict.passesTolerance === true) passingTopicPoolPairs += 1;
  }
}
const topicPoolPassRate = reviewedTopicPoolPairs ? passingTopicPoolPairs / reviewedTopicPoolPairs : null;
const expectedAdditionalMovingFootage = topicPoolPassRate == null ? null : topicQueuedOutcomes.reduce((sum, row) => {
  const pending = Array.isArray(row.pendingReviewPairs) ? row.pendingReviewPairs.length : 0;
  return sum + (pending ? 1 - Math.pow(1 - topicPoolPassRate, pending) : 0);
}, 0);
const projectedMovingFootageShareIfQueuePasses = expectedAdditionalMovingFootage == null || !receipt.outcomes?.length
  ? null
  : Math.min(1, ((mix.counts?.footage || 0) + expectedAdditionalMovingFootage) / receipt.outcomes.length);
const summary = {
  episode,
  transcript: path.relative(shadowRoot, transcriptFile).replaceAll("\\", "/"),
  supervisorProbe: probeRows[0],
  engineTreeHash: engineHash,
  steps: summaries,
  initialHistoryReview: {
    status: initialHistoryReview.ok ? "PASS" : "REFUSED",
    exitCode: initialHistoryReview.code,
    refusalCounts: initialRefusalCounts,
    startingReceipt: {receiptSha256: startingReceipt?.receiptSha256 || null, generatedAt: startingReceipt?.generatedAt || null, batchHash: startingReceipt?.batchHash || null,
      resultingBatchHash: startingReceipt?.resultingBatchHash || null, currentCandidateBatchHash: startingCandidates.batchHash || null},
  },
  ledgerReviewReuse,
  shadowOnlyMissStubs,
  historyReview: historyReview.ok ? "PASS" : "FAIL",
  historyReviewFailures: historyReview.ok ? [] : String(historyReview.stderr || "").split(/\r?\n/).map(line => line.trim()).filter(line => line.startsWith("- ")).slice(0, 30),
  terminalVerification: {...terminalRun, proofCurrent: terminalProofCurrent},
  postTerminalSupervisorProbe: finalProbeRow ? {jobId: finalProbeRow.jobId, status: finalProbeRow.status, lastProgressStage: finalProbeRow.stage, claimable: finalProbeRow.claimable, immediateNextStage, s16Claimable} : null,
  receiptSha256: receipt.receiptSha256,
  finalReceipt: {generatedAt: receipt.generatedAt || null, batchHash: receipt.batchHash || null, candidateBatchHash: candidateDoc.batchHash || null, planSha256: receipt.planSha256 || null, selectionCandidateBatchHash: selectionDoc.assignmentState?.candidateBatchHash || null},
  allocations: receipt.outcomes?.length || 0,
  rungMix,
  movingFootageShare: mix.shares?.footage ?? null,
  queuedForReview: {
    allocations: queuedOutcomes.length,
    pendingPairs: queuedOutcomes.reduce((sum, row) => sum + (row.pendingReviewPairs?.length || 0), 0),
    topicPoolAllocations: topicQueuedOutcomes.length,
    topicPoolPendingPairs: topicQueuedOutcomes.reduce((sum, row) => sum + (row.pendingReviewPairs?.length || 0), 0),
    reviewedTopicPoolPairs,
    passingTopicPoolPairs,
    observedPassRate: topicPoolPassRate,
    projectedMovingFootageShareIfQueuePasses,
    projectionNote: "Expected allocation share before global reuse and spacing assignment constraints.",
  },
  visualCounts: mix.counts || null,
  designedCount: mix.counts?.designedTreatment ?? 0,
  designedOnlyCount: mix.counts?.designed ?? 0,
  generatedCount: mix.counts?.generated ?? 0,
  ledgerReconciliation: (() => {
    const doc = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/selections.json"), "utf8"));
    const ledger = doc.assignmentState?.ledgerReconciliation;
    if (!ledger) return null;
    const deferredFile = path.join(transcriptDir, "deferred_pairs.json");
    fs.writeFileSync(deferredFile, `${JSON.stringify({batchHash: doc.assignmentState?.candidateBatchHash || null, pairs: ledger.deferredPairs || []}, null, 2)}\n`);
    return {
      providerCalls: ledger.providerCalls,
      networkRequests: ledger.networkRequests,
      ledgerHits: ledger.ledgerHits,
      ledgerMisses: ledger.ledgerMisses,
      checkpointVerdicts: ledger.checkpointVerdicts || 0,
      checkpointSelectionFailures: ledger.checkpointSelectionFailures?.length || 0,
      deferredPairCount: ledger.deferredPairs?.length || 0,
      deferredPairsFile: path.relative(shadowRoot, deferredFile).replaceAll("\\", "/"),
    };
  })(),
};
writeTranscript(`shadow_s15 summary ${JSON.stringify(summary)}`);
console.log(JSON.stringify(summary, null, 2));
if (!historyReview.ok || !terminalProofCurrent || !s16Claimable) process.exitCode = 1;
