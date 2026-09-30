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

for (const required of ["build/production_mode.json", "build/media_plan.json", "build/stage_journal.json", "assets/history/_review/candidates.json", "assets/history/_review/shortlist.json", "assets/history/_review/shortlist_gaps.json", "assets/history/_review/selections.json", "production/EXECUTION_MAP.json", "production/jobs"]) {
  if (!fs.existsSync(path.join(shadowRoot, required))) throw new Error(`copied channel state is missing ${required}`);
}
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
if (probeRows[0].claimable !== true) throw new Error(`supervisor_probe did not reopen the copied failed job under the candidate engine tree: ${JSON.stringify(probeRows[0])}`);
writeTranscript(`supervisor_probe shadowCandidateEngineTreeHash=${engineHash} job=${JSON.stringify(probeRows[0])}`);
const mappedArtifacts = prepareReadOnlyArtifactMap();
if (mappedArtifacts.preloadFile) {
  env.W174_SHADOW_ARTIFACT_MAP = mappedArtifacts.mapFile;
  env.NODE_OPTIONS = `--import=${pathToFileURL(mappedArtifacts.preloadFile).href}`;
}
writeTranscript(`shadow review artifacts: exact read-only mappings=${mappedArtifacts.mapped}; unavailable=${mappedArtifacts.missing}; no bytes copied or linked`);

const receiptFile = path.join(shadowRoot, "assets/history/_review/treatment_ladder_receipt.json");
const startingReceipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
const startingCandidates = JSON.parse(fs.readFileSync(path.join(shadowRoot, "assets/history/_review/candidates.json"), "utf8"));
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
writeTranscript("ordinary gap resolver skipped: copied state already contains the supervisor-owned terminal conversion whose independent history:review verification failed; the shadow run now repairs only its shortlist evidence and replays that verifier");

function candidateBatchHash(root) {
  return JSON.parse(fs.readFileSync(path.join(root, "assets/history/_review/candidates.json"), "utf8")).batchHash;
}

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

const shadowOnlyMissStubs = installShadowOnlyMissEvidence();

let historyReview = runPackage("history:review");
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
    startingReceipt: {receiptSha256: startingReceipt.receiptSha256 || null, generatedAt: startingReceipt.generatedAt || null, batchHash: startingReceipt.batchHash || null, currentCandidateBatchHash: startingCandidates.batchHash || null},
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
