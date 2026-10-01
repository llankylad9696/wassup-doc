#!/usr/bin/env node
import crypto from "node:crypto";
import {execFileSync, spawnSync} from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { purgeEpisodeMedia } from "../../build/tools/lib/episode_media_retention.mjs";
import { AutopilotSupervisor } from "../../build/tools/lib/autopilot_supervisor.mjs";
import { bindPoolFirstCoverageProjection } from "../../build/tools/bind_media_plan_intent.mjs";
import { harvestPoolFirst } from "../../build/tools/lib/media_pool_adapter.mjs";
import { apiTiers, relevantProviders, providerQueryJobs } from "../../build/tools/lib/sourcing_policy.mjs";
import { computeBatchHash } from "../../build/tools/lib/batch_hash.mjs";
import { FLOW_IDS, hashCanonical } from "../../build/tools/lib/media_flow_identity.mjs";
import { createClipUseDecision } from "../../build/tools/lib/clip_use_decision.mjs";
import { assertThirdPartyCreditCoverage } from "../../build/tools/lib/clip_credit_binding.mjs";
import { buildSourcesCreditsSection, writeCreditsDocuments } from "../../build/tools/lib/clip_credits.mjs";
import { renderedSourceCreditCoverageErrors, validateSourceCreditPlacement } from "../../build/tools/lib/source_credit_layout.mjs";
import { computeEngineTreeHash } from "../../build/tools/lib/engine_tree.mjs";
import { probeSupervisor } from "../../build/tools/supervisor_probe.mjs";
import { createEvidenceContext } from "../../engine/adapters/evidence_context.mjs";
import { mapInput as mapS10 } from "../../engine/adapters/mappers/S10.mjs";
import { mapInput as mapS11 } from "../../engine/adapters/mappers/S11.mjs";
import { mapInput as mapS12 } from "../../engine/adapters/mappers/S12.mjs";
import { runMediaProviderPreflight } from "../../engine/stages/S08/media-provider-preflight/index.mjs";
import { runMediaPlan } from "../../engine/stages/S09/media-plan/index.mjs";
import { runOwnedLibrary } from "../../engine/stages/S10/owned-library/index.mjs";
import { runOwnedLibraryReview } from "../../engine/stages/S11/owned-library-review/index.mjs";
import { runCandidates } from "../../engine/stages/S12/candidates/index.mjs";
import { runMediaShortlist } from "../../engine/stages/S13/media-shortlist/index.mjs";
import { runReviewArtifacts } from "../../engine/stages/S14/review-artifacts/index.mjs";
import { runMediaReview } from "../../engine/stages/S15/media-review/index.mjs";
import { runApplySelections } from "../../engine/stages/S16/apply-selections/index.mjs";
import { runGeneratedResiduals } from "../../engine/stages/S17/generated-residuals/index.mjs";
import { runMediaCensus } from "../../engine/stages/S18/media-census/index.mjs";
import { runMusic } from "../../engine/stages/S19/music/index.mjs";
import { runSfx } from "../../engine/stages/S20/sfx/index.mjs";
import { runStoryboard } from "../../engine/stages/S21/storyboard-cycles/index.mjs";
import { runBridge } from "../../engine/stages/S22/storyboard-lock-compile-render-input-bridge/index.mjs";
import { runCompositionGeneration } from "../../engine/stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit } from "../../engine/stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly } from "../../engine/stages/S25/autonomous-guarded-assembly/index.mjs";
import { ROUTE_TYPES, runSummaryRouting } from "../../engine/stages/S26/run-summary-routing/index.mjs";
import { runSemanticQa } from "../../engine/stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification } from "../../engine/stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization } from "../../engine/stages/S29/delivery-finalization/index.mjs";
import { runProjectClose } from "../../engine/stages/S30/project-close/index.mjs";
import { allocationsFromMediaPlan } from "../../engine/stages/shared/media_plan_allocations.mjs";
import { digest } from "../../engine/stages/S08/media-provider-preflight/media_common.mjs";
import { mockFrameReview, mockMediaReview, mockSourceBatch, mockStoryboardAuthor, mockStoryboardReview } from "../../engine/tests/fixtures/pipeline_mock_responses.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_COPY_FILE_BYTES = 25 * 1024 * 1024;
const LARGE_NONMEDIA_STATE_FILES = new Set(["build/gate_manifest.json"]);
const OMIT_DIRS = new Set([".git", "node_modules", ".tmp", ".codex", ".supervisor-lease", "secrets"]);
const OMIT_FILES = new Set([".env", ".env.local", "credentials.md"]);
const TEXT_STATE_EXTENSIONS = new Set([".json", ".md", ".txt", ".csv", ".tsv", ".log", ".yaml", ".yml", ".xml", ".html", ".css", ".js", ".mjs", ".srt", ".vtt"]);
const STAGE_IDS = Array.from({length: 30}, (_, index) => `S${String(index + 1).padStart(2, "0")}`);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = (file) => sha256(fs.readFileSync(file));

function readJson(root, relative) {
  return JSON.parse(fs.readFileSync(path.join(root, ...relative.split("/")), "utf8"));
}

function writeJson(root, relative, value) {
  const target = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`);
  return target;
}

function resolveFuturePath(target) {
  let ancestor = path.resolve(target);
  const suffix = [];
  while (!fs.existsSync(ancestor)) {
    suffix.unshift(path.basename(ancestor));
    const parent = path.dirname(ancestor);
    if (parent === ancestor) break;
    ancestor = parent;
  }
  return path.resolve(fs.realpathSync(ancestor), ...suffix);
}

function copyProjectTree(sourceRoot, destinationRoot) {
  const stats = { filesCopied: 0, bytesCopied: 0, excludedFiles: 0, excludedBytes: 0, excludedDirectories: 0, reasons: {} };
  const skip = (reason, size = 0) => {
    stats.excludedFiles += 1;
    stats.excludedBytes += size;
    stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
  };
  const walk = (source, destination) => {
    fs.mkdirSync(destination, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      const from = path.join(source, entry.name);
      const to = path.join(destination, entry.name);
      if (entry.isSymbolicLink()) { stats.excludedDirectories += 1; continue; }
      if (entry.isDirectory()) {
        if (OMIT_DIRS.has(entry.name.toLowerCase())) { stats.excludedDirectories += 1; continue; }
        walk(from, to);
        continue;
      }
      if (!entry.isFile()) continue;
      const size = fs.statSync(from).size;
      const relativeSourcePath = path.relative(sourceRoot, from).split(path.sep).join("/");
      const lowerName = entry.name.toLowerCase();
      if (OMIT_FILES.has(lowerName) || (lowerName.startsWith(".env.") && lowerName !== ".env.example")) { skip("secret-or-local-config", size); continue; }
      const trustedSourceModule = lowerName === "secret_redaction.mjs" && path.extname(lowerName) === ".mjs";
      if (!trustedSourceModule && /(?:secret|credential|api[-_]?key|access[-_]?token|refresh[-_]?token)/i.test(lowerName)) { skip("secret-named-file", size); continue; }
      if (size > MAX_COPY_FILE_BYTES && !LARGE_NONMEDIA_STATE_FILES.has(relativeSourcePath)) { skip("large-file", size); continue; }
      if (LARGE_NONMEDIA_STATE_FILES.has(relativeSourcePath)) {
        fs.mkdirSync(path.dirname(to), { recursive: true });
        fs.copyFileSync(from, to);
        stats.filesCopied += 1;
        stats.bytesCopied += size;
        continue;
      }
      if (!TEXT_STATE_EXTENSIONS.has(path.extname(lowerName))) { skip("media-or-binary", size); continue; }
      let content;
      try {
        content = fs.readFileSync(from);
        const decoded = new TextDecoder("utf-8", {fatal: true}).decode(content);
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(decoded)) throw new Error("binary control byte");
      } catch { skip("media-or-binary", size); continue; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.writeFileSync(to, content);
      stats.filesCopied += 1;
      stats.bytesCopied += size;
    }
  };
  walk(sourceRoot, destinationRoot);
  return stats;
}

function overlayPoolFirstReleaseFiles(shadowRoot) {
  const files = ["build/config/media_flow.json", "build/config/media_flow_selection.json", "production/EXECUTION_MAP.json", "build/tools/refresh_episode_cursor.mjs"];
  let filesCopied = 0;
  for (const relative of files) {
    const source = path.join(ROOT, ...relative.split("/")), destination = path.join(shadowRoot, ...relative.split("/"));
    fs.mkdirSync(path.dirname(destination), {recursive: true});
    fs.copyFileSync(source, destination);
    filesCopied += 1;
  }
  const librarySource = path.join(ROOT, "build/tools/lib"), libraryTarget = path.join(shadowRoot, "build/tools/lib");
  const copied = copyProjectTree(librarySource, libraryTarget);
  return {filesCopied: filesCopied + copied.filesCopied, bytesCopied: copied.bytesCopied};
}

function adoptPoolFirstShadowRoute({shadowRoot, job, episode, engineTreeHash}) {
  const dir = path.join(shadowRoot, ...path.dirname(job.relativePath).split("/"));
  const supervisor = new AutopilotSupervisor({root: shadowRoot, executor: {}, reasoningAdapter: {}, candidateEngineRoot: ROOT, candidateEngineTreeHash: engineTreeHash, getEngineTreeHash: () => engineTreeHash});
  const adopted = supervisor.adoptPoolFirstFlowReleaseRevision({dir, job: job.manifest, release: {engineTreeHash}});
  if (!adopted.ok) throw new Error(`shadow pool-first route revision failed: ${adopted.reason}`);
  if (!adopted.adopted && !adopted.alreadyPoolFirst && !adopted.repeatGuardHit) throw new Error(`shadow episode did not adopt the pool-first route: ${adopted.reason || "route selection was not eligible"}`);
  const refresh = path.join(shadowRoot, "build/tools/refresh_episode_cursor.mjs");
  const result = spawnSync(process.execPath, [refresh, episode], {cwd: shadowRoot, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 1024 * 1024});
  if (result.error || result.status !== 0) throw new Error("supported shadow cursor refresh failed after pool-first route adoption");
  return {adoption: adopted, cursorRefresh: "build/tools/refresh_episode_cursor.mjs"};
}

function currentHead() {
  const headFile = path.join(ROOT, ".git");
  if (fs.statSync(headFile).isFile()) {
    const content = fs.readFileSync(headFile, "utf8").trim();
    const match = content.match(/^gitdir:\s*(.+)$/i);
    if (!match) throw new Error("Could not resolve worktree git directory");
    const gitDir = path.resolve(ROOT, match[1]);
    const head = fs.readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (/^[a-f0-9]{40,64}$/i.test(head)) return head.toLowerCase();
    const branch = head.match(/^ref:\s*(.+)$/);
    if (branch) {
      const loose = path.join(gitDir, branch[1]);
      const commonDirLine = fs.readFileSync(path.join(gitDir, "commondir"), "utf8").trim();
      const commonDir = path.resolve(gitDir, commonDirLine);
      const ref = fs.existsSync(loose) ? loose : path.join(commonDir, branch[1]);
      return fs.readFileSync(ref, "utf8").trim().toLowerCase();
    }
  }
  try {
    const head = execFileSync("git", ["rev-parse", "HEAD"], {cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]}).trim();
    if (/^[a-f0-9]{40,64}$/i.test(head)) return head.toLowerCase();
  } catch {}
  throw new Error("Could not resolve exact engine HEAD");
}

function channelSourceRoot(channel) {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(channel)) throw new Error("channel must be a simple channel slug");
  const checkoutParent = path.basename(path.dirname(ROOT)).toLowerCase() === ".worktrees"
    ? path.resolve(ROOT, "../../..")
    : path.resolve(ROOT, "..");
  return path.join(checkoutParent, "channels", channel);
}

function activeJob(root, episode) {
  let reservation = null;
  try { reservation = readJson(root, "production/reservations/" + episode + "/reservation.json"); } catch {}
  const candidates = ["production/jobs", "production/inbox"].flatMap(base => {
    try { return fs.readdirSync(path.join(root, ...base.split("/")), {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => `${base}/${entry.name}/job.json`); }
    catch { return []; }
  });
  const matches = [];
  for (const relative of candidates) {
    try {
      const job = readJson(root, relative);
      if (job.jobId && String(job.episode || "").toUpperCase() === episode && job.state?.status !== "completed")
        matches.push({jobId: job.jobId, relativePath: relative, manifest: job});
    } catch {}
  }
  if (reservation?.jobId) {
    const reserved = matches.filter(row => row.jobId === reservation.jobId);
    const active = reserved.filter(row => row.relativePath.startsWith("production/jobs/"));
    if (active.length === 1) return active[0];
    if (active.length > 1) throw new Error(`copied channel has ambiguous active job manifests for reserved job ${reservation.jobId}`);
    const inbox = reserved.filter(row => row.relativePath.startsWith("production/inbox/"));
    if (inbox.length === 1) return inbox[0];
    if (inbox.length > 1) throw new Error(`copied channel has ambiguous inbox manifests for reserved job ${reservation.jobId}`);
    throw new Error(`copied channel has no active job manifest matching reservation ${reservation.jobId}`);
  }
  const active = matches.filter(row => row.relativePath.startsWith("production/jobs/"));
  if (active.length === 1) return active[0];
  if (active.length > 1) throw new Error(`copied channel has ambiguous active job manifests bound to ${episode}`);
  const inbox = matches.filter(row => row.relativePath.startsWith("production/inbox/"));
  if (inbox.length === 1) return inbox[0];
  if (inbox.length > 1) throw new Error(`copied channel has ambiguous inbox job manifests bound to ${episode}`);
  throw new Error(`copied channel has no active job manifest bound to ${episode}`);
}

function activeCopiedEpisode(root) {
  const manifests = ["production/jobs", "production/inbox"].flatMap(relative => {
    try { return fs.readdirSync(path.join(root, ...relative.split("/")), {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => path.join(root, ...relative.split("/"), entry.name, "job.json")); }
    catch { return []; }
  }).flatMap(file => {
    try { const job = JSON.parse(fs.readFileSync(file, "utf8")); return job.state?.status !== "completed" && /^EP\d{3,}$/i.test(String(job.episode || "")) ? [String(job.episode).toUpperCase()] : []; }
    catch { return []; }
  });
  const unique = [...new Set(manifests)];
  if (unique.length !== 1) throw new Error(`copied channel must have exactly one active episode; found ${unique.length}`);
  return unique[0];
}

function stageIndex(stage) {
  const index = STAGE_IDS.indexOf(stage);
  if (index < 0) throw new Error("fromStage must be one of S01-S30");
  return index;
}

function readJobInputText(shadowRoot, job, inputName) {
  const relative = job.manifest.inputs?.[inputName];
  if (typeof relative !== "string" || !relative.trim()) return null;
  const jobDir = path.dirname(path.join(shadowRoot, ...job.relativePath.split("/")));
  const target = path.resolve(jobDir, relative);
  const insideJob = path.relative(jobDir, target);
  if (!insideJob || path.isAbsolute(insideJob) || insideJob === ".." || insideJob.startsWith(`..${path.sep}`)) throw new Error(`copied job input path escapes its job directory: ${inputName}`);
  try {
    const value = fs.readFileSync(target, "utf8").replace(/^\uFEFF/, "").replace(/\s+/g, " ").trim();
    return value || null;
  } catch { return null; }
}

function recordMockedSetupStages(report, fromStage, shadowRoot, job, cursor, profile) {
  const start = stageIndex(fromStage);
  if (start > 6) return;
  const transcriptPath = `videos/${report.episode}/build/transcript/audio.json`;
  if (start <= 4 && !fs.existsSync(path.join(shadowRoot, ...transcriptPath.split("/")))) {
    const text = readJobInputText(shadowRoot, job, "script") || readJobInputText(shadowRoot, job, "audio") || "A fixture story follows the evidence through one clear cause and effect.";
    const language = profile.audience?.language || "en-GB";
    writeJson(shadowRoot, transcriptPath, {schemaVersion: 1, episode: report.episode, text, language, segments: [{start: 0, end: 1, text}]});
  }
  const transcript = (() => { try { return readJson(shadowRoot, transcriptPath); } catch { return null; } })();
  const beatsPath = `scripts/${report.episode}/beats.json`;
  if (start <= 5 && !fs.existsSync(path.join(shadowRoot, ...beatsPath.split("/"))) && transcript?.segments?.length) {
    const narration = transcript.segments.map(segment => String(segment.text || "").trim()).filter(Boolean).join(" ") || "A fixture story follows the evidence through one clear cause and effect.";
    writeJson(shadowRoot, beatsPath, {schemaVersion: 1, episode: report.episode, beats: [{id: "fixture-beat", sectionTitle: "The evidence", narration, visualIntent: "Show the evidence behind the explanation", approxDurationSec: 1}]});
    fs.mkdirSync(path.join(shadowRoot, "scripts", report.episode), {recursive: true});
    fs.writeFileSync(path.join(shadowRoot, "scripts", report.episode, "narration.txt"), `${narration}\n`);
  }
  const mediaPlanPath = "build/media_plan.json";
  if (start <= 6 && !fs.existsSync(path.join(shadowRoot, ...mediaPlanPath.split("/")))) {
    const beats = (() => { try { return readJson(shadowRoot, beatsPath).beats; } catch { return []; } })();
    const transcriptEnd = Math.max(0, ...(transcript?.segments ?? []).map(segment => Number(segment.end) || 0));
    const durationSec = Math.max(1, transcriptEnd, ...beats.map(beat => Number(beat.approxDurationSec) || 0));
    let cursorSec = 0;
    const items = beats.map((beat, index) => {
      const share = durationSec / Math.max(1, beats.length);
      const startSec = cursorSec;
      const endSec = index === beats.length - 1 ? durationSec : Math.min(durationSec, startSec + share);
      cursorSec = endSec;
      return {name: `${beat.id}-shot001-shadow`, allocationId: `${beat.id}-primary`, scriptBeatId: beat.id, timelineStartSec: startSec, timelineEndSec: endSec, visualIntent: beat.visualIntent || beat.sectionTitle || "Fixture evidence", evidenceSources: [{id: "offline-shadow-evidence"}]};
    });
    if (items.length) writeJson(shadowRoot, mediaPlanPath, {schemaVersion: 3, episode: report.episode, durationSec, items});
  }
  for (const id of STAGE_IDS.slice(start, 7)) {
    const evidence = id === "S01" ? [job.relativePath, "build/episode_cursor.json"]
      : id === "S05" ? [transcriptPath]
        : id === "S06" ? [beatsPath, `scripts/${report.episode}/narration.txt`]
          : id === "S07" ? [mediaPlanPath] : [];
    const hashes = evidence.map(relative => {
      const file = path.join(shadowRoot, ...relative.split("/"));
      return {path: relative, exists: fs.existsSync(file), sha256: fs.existsSync(file) ? sha256File(file) : null};
    });
    const missing = hashes.filter(item => !item.exists);
    if (missing.length) report.defects.push({stages: [id], classification: "missing-input-evidence", summary: `${id} shadow setup has missing copied evidence: ${missing.map(item => item.path).join(", ")}`});
    report.stageResults.push({id, status: missing.length ? "blocked" : "mocked", evidence: hashes, sourceCursorStage: cursor.stage?.id, providerCalls: 0});
  }
  const modelFixtures = {S05: "offline-transcript-fixture", S06: "offline-script-fixture", S07: "offline-media-plan-fixture"};
  report.mockedResponses.setup = {stages: STAGE_IDS.slice(start, 7), providerCalls: 0, mode: "copied inputs with offline mock outputs", models: Object.fromEntries(Object.entries(modelFixtures).filter(([id]) => stageIndex(id) >= start))};
}

function writeMockCandidatePrerequisites({shadowRoot, channel, runId, episode, mediaPlan, identity, includeShortlist = false}) {
  const sourceMock = mockSourceBatch({kind: `${channel}-shadow`}, mediaPlan.items, identity), candidateRows = {}, shortlistItems = {};
  for (const [index, item] of mediaPlan.items.entries()) {
    if (Object.prototype.hasOwnProperty.call(candidateRows, item.name)) throw new Error(`S12 plan item name is duplicated in the candidate ledger: ${item.name}`);
    const mock = sourceMock.results[index];
    candidateRows[item.name] = {
      allocationId: item.allocationId,
      candidates: [{
        id: mock.candidateId,
        identitySha256: mock.sha256,
        provider: sourceMock.provider,
        providerId: mock.candidateId,
        sourceUrl: `https://example.test/${channel}/${mock.candidateId}`,
        recordUrl: `https://example.test/${channel}/${mock.candidateId}`,
        mediaType: mock.mediaType,
        rights: mock.rights,
        reviewEvidence: {mediaSha256: mock.sha256, artifactSha256: sha256(`candidate-review:${mock.candidateId}`)},
        localPreview: `assets/history/_review/strips/${mock.candidateId}.jpg`,
      }],
    };
    shortlistItems[item.name] = [mock.candidateId];
  }
  const candidateLedger = {schemaVersion: 2, episode, producerRunId: `${runId}-source-mock`, batchHash: sha256(JSON.stringify(candidateRows)), items: candidateRows};
  writeJson(shadowRoot, "assets/history/_review/candidates.json", candidateLedger);
  if (includeShortlist) writeJson(shadowRoot, "assets/history/_review/shortlist.json", {schemaVersion: 1, episode, batchHash: sha256(JSON.stringify(shortlistItems)), items: shortlistItems});
  return sourceMock;
}

async function harvestPoolFirstShadowCandidates({shadowRoot, episode, mediaPlan, plan, identity, ownedInventory}) {
  const registry = readJson(shadowRoot, "build/config/provider_registry.json");
  const apiTierSet = apiTiers(shadowRoot);
  const priorCwd = process.cwd();
  let providerCalls = 0, youtubeCandidates = 0, unknownRightsCandidates = 0;
  let result;
  try {
    process.chdir(shadowRoot);
    result = await harvestPoolFirst({
      plan: mediaPlan,
      providersFor: ({mediaType, slots}) => {
        const byId = new Map();
        for (const slot of slots) for (const provider of relevantProviders(slot, registry)) {
          if ((provider.capabilities || []).includes(mediaType)) byId.set(provider.id, provider);
        }
        return [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
      },
      queryJobsForSlot: (provider, slot, pass) => providerQueryJobs(provider, slot, [pass], {
        includeGenericStockVideo: slot.visualRole === "narrative-broll" && slot.mediaType === "video",
      }),
      isApiSlot: item => apiTierSet.has(item.tier),
      search: async job => {
        providerCalls += 1;
        // Metadata-only, deterministic provider stubs. YouTube remains unverified in the
        // pool and cannot be selected without the separately gated excerpt review lane.
        const isYoutube = job.providerId === "youtube";
        const isArchive = ["nara", "loc", "commons-agency", "wikimedia", "internet-archive"].includes(job.providerId);
        const mediaType = job.mediaType;
        const id = `${job.providerId}:${job.entityId}:${job.searchMediaType}:${job.passId}`;
        const title = `${job.providerId === "youtube" ? "YouTube excerpt candidate" : isArchive ? "Archival record" : "Licensed footage"} for ${job.sourceSlot.visualIntent || job.query}`;
        const candidate = {
          id,
          provider: job.providerId,
          providerId: `${job.entityId}-${job.searchMediaType}-${job.passId}`,
          title,
          description: `Synthetic offline source record matching ${job.sourceSlot.visualIntent || job.query}; metadata stub only.`,
          mediaType,
          sourceUrl: `https://fixture.invalid/${encodeURIComponent(job.providerId)}/${encodeURIComponent(id)}`,
          recordUrl: `https://fixture.invalid/records/${encodeURIComponent(job.providerId)}/${encodeURIComponent(id)}`,
          previewUrl: `https://fixture.invalid/previews/${encodeURIComponent(id)}.jpg`,
          downloadUrl: `https://fixture.invalid/media/${encodeURIComponent(id)}.${mediaType === "video" ? "mp4" : "jpg"}`,
          creator: isArchive ? "Synthetic Public Archive" : `${job.providerId} fixture creator`,
          date: "nineteen thirty eight",
          width: 1920,
          height: 1080,
          duration: mediaType === "video" ? 18 : null,
          rawRights: isYoutube ? "license and excerpt permission unverified" : isArchive ? "public domain fixture assertion" : "CC BY 4.0 fixture assertion",
          license: isYoutube ? "unknown" : isArchive ? "public-domain" : "cc-by",
          rightsStatus: isYoutube ? "unknown" : "licensed",
          rights: {useScope: isYoutube ? "unverified" : "editorial", territory: "world", basis: isYoutube ? "unverified" : isArchive ? "public-domain" : "cc-by", fixtureOnly: true},
          attribution: isYoutube ? "Unverified YouTube source" : `${job.providerId} metadata fixture`,
        };
        if (isYoutube) youtubeCandidates += 1;
        if (isYoutube) unknownRightsCandidates += 1;
        return {candidates: [candidate], totalAvailable: 1, responseShape: "offline-metadata-provider-stub.v1", next: null};
      },
      hashCandidateContent: async candidate => sha256(`metadata-only-shadow-content:${candidate.id}`),
      maxResults: 4,
      concurrency: 24,
      defaultProviderConcurrency: 8,
      producerAgent: "w189-shadow-provider-stubs",
      producerRunId: `w189-${episode}-pool-first-shadow`,
      planPath: "build/media_plan.json",
      planContentSha256: sha256File(path.join(shadowRoot, "build/media_plan.json")),
    });
  } finally {
    process.chdir(priorCwd);
  }
  if (result.status !== "succeeded" || !result.batch?.poolBatchComplete) throw new Error(`shadow S12 pool harvest did not complete: ${result.status}`);
  const batch = result.batch;
  batch.batchHash = computeBatchHash(batch);
  const candidateById = new Map(batch.candidates.map(candidate => [candidate.id, candidate]));
  const candidateRows = {};
  for (const item of mediaPlan.items) {
    if (candidateRows[item.name]) throw new Error(`shadow pool plan repeats item name ${item.name}`);
    const candidates = batch.candidates.filter(candidate => candidate.allocationAliases.some(alias => alias.allocationId === item.allocationId)
      && (candidate.mediaType === item.mediaType || (item.fallbackMediaTypes || []).includes(candidate.mediaType)));
    candidateRows[item.name] = {allocationId: item.allocationId, candidates: candidates.map(candidate => ({
      id: candidate.id,
      identitySha256: candidate.contentSha256,
      provider: candidate.provider,
      providerId: candidate.providerId,
      sourceUrl: candidate.sourceUrl,
      recordUrl: candidate.recordUrl,
      mediaType: candidate.mediaType,
      rights: candidate.rights,
      license: candidate.license,
      rightsStatus: candidate.rightsStatus,
      rawRights: candidate.rawRights,
      attribution: candidate.attribution,
      contentSha256: candidate.contentSha256,
    }))};
  }
  writeJson(shadowRoot, "assets/history/_review/candidates.json", {
    schemaVersion: 2,
    episode,
    producerRunId: batch.producerRunId,
    flowId: FLOW_IDS.POOL_FIRST,
    batchHash: batch.batchHash,
    items: candidateRows,
  });
  const unavailableProviderIds = batch.providerPassMatrix.filter(row => row.returnedCount === 0).map(row => row.providerId);
  return {
    stageBatch: batch,
    providerCalls,
    candidateCount: batch.candidates.length,
    youtubeCandidates,
    unknownRightsCandidates,
    unavailableProviderIds: [...new Set(unavailableProviderIds)].sort(),
    poolIndexInput: {libraryIndexSha256: ownedInventory?.inventory?.metadataLibraryIndexSha256 || ownedInventory?.inventory?.metadataLibrarySha256},
  };
}

function requireSucceeded(stageId, output) {
  if (!output || output.stageId !== stageId || output.status !== "succeeded") {
    const detail = [output?.reason, output?.classification, ...(output?.errors ?? [])].filter(Boolean).join("; ") || JSON.stringify(output);
    throw new Error(`${stageId} failed: ${detail}`);
  }
  return output;
}

function sceneDrafts(beats, sourcePlan, allocations) {
  const beatById = new Map((beats.beats ?? []).map((beat) => [beat.id, beat]));
  const allocationsByBeat = new Map();
  for (const allocation of allocations) {
    const beatId = allocation.scriptBeatId;
    if (!beatId) continue;
    const group = allocationsByBeat.get(beatId) ?? [];
    group.push(allocation);
    allocationsByBeat.set(beatId, group);
  }
  return [...allocationsByBeat.entries()].map(([beatId, group]) => {
    const beat = beatById.get(beatId);
    const sourceRows = sourcePlan.items.filter((item) => item.scriptBeatId === beatId);
    const intents = [...new Set(sourceRows.map((item) => item.visualIntent).filter(Boolean))];
    return {
      sceneId: beatId,
      startMs: Math.min(...group.map((item) => item.startMs)),
      endMs: Math.max(...group.map((item) => item.endMs)),
      allocationIds: group.map((item) => item.id),
      title: beat?.sectionTitle ?? beatId,
      visualIntent: intents.join(" ") || beat?.visualIntent || beatId,
      text: beat?.narration ?? "",
    };
  }).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs || a.sceneId.localeCompare(b.sceneId));
}

function stageSummary(id, output, extra = {}) {
  return { id, status: output.status, outputHash: output.outputHash ?? output.planHash ?? output.batchHash ?? output.shortlistHash ?? output.artifactManifestHash ?? output.selectionHash ?? output.manifestHash ?? output.censusHash ?? output.musicManifestHash ?? output.sfxManifestHash ?? output.storyboardHash ?? output.renderInputHash ?? output.renderPlanHash ?? output.auditPassHash ?? output.runSummaryHash ?? output.routeHash ?? output.semanticQaHash ?? output.deliveryVerificationHash ?? output.deliveryCompleteHash ?? output.projectCloseHash ?? null, ...extra };
}

function writeShadowCreditProof({shadowRoot, episode, selections}) {
  const records = (selections || []).map(row => row.clipUseDecision).filter(Boolean);
  const placements = records.map(record => ({
    id: record.id,
    thirdParty: true,
    decision: record,
    creditText: record.credit.text,
    creditOverlay: {text: record.credit.text, position: record.credit.position, visible: true, requiredForEntireClip: true},
    muted: record.mediaType === "video" ? true : undefined,
  }));
  const coverage = assertThirdPartyCreditCoverage(placements);
  if (!coverage.ok) throw new Error(`shadow source-credit coverage failed: ${coverage.errors.join("; ")}`);
  const videoRows = records.filter(row => row.mediaType === "video").map(row => ({
    id: row.id,
    creditFor: row.id,
    creditRequired: true,
    start: row.used.startSec,
    dur: row.used.endSec - row.used.startSec,
    muted: row.sourceAudioRetained === false,
    sourceAudioPolicy: row.sourceAudioRetained === false ? "stripped" : "retained",
  }));
  const creditRows = records.filter(row => row.mediaType === "video").map(row => ({
    id: `${row.id}_credit`,
    creditFor: row.id,
    sourceCredit: true,
    layoutRole: "source-credit",
    creditPosition: "bottom-left",
    start: row.used.startSec,
    dur: row.used.endSec - row.used.startSec,
    text: row.credit.text,
    l: 192,
    t: 887,
    w: 360,
    h: 29,
  }));
  const layoutErrors = [
    ...creditRows.flatMap(row => validateSourceCreditPlacement(row)),
    ...renderedSourceCreditCoverageErrors(videoRows, creditRows),
  ];
  if (layoutErrors.length) throw new Error(`shadow rendered credit layout failed: ${layoutErrors.join("; ")}`);
  const markup = [
    '<div class="shadow-render" data-credit-audio-policy="stripped">',
    ...records.filter(row => row.mediaType === "video").map(row => `<div id="${row.id}_credit" data-layout-role="source-credit" data-credit-for="${row.id}" data-position="bottom-left" data-required-for-entire-clip="true" data-credit-audio-policy="stripped" style="position:absolute;left:10%;bottom:9%;font-size:19px;opacity:0.63;background:none">${escapeMarkup(row.credit.text)}</div>`),
    "</div>",
  ].join("\n");
  const markupPath = path.join(shadowRoot, "build", "shadow_render_markup.html");
  fs.mkdirSync(path.dirname(markupPath), {recursive: true});
  fs.writeFileSync(markupPath, `${markup}\n`);
  const sourceSection = buildSourcesCreditsSection(records);
  const descriptionPath = path.join(shadowRoot, "videos", episode, "delivery", "metadata_description.md");
  fs.mkdirSync(path.dirname(descriptionPath), {recursive: true});
  fs.writeFileSync(descriptionPath, `# Metadata description\n${sourceSection}`);
  const credits = writeCreditsDocuments({root: shadowRoot, episode, records});
  return {
    thirdPartyVideoCount: records.filter(row => row.mediaType === "video").length,
    sourceSectionPresent: fs.readFileSync(descriptionPath, "utf8").includes("## Sources & credits"),
    lowerLeftOverlayCount: creditRows.length,
    sourceAudioStripped: videoRows.every(row => row.muted && row.sourceAudioPolicy === "stripped"),
    renderMarkupPath: path.relative(shadowRoot, markupPath).replaceAll("\\", "/"),
    renderMarkupSha256: sha256File(markupPath),
    metadataDescriptionPath: path.relative(shadowRoot, descriptionPath).replaceAll("\\", "/"),
    metadataDescriptionSha256: sha256File(descriptionPath),
    creditsMarkdown: path.relative(shadowRoot, credits.markdown).replaceAll("\\", "/"),
    creditsDocx: path.relative(shadowRoot, credits.docx).replaceAll("\\", "/"),
    creditsMarkdownSha256: sha256File(credits.markdown),
    creditsDocxSha256: sha256File(credits.docx),
  };
}

function escapeMarkup(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

export async function shadowRun({ channel, fromStage, sourceRoot = channelSourceRoot(channel), outputRoot = path.join(ROOT, ".tmp", "shadow-runs") }) {
  if (typeof channel !== "string" || !/^[a-z0-9][a-z0-9_-]*$/i.test(channel)) throw new Error("channel must be a simple channel slug");
  const requestedStageIndex = stageIndex(fromStage);
  const startedAt = new Date().toISOString();
  const runId = `${channel}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const runRoot = path.join(outputRoot, runId);
  const shadowRoot = path.join(runRoot, "channel");
  const report = { schemaVersion: 1, runId, channel, fromStage, status: "running", startedAt, sourceRoot, shadowRoot, stageResults: [], supervisorProbeBoundaries: [], mockedResponses: {}, defects: [], limitations: ["S25 assembly, S27 frame observations and S28 media measurements are schema-valid mocks; this run does not render or create a delivery MP4."] };
  let activeStage = null;
  let outputSafe = false;
  let probeJob = null, candidateEngineTreeHash = null;
  const runStage = (id, callback, extra) => {
    activeStage = id;
    const output = requireSucceeded(id, callback());
    report.stageResults.push(stageSummary(id, output, extra));
    if (probeJob && candidateEngineTreeHash) {
      const probe = probeSupervisor({channelRoot: shadowRoot, candidateEngineRoot: ROOT, candidateEngineTreeHash});
      const row = probe.rows.find(item => item.jobId === probeJob.jobId);
      report.supervisorProbeBoundaries.push({afterStage: id, claimable: row?.claimable ?? null, jobStatus: row?.status ?? null, lastProgressStage: row?.stage ?? null});
    }
    return output;
  };
  const persistReport = () => {
    report.finishedAt = new Date().toISOString();
    report.activeStage = activeStage;
    if (!outputSafe) { report.reportPath = null; return; }
    report.reportPath = path.join(runRoot, "report.json");
    fs.writeFileSync(report.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  };

  try {
    if (!fs.statSync(sourceRoot).isDirectory()) throw new Error(`Channel source does not exist: ${sourceRoot}`);
    const sourceAbsolute = fs.realpathSync(sourceRoot), runAbsolute = resolveFuturePath(runRoot);
    const outputRelativeToSource = path.relative(sourceAbsolute, runAbsolute);
    if (!outputRelativeToSource || (!path.isAbsolute(outputRelativeToSource) && outputRelativeToSource !== ".." && !outputRelativeToSource.startsWith(`..${path.sep}`))) throw new Error("shadow output must be outside the source channel tree");
    fs.mkdirSync(runRoot, { recursive: true });
    outputSafe = true;
    report.copy = copyProjectTree(sourceRoot, shadowRoot);
    const requiresPoolFirstRevision = fromStage === "S09" && channel === "titanic-works";
    if (requiresPoolFirstRevision) {
      report.engineOverlay = overlayPoolFirstReleaseFiles(shadowRoot);
      candidateEngineTreeHash = computeEngineTreeHash(ROOT).hash;
      let routeJob = activeJob(shadowRoot, activeCopiedEpisode(shadowRoot));
      const routeRevision = adoptPoolFirstShadowRoute({shadowRoot, job: routeJob, episode: routeJob.manifest.episode, engineTreeHash: candidateEngineTreeHash});
      routeJob = activeJob(shadowRoot, routeJob.manifest.episode);
      probeJob = routeJob.manifest;
      report.poolFirstReleaseAdoption = {kind: routeRevision.adoption.record?.kind || (routeRevision.adoption.repeatGuardHit ? "repeat-guard" : "already-pool-first"), adopted: routeRevision.adoption.adopted === true, repeatGuardHit: routeRevision.adoption.repeatGuardHit === true, invalidatedStages: routeRevision.adoption.record?.invalidatedStages || []};
    }
    const cursor = readJson(shadowRoot, "build/episode_cursor.json");
    const episode = String(cursor.episode || "").toUpperCase();
    if (!/^EP\d{3,}$/i.test(episode)) throw new Error("copied channel cursor has no canonical active episode");
    if (cursor.stage?.id !== fromStage) throw new Error(`Copied channel cursor is ${cursor.stage?.id ?? "unknown"}; requested ${fromStage}.`);
    const previousStage = requestedStageIndex === 0 ? null : STAGE_IDS[requestedStageIndex - 1];
    const lastValidCompleted = cursor.recovery?.lastValidCompleted?.id ?? null;
    if (lastValidCompleted !== previousStage) throw new Error(`Copied channel does not bind ${previousStage ?? "no prior stage"} as the last valid completed stage.`);
    const job = activeJob(shadowRoot, episode);
    if (!probeJob) {
      probeJob = job.manifest;
      candidateEngineTreeHash = computeEngineTreeHash(ROOT).hash;
    }
    const profile = (() => { try { return readJson(shadowRoot, "build/intelligence/channel_profile.json"); } catch { return {}; } })();
    report.episode = episode;
    report.startingState = {jobId: job.jobId, jobPath: job.relativePath, jobStatus: job.manifest.state?.status || null, stage: fromStage, cursorGeneratedAt: cursor.generatedAt, lastValidCompleted};
    report.sourceCursor = { generatedAt: cursor.generatedAt, stage: cursor.stage, lastValidCompleted: cursor.recovery?.lastValidCompleted || null };
    recordMockedSetupStages(report, fromStage, shadowRoot, job, cursor, profile);

    const optionalJson = (relative) => { try { return readJson(shadowRoot, relative); } catch { return null; } };
    let mediaPlan = optionalJson("build/media_plan.json");
    if (requiresPoolFirstRevision) {
      const projection = await bindPoolFirstCoverageProjection({
        root: shadowRoot,
        episode,
        planFile: "build/media_plan.json",
        requestedFlowId: FLOW_IDS.POOL_FIRST,
      });
      mediaPlan = optionalJson("build/media_plan.json");
      report.poolFirstProjection = projection;
    }
    const beatPackage = optionalJson(`scripts/${episode}/beats.json`);
    const transcriptSourcePath = `videos/${episode}/build/transcript/audio.json`;
    const transcriptSource = optionalJson(transcriptSourcePath);
    const reviewSourcePath = "assets/history/_review/library_review.json";
    const reviewAttestationPath = "assets/history/_review/library_review_attestation.json";
    const libraryReviewSource = optionalJson(reviewSourcePath) ?? {};
    const libraryReviewAttestation = optionalJson(reviewAttestationPath);
    const needsSourcingInputs = requestedStageIndex <= 19;
    const needsStoryboardInputs = requestedStageIndex <= 20;
    if (needsSourcingInputs && (!Array.isArray(mediaPlan?.items) || mediaPlan.items.length === 0)) throw new Error("S09 channel media plan has no serialized items.");
    if (needsStoryboardInputs && (!Array.isArray(beatPackage?.beats) || beatPackage.beats.length === 0)) throw new Error("Episode beat package is missing real beats.");
    if (needsSourcingInputs && (!Array.isArray(transcriptSource?.segments) || transcriptSource.segments.length === 0)) throw new Error("Completed S05 transcript has no real segments.");
    const sourceRenderInput = optionalJson("build/render_input.json");
    const sourceRunSummary = optionalJson("build/run_summary_identity.json");
    const sourceStoryboard = optionalJson("build/storyboard/final.json");
    const sourceFinalMedia = optionalJson("build/delivery_verification.json")?.finalMedia;
    const renderEndFrame = Math.max(0, ...(sourceRenderInput?.scenes ?? []).map(scene => Number(scene.endFrame) || 0));
    const durationMs = Math.round(Number(mediaPlan?.durationSec) * 1000) || Number(sourceFinalMedia?.durationMs) || Math.round(renderEndFrame * 1000 / Number(sourceRenderInput?.fps || 30)) || 1000;
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error("copied episode evidence has no usable positive duration");
    if (needsSourcingInputs && (typeof profile.audience?.language !== "string" || !profile.audience.language.trim())) throw new Error("copied channel profile has no audience language");

    const exactHead = currentHead();
    const runIdentity = sourceRunSummary?.runIdentity ?? sourceRenderInput?.runIdentity ?? sourceStoryboard?.runIdentity ?? cursor.runIdentity ?? job.manifest.runIdentity ?? `shadow-${runId}`;
    const projectIdentity = sourceRunSummary?.projectIdentity ?? sourceRenderInput?.projectIdentity ?? sourceStoryboard?.projectIdentity ?? profile.channel_id ?? channel;
    const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity, projectIdentity, episodeIdentity: episode, channel: profile.channel_name ?? channel, profile: profile.format_id ?? "unknown" };
    let plan = null, resolved = { allocations: [], errors: [] }, planHash = null;
    if (needsSourcingInputs) {
      planHash = sha256File(path.join(shadowRoot, "build/media_plan.json"));
      plan = { ...base, schemaVersion: mediaPlan.schemaVersion, stageId: "S09", status: "succeeded", planHash, durationMs, plan: { ...mediaPlan, durationMs } };
      resolved = allocationsFromMediaPlan(plan);
      if (resolved.errors.length > 0) throw new Error(`S09 source plan could not be normalized: ${resolved.errors.join("; ")}`);
      report.prerequisites = { planHash, planItems: mediaPlan.items.length, uniqueAllocations: resolved.allocations.length, realBeats: beatPackage.beats.length, realTranscriptSegments: transcriptSource.segments.length, language: profile.audience.language, libraryReviewRows: Object.keys(libraryReviewSource.items ?? {}).length, libraryReviewAttestationHash: libraryReviewAttestation ? sha256File(path.join(shadowRoot, reviewAttestationPath)) : null };
    } else if (needsStoryboardInputs) {
      if (!Array.isArray(mediaPlan?.items) || !Array.isArray(beatPackage?.beats)) throw new Error("S21 requires the copied media plan and real episode beats.");
      planHash = sha256File(path.join(shadowRoot, "build/media_plan.json"));
      plan = { ...base, schemaVersion: mediaPlan.schemaVersion, stageId: "S09", status: "succeeded", planHash, durationMs, plan: { ...mediaPlan, durationMs } };
      resolved = allocationsFromMediaPlan(plan);
      if (resolved.errors.length > 0) throw new Error(`S09 source plan could not be normalized: ${resolved.errors.join("; ")}`);
    }

    let preflight = null;
    if (needsSourcingInputs) {
      const providers = {
        history: { status: "ready", detail: "offline shadow sourcing fixture", response: { schemaVersion: 1, resultCount: mediaPlan.items.length } },
        gemini: { status: "ready", detail: "offline shadow review fixture", response: { schemaVersion: 1, decision: "fixture-only" } },
        assemblyai: { status: "ready", detail: "offline shadow transcript fixture", response: { schemaVersion: 1, language: profile.audience.language } },
      };
      const runPreflight = () => runMediaProviderPreflight({ ...base, brief: { topic: profile.channel_name }, policy: { allowZeroEgress: true, offlineFixture: true }, providers, ttlMs: 60000 });
      preflight = requestedStageIndex <= 7 ? runStage("S08", runPreflight, {mockedProviders: Object.keys(providers), noEgress: true}) : requireSucceeded("S08", runPreflight());
      report.mockedPrerequisites = { providerPreflight: { stageId: preflight.stageId, status: preflight.status, providers: Object.keys(providers), noEgress: true } };
      if (requestedStageIndex <= 8) runStage("S09", () => runMediaPlan({ ...base, preflight, durationMs, allocations: resolved.allocations }), {evidencePath: "build/media_plan.json", copiedPlanHash: planHash, providerCalls: 0});
    }
    const evidenceContext = (prior) => createEvidenceContext({ root: shadowRoot, episode, head: exactHead, identity: base, prior });
    let ownedInventory = null, libraryReview = null, ownedInventoryInput = null, libraryReviewInput = null;
    if (requestedStageIndex <= 19) {
      ownedInventoryInput = mapS10(evidenceContext({ S09: plan }));
      const runInventory = () => runOwnedLibrary({ ...base, ...ownedInventoryInput });
      ownedInventory = requestedStageIndex <= 9 ? runStage("S10", runInventory) : requireSucceeded("S10", runInventory());
      libraryReviewInput = mapS11(evidenceContext({ S10: ownedInventory }));
      const runLibraryReview = () => runOwnedLibraryReview({ ...base, ...libraryReviewInput });
      libraryReview = requestedStageIndex <= 10 ? runStage("S11", runLibraryReview) : requireSucceeded("S11", runLibraryReview());
      report.hydratedPrerequisites = { S10: { status: ownedInventory.status, inventoryItems: ownedInventory.inventory.items.length }, S11: { status: libraryReview.status, reviewRows: libraryReviewInput.reviews.length, realReviewMapRows: report.prerequisites.libraryReviewRows } };
    }

    let candidates = null, shortlist = null, reviewArtifacts = null, mediaReview = null, selections = null, generated = null;
    let census = null, music = null, sfx = null;
    if (requestedStageIndex <= 19) {
      activeStage = requestedStageIndex <= 11 ? "S12" : fromStage;
      let sourceMock = null, poolCandidateBatch = null;
      if (requestedStageIndex <= 11) {
        if (requiresPoolFirstRevision) {
          const pool = await harvestPoolFirstShadowCandidates({shadowRoot, episode, mediaPlan, plan, identity: base, ownedInventory});
          poolCandidateBatch = pool.stageBatch;
          report.mockedResponses.poolSourcing = {
            providerCalls: pool.providerCalls,
            candidateCount: pool.candidateCount,
            youtubeCandidates: pool.youtubeCandidates,
            unknownRightsCandidates: pool.unknownRightsCandidates,
            unavailableProviderIds: pool.unavailableProviderIds,
            byteDownloads: 0,
          };
        } else sourceMock = writeMockCandidatePrerequisites({shadowRoot, channel, runId, episode, mediaPlan, identity: base});
      } else if (!fs.existsSync(path.join(shadowRoot, "assets/history/_review/candidates.json"))) {
        sourceMock = writeMockCandidatePrerequisites({shadowRoot, channel, runId, episode, mediaPlan, identity: base, includeShortlist: true});
        report.mockedPrerequisites.candidates = {
          stageId: "S12", status: "synthetic-offline-prerequisite", providerCalls: 0,
          reason: "copied channel has no complete candidates.json; S12 and S13 synthetic identities exist only in the isolated shadow copy",
          itemCount: mediaPlan.items.length, candidateCount: sourceMock.results.length,
        };
        report.mockedPrerequisites.shortlist = {stageId: "S13", status: "synthetic-offline-prerequisite", providerCalls: 0, source: "shadow-generated S12 fixture"};
      }
      const mappedCandidates = mapS12(evidenceContext({ S08: preflight, S09: plan, S11: libraryReview }));
      const candidateRunner = () => runCandidates({ ...base, ...mappedCandidates });
      candidates = requestedStageIndex <= 11 ? runStage("S12", candidateRunner, sourceMock ? {mockedCandidates: sourceMock.results.length} : {poolCandidates: poolCandidateBatch?.candidates?.length ?? 0, providerCalls: report.mockedResponses.poolSourcing?.providerCalls ?? 0}) : requireSucceeded("S12", candidateRunner());
      if (poolCandidateBatch) candidates = {...candidates, flowId: FLOW_IDS.POOL_FIRST, batch: poolCandidateBatch, batchHash: poolCandidateBatch.batchHash};
      if (sourceMock) {
        report.mockedResponses.sourcing = { provider: sourceMock.provider, model: sourceMock.model, requestId: sourceMock.requestId, resultCount: sourceMock.results.length };
        writeJson(shadowRoot, "assets/history/_review/candidate_progress.json", candidates.progress);
      }

      const shortlistRunner = () => runMediaShortlist({
        ...base,
        plan,
        candidates,
        libraryInventory: ownedInventory,
        libraryIndexSha256: ownedInventory?.inventory?.metadataLibraryIndexSha256,
        channelId: profile.channel_id || profile.channelId,
        strategyId: mediaPlan.domainStrategy || mediaPlan.strategyId,
      });
      shortlist = requestedStageIndex <= 12 ? runStage("S13", shortlistRunner) : requireSucceeded("S13", shortlistRunner());
      if (requestedStageIndex <= 12 && poolCandidateBatch && shortlist.flowId === FLOW_IDS.POOL_FIRST) {
        const candidateIndex = new Map(shortlist.poolIndex.slices.flatMap(slice => slice.items).map(row => [row.candidateId, row]));
        const providerById = new Map(readJson(shadowRoot, "build/config/provider_registry.json").providers.map(row => [row.id, row]));
        const assignments = [];
        for (const allocation of resolved.allocations) {
          const ranked = shortlist.shortlist.items[allocation.id] || [];
          const chosen = ranked.find(row => !["unknown", "unverified", "unreachable", "rights-blocked", "stale", "expired", "withdrawn"].includes(String(candidateIndex.get(row.candidateId)?.rights?.status || "").toLowerCase()));
          if (!chosen) continue;
          const indexed = candidateIndex.get(chosen.candidateId);
          const sourceCandidate = poolCandidateBatch.candidates.find(row => row.id === chosen.candidateId);
          const providerId = indexed?.providerId || sourceCandidate?.provider;
          const tier = providerById.get(providerId)?.tier || null;
          const sourceMixClass = tier === "youtube-transformative" ? "creditedRealSubjectFootage"
            : tier === "historical-api" ? "archivalActualSubjectAndEra"
              : tier === "stock-api" ? "genericStockContext"
                : null;
          const assignment = {
            ...chosen,
            allocationId: allocation.id,
            sha256: chosen.contentSha256,
            outcome: "selected",
            actualMedia: {kind: chosen.mediaType},
            tier,
            sourceProvider: providerId,
            sourceRecordIdentity: indexed?.sourceRecordIdentity || null,
            sourceTitle: sourceCandidate?.title || indexed?.sourceRecordIdentity?.providerItemId || providerId,
            sourceUrl: sourceCandidate?.recordUrl || indexed?.sourceRecordIdentity?.recordUrl || null,
            sourceMixClass,
            assignmentIdentity: hashCanonical({flowIdentitySha256: shortlist.flowIdentitySha256, allocationId: allocation.id, candidateId: chosen.candidateId, sha256: chosen.contentSha256}),
          };
          if (chosen.mediaType === "video" && providerId !== "youtube") {
            const allocationPlan = mediaPlan.items.find(item => item.allocationId === allocation.id) || {};
            const usedStartSec = Number(allocationPlan.timelineStartSec) || 0;
            const usedEndSec = Number(allocationPlan.timelineEndSec) || usedStartSec + 1;
            const usedDurationSec = Math.max(0.1, usedEndSec - usedStartSec);
            const owner = sourceCandidate?.creator || `${providerId} fixture archive`;
            const decision = createClipUseDecision({
              id: `clip-${String(allocation.id).replace(/[^a-z0-9._-]/gi, "_")}`,
              mediaType: "video",
              sourceUrl: assignment.sourceUrl,
              sourceTitle: assignment.sourceTitle,
              sourceOwner: owner,
              sourceProvider: providerId,
              sourceStartSec: 10,
              sourceEndSec: 10 + usedDurationSec,
              sourceLengthSec: 180,
              usedStartSec,
              usedEndSec,
              rightsBasis: ["nara", "loc", "commons-agency", "wikimedia", "internet-archive"].includes(providerId) ? "public-domain" : "licensed",
              rightsEvidence: "Synthetic shadow metadata rights record; provider call and media bytes are disabled.",
              creditText: `CREDIT: ${owner}`,
              sourceAudioRetained: true,
            });
            assignment.clipUseDecision = decision;
            assignment.creditText = decision.credit.text;
            assignment.creditOverlay = {text: decision.credit.text, position: "bottom-left", visible: true, requiredForEntireClip: true};
            assignment.muted = true;
            assignment.sourceAudioRetained = false;
          }
          assignments.push(assignment);
        }
        const shortlistBody = {...shortlist.shortlist, assignments};
        const {computePoolShortlistSha256} = await import("../../build/tools/lib/pool_index.mjs");
        shortlistBody.shortlistHash = computePoolShortlistSha256(shortlistBody);
        shortlist = {...shortlist, shortlist: shortlistBody, assignments, shortlistHash: shortlistBody.shortlistHash};
        report.stageResults.at(-1).assignments = assignments.length;
        report.poolFirstAssignmentCoverage = {required: resolved.allocations.length, assigned: assignments.length, gaps: resolved.allocations.length - assignments.length};
      } else if (requestedStageIndex <= 12) {
        report.stageResults.at(-1).assignments = shortlist.assignments.length;
        const planItemByAllocation = new Map();
        for (const item of mediaPlan.items) if (!planItemByAllocation.has(item.allocationId)) planItemByAllocation.set(item.allocationId, item);
        const shortlistItems = {};
        for (const assignment of shortlist.assignments) {
          const item = planItemByAllocation.get(assignment.allocationId);
          if (!item || typeof assignment.candidateId !== "string") throw new Error(`S13 shadow assignment cannot bind allocation ${assignment.allocationId} to a media-plan item`);
          shortlistItems[item.name] = [assignment.candidateId];
        }
        writeJson(shadowRoot, "assets/history/_review/shortlist.json", {schemaVersion: 1, episode, batchHash: shortlist.shortlistHash, items: shortlistItems});
      }
      const reviewArtifactRows = shortlist.flowId === FLOW_IDS.POOL_FIRST
        ? Object.values(shortlist.shortlist.items).flat().map(row => ({
          assignmentIdentity: `pool-item:${row.poolItemId}`,
          poolItemId: row.poolItemId,
          candidateId: row.candidateId,
          contentSha256: row.contentSha256,
          rightsSnapshotSha256: row.rightsSnapshotSha256,
          placementHash: shortlist.placementHash,
          artifactSha256: sha256(`shadow-pool-review:${row.poolItemId}`),
          readable: true,
          kind: row.mediaType === "video" ? "contact-strip" : "preview",
        }))
        : shortlist.assignments.map((assignment) => ({ assignmentIdentity: assignment.assignmentIdentity, artifactSha256: sha256(`shadow-strip:${assignment.assignmentIdentity}`), readable: true, kind: "fixture-strip" }));
      if (requestedStageIndex <= 13) {
        reviewArtifacts = runStage("S14", () => runReviewArtifacts({ ...base, shortlist, artifacts: reviewArtifactRows }), { artifacts: shortlist.assignments.length });
        writeJson(shadowRoot, "assets/history/_review/shadow_review_artifacts.json", reviewArtifacts.manifest);
      } else {
        const manifest = readJson(shadowRoot, "assets/history/_review/shadow_review_artifacts.json");
        reviewArtifacts = { stageId: "S14", status: "succeeded", manifest, artifacts: manifest.artifacts, artifactManifestHash: sha256File(path.join(shadowRoot, "assets/history/_review/shadow_review_artifacts.json")) };
      }

      if (requestedStageIndex <= 14) {
        const mediaReviewMock = mockMediaReview(base, shortlist.assignments);
        report.mockedResponses.mediaReview = { provider: mediaReviewMock.provider, model: mediaReviewMock.model, requestId: mediaReviewMock.requestId, decisionCount: mediaReviewMock.decisions.length };
        mediaReview = runStage("S15", () => runMediaReview({ ...base, plan, shortlist, artifacts: reviewArtifacts, producerId: "offline-history-producer", reviewerId: mediaReviewMock.provider, decisions: mediaReviewMock.decisions }));
        writeJson(shadowRoot, "assets/history/_review/selections.json", mediaReview.attestation);
      } else {
        const attestation = readJson(shadowRoot, "assets/history/_review/selections.json");
        mediaReview = { stageId: "S15", status: "succeeded", selections: attestation.selections, attestation, selectionHash: sha256File(path.join(shadowRoot, "assets/history/_review/selections.json")) };
      }

      if (requestedStageIndex <= 15) {
        selections = runStage("S16", () => runApplySelections({ ...base, plan, review: mediaReview, candidates }));
        writeJson(shadowRoot, "assets/history/history_manifest.json", selections.manifest);
      } else {
        const manifest = readJson(shadowRoot, "assets/history/history_manifest.json");
        selections = { stageId: "S16", status: "succeeded", manifest, manifestHash: sha256File(path.join(shadowRoot, "assets/history/history_manifest.json")) };
      }
      if (requiresPoolFirstRevision) {
        report.credits = writeShadowCreditProof({shadowRoot, episode, selections: selections.manifest.selections});
        if (report.credits.thirdPartyVideoCount === 0) report.defects.push({stages: ["S16", "S21", "S23", "S30"], classification: "credit-proof-empty", summary: "Pool-first selection produced no selected third-party video excerpt, so the shadow could not demonstrate the lower-left credit overlay on rendered footage."});
      }

      if (requestedStageIndex <= 16) {
        generated = runStage("S17", () => runGeneratedResiduals({ ...base, manifest: selections, residuals: [] }));
        writeJson(shadowRoot, "assets/generated/generated_image_manifest.json", generated.manifest);
      } else {
        const manifest = readJson(shadowRoot, "assets/generated/generated_image_manifest.json");
        generated = { stageId: "S17", status: "succeeded", manifest, generated: manifest.generated || [], generatedManifestHash: sha256File(path.join(shadowRoot, "assets/generated/generated_image_manifest.json")) };
      }

      if (requestedStageIndex <= 17) {
        census = runStage("S18", () => runMediaCensus({ ...base, plan, manifest: selections, generated, transcriptDurationMs: durationMs, projectRoot: shadowRoot }), { intervals: resolved.allocations.length });
        writeJson(shadowRoot, "build/storyboard/media_census.json", census.census);
      } else {
        const censusFile = path.join(shadowRoot, "build/storyboard/media_census.json"), value = readJson(shadowRoot, "build/storyboard/media_census.json");
        census = { stageId: "S18", status: "succeeded", census: value.census || value, censusHash: sha256File(censusFile), completeCoverage: true };
      }

      if (requestedStageIndex <= 18) {
        music = runStage("S19", () => runMusic({ ...base, census, durationMs, cues: [] }));
        writeJson(shadowRoot, "build/music_plan.json", music.manifest);
      } else {
        const musicFile = path.join(shadowRoot, "build/music_plan.json"), manifest = readJson(shadowRoot, "build/music_plan.json");
        music = { stageId: "S19", status: "succeeded", manifest, plan: manifest, musicManifestHash: sha256File(musicFile) };
      }

      if (requestedStageIndex <= 19) {
        sfx = runStage("S20", () => runSfx({ ...base, census, music, durationMs, cues: [] }));
        writeJson(shadowRoot, "build/sfx_generation_plan.json", sfx.manifest);
      } else {
        const sfxFile = path.join(shadowRoot, "build/sfx_generation_plan.json"), manifest = readJson(shadowRoot, "build/sfx_generation_plan.json");
        sfx = { stageId: "S20", status: "succeeded", manifest, plan: manifest, sfxManifestHash: sha256File(sfxFile) };
      }
    } else {
      const censusFile = path.join(shadowRoot, "build/storyboard/media_census.json"), censusValue = readJson(shadowRoot, "build/storyboard/media_census.json");
      const musicFile = path.join(shadowRoot, "build/music_plan.json"), musicManifest = readJson(shadowRoot, "build/music_plan.json");
      const sfxFile = path.join(shadowRoot, "build/sfx_generation_plan.json"), sfxManifest = readJson(shadowRoot, "build/sfx_generation_plan.json");
      census = { stageId: "S18", status: "succeeded", census: censusValue.census || censusValue, censusHash: sha256File(censusFile), completeCoverage: true };
      music = { stageId: "S19", status: "succeeded", manifest: musicManifest, plan: musicManifest, musicManifestHash: sha256File(musicFile) };
      sfx = { stageId: "S20", status: "succeeded", manifest: sfxManifest, plan: sfxManifest, sfxManifestHash: sha256File(sfxFile) };
      report.hydratedPrerequisites = {...report.hydratedPrerequisites, S18: census.censusHash, S19: music.musicManifestHash, S20: sfx.sfxManifestHash};
    }

    let storyboard = null, bridge = null, composition = null, audit = null, assembly = null;
    let semanticRoute = null, qa = null, finalRoute = null, delivery = null, completion = null;
    const mockFinalHash = sourceRunSummary?.outputMedia?.mp4Hash ?? sourceRunSummary?.outputMedia?.sha256 ?? sha256(`${runId}:schema-valid-mock-final-media`);
    if (requestedStageIndex <= 20) {
      const storyboardScenes = sceneDrafts(beatPackage, mediaPlan, resolved.allocations);
      if (storyboardScenes.length === 0) throw new Error("S21 could not bind real planned allocations to script beats.");
      const storyboardAuthorMock = mockStoryboardAuthor(base, storyboardScenes);
      const storyboardReviewMock = mockStoryboardReview(base);
      report.mockedResponses.storyboard = { author: { provider: storyboardAuthorMock.provider, model: storyboardAuthorMock.model, requestId: storyboardAuthorMock.requestId, sceneCount: storyboardAuthorMock.scenes.length }, reviewer: { provider: storyboardReviewMock.provider, model: storyboardReviewMock.model, requestId: storyboardReviewMock.requestId, findings: storyboardReviewMock.findings.length } };
      storyboard = runStage("S21", () => runStoryboard({ ...base, census, music, sfx, durationMs, producerId: storyboardAuthorMock.provider, revisions: [{ revisionId: storyboardAuthorMock.revisionId, scenes: storyboardAuthorMock.scenes, review: { reviewerId: storyboardReviewMock.reviewerId, clean: storyboardReviewMock.clean, findings: storyboardReviewMock.findings } }] }), { scenes: storyboardAuthorMock.scenes.length });
      writeJson(shadowRoot, "build/storyboard/final.json", storyboard.storyboard);
      writeJson(shadowRoot, "build/storyboard_cycle_lock.json", storyboard.lock);
    } else {
      const value = readJson(shadowRoot, "build/storyboard/final.json");
      const lock = optionalJson("build/storyboard_cycle_lock.json") ?? optionalJson("build/storyboard_lock.json");
      if (!lock) throw new Error("S21 starting evidence is missing its storyboard lock.");
      storyboard = { stageId: "S21", status: "succeeded", locked: true, storyboard: value.storyboard ?? value, lock, storyboardHash: value.storyboardHash ?? lock.storyboardHash ?? digest(value.storyboard ?? value) };
    }

    const transcript = transcriptSource ? { ...base, schemaVersion: 1, stageId: "S05", status: "succeeded", transcriptHash: sha256File(path.join(shadowRoot, transcriptSourcePath)), transcript: transcriptSource } : null;
    if (requestedStageIndex <= 21) {
      if (!transcript) throw new Error("S22 requires copied S05 transcript evidence.");
      bridge = runStage("S22", () => runBridge({ ...base, storyboard, census, music, sfx, transcript, fps: 30 }));
      writeJson(shadowRoot, "build/storyboard_compiled.json", bridge.compiled);
      writeJson(shadowRoot, "build/media_geometry.json", bridge.geometry);
      writeJson(shadowRoot, "build/render_input.json", bridge.renderInput);
      fs.mkdirSync(path.join(shadowRoot, "build"), { recursive: true });
      fs.writeFileSync(path.join(shadowRoot, "build/data.mjs"), bridge.dataModule);
      writeJson(shadowRoot, "build/snap_report.json", bridge.snapReport);
    } else {
      const renderInput = readJson(shadowRoot, "build/render_input.json"), compiled = readJson(shadowRoot, "build/storyboard_compiled.json");
      const geometry = readJson(shadowRoot, "build/media_geometry.json"), snapReport = readJson(shadowRoot, "build/snap_report.json");
      bridge = { stageId: "S22", status: "succeeded", compiled, geometry, renderInput, renderInputHash: snapReport.renderInputHash, geometryHash: snapReport.geometryHash, snapReport, dataModule: fs.readFileSync(path.join(shadowRoot, "build/data.mjs"), "utf8") };
    }

    if (requestedStageIndex <= 22) {
      composition = runStage("S23", () => runCompositionGeneration({ ...base, bridge, episodeMode: { name: "offline-shadow", channel: profile.channel_id ?? channel } }), { chapters: bridge.renderInput.scenes.length });
      writeJson(shadowRoot, "build/render_plan.json", composition.renderPlan);
    } else {
      const renderPlan = readJson(shadowRoot, "build/render_plan.json");
      composition = { stageId: "S23", status: "succeeded", chapters: renderPlan.chapters, renderPlan, renderPlanHash: digest(renderPlan), chapterSetHash: renderPlan.chapterSetHash };
    }
    if (requestedStageIndex <= 23) {
      audit = runStage("S24", () => runSliceAndAudit({ ...base, composition }));
      writeJson(shadowRoot, "build/audit_pass.json", { slices: audit.slices, audits: audit.audits, auditPassHash: audit.auditPassHash });
    } else {
      const savedAudit = readJson(shadowRoot, "build/audit_pass.json");
      audit = { stageId: "S24", status: "succeeded", ...savedAudit, renderPlanHash: composition.renderPlanHash, chapterSetHash: composition.chapterSetHash };
    }

    if (requestedStageIndex <= 24) {
      assembly = runStage("S25", () => runGuardedAssembly({ ...base, audit, capability: { id: `${runId}-assembly`, kind: "assembly", oneUse: true, consumed: false, scope: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: episode } }, assembly: { assemblyId: `${runId}-mock-mp4`, status: "succeeded", outputMedia: { path: `videos/${episode}/${episode}_FINAL.mp4`, mp4Hash: mockFinalHash } } }));
      writeJson(shadowRoot, "build/run_summary_identity.json", assembly.runSummary);
      fs.writeFileSync(path.join(shadowRoot, "build/RUN_SUMMARY.md"), `# Shadow assembly\n\nMocked S25 output ${mockFinalHash}\n`);
    } else {
      const runSummary = readJson(shadowRoot, "build/run_summary_identity.json");
      assembly = { stageId: "S25", status: "succeeded", resultStatus: runSummary.resultStatus, runSummary, runSummaryHash: digest(runSummary), outputMedia: runSummary.outputMedia };
    }

    if (requestedStageIndex <= 25) {
      semanticRoute = runStage("S26", () => runSummaryRouting({ ...base, assembly }));
      if (semanticRoute.route !== ROUTE_TYPES.SEMANTIC_REVIEW) throw new Error("S26 did not route the mocked assembly to semantic review.");
      writeJson(shadowRoot, "build/run_summary_route.json", semanticRoute.routing);
    } else if (requestedStageIndex === 26) {
      const routing = readJson(shadowRoot, "build/run_summary_route.json");
      semanticRoute = { ...base, stageId: "S26", status: "succeeded", route: routing.route, routing, routeHash: digest(routing) };
      if (semanticRoute.route !== ROUTE_TYPES.SEMANTIC_REVIEW) throw new Error("S27 requires current semantic-review routing evidence.");
    }

    if (requestedStageIndex <= 26) {
      const renderedChapters = composition.chapters.map((chapter) => ({ chapterId: chapter.chapterId, renderHash: mockFinalHash, frames: [{ frameIndex: Math.floor(chapter.frameCount / 2), sha256: sha256(`${chapter.chapterId}:frame`) }] }));
      const frameReviewMock = mockFrameReview(base, renderedChapters);
      report.mockedResponses.frameReview = { provider: frameReviewMock.provider, model: frameReviewMock.model, requestId: frameReviewMock.requestId, chapterCount: frameReviewMock.reviews.length };
      qa = runStage("S27", () => runSemanticQa({ ...base, route: semanticRoute, storyboard, assembly, renderedChapters, producerId: "offline-shadow-assembly", reviewerId: "gemini-frame-review-fixture", reviews: frameReviewMock.reviews }), { reviewedChapters: frameReviewMock.reviews.length });
      writeJson(shadowRoot, `build/semantic_qa/${episode}/review_sheet.json`, qa.reviewSheet);
      writeJson(shadowRoot, "build/semantic_qa_pass.json", qa.reviewSheet);
    } else {
      const reviewSheet = optionalJson(`build/semantic_qa/${episode}/review_sheet.json`) ?? readJson(shadowRoot, "build/semantic_qa_pass.json");
      qa = { stageId: "S27", status: "succeeded", completeCoverage: true, zeroFails: true, reviewSheet, semanticQaHash: digest(reviewSheet) };
    }

    if (requestedStageIndex <= 26) {
      finalRoute = runStage("S26", () => runSummaryRouting({ ...base, assembly, semanticQa: qa }));
      if (finalRoute.route !== ROUTE_TYPES.FRESH_FINAL_VERIFICATION) throw new Error("S26 did not route passing QA to fresh final verification.");
      writeJson(shadowRoot, "build/run_summary_route.json", finalRoute.routing);
    } else {
      const routing = readJson(shadowRoot, "build/run_summary_route.json");
      finalRoute = { ...base, stageId: "S26", status: "succeeded", route: routing.route, routing, routeHash: digest(routing) };
      if (finalRoute.route !== ROUTE_TYPES.FRESH_FINAL_VERIFICATION) throw new Error("S28 requires current fresh-final-verification routing evidence.");
    }

    if (requestedStageIndex <= 27) {
      const audioHash = sha256(`${runId}:schema-valid-mock-audio-mix`);
      const title = `${profile.channel_name ?? channel} shadow run`;
      const runMap = { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: episode, exactHead, verified: true };
      delivery = runStage("S28", () => runDeliveryVerification({ ...base, route: finalRoute, assembly, qa, finalMedia: { path: `videos/${episode}/${episode}_FINAL.mp4`, sha256: mockFinalHash, bytes: 1, durationMs, decode: true, audioMix: true, metadata: true }, audioEvidence: { mixHash: audioHash, verified: true, source: "schema-valid shadow mock" }, metadataEvidence: { title, finalMediaSha256: mockFinalHash, verified: true }, runMap }));
      writeJson(shadowRoot, "build/delivery_verification.json", delivery);
      writeJson(shadowRoot, "build/final_media_pass.json", { sha256: mockFinalHash, verified: true });
    } else {
      delivery = readJson(shadowRoot, "build/delivery_verification.json");
    }
    if (requestedStageIndex <= 28) {
      completion = runStage("S29", () => runDeliveryFinalization({ ...base, verification: delivery }));
      writeJson(shadowRoot, "build/delivery_complete.json", completion);
    } else {
      completion = readJson(shadowRoot, "build/delivery_complete.json");
    }

    const retainedPaths = ["build/run_summary_identity.json", `build/semantic_qa/${episode}/review_sheet.json`, "build/delivery_verification.json", "build/delivery_complete.json", "build/render_input.json", "assets/history/history_manifest.json", ...(report.credits ? ["build/shadow_render_markup.html", `videos/${episode}/delivery/metadata_description.md`, `videos/${episode}/delivery/credits.md`, `videos/${episode}/delivery/credits.docx`] : [])];
    const retainedEvidence = retainedPaths.map((relative) => ({ path: relative, sha256: sha256File(path.join(shadowRoot, ...relative.split("/"))) }));
    const close = runStage("S30", () => runProjectClose({ ...base, completion, retainedEvidence }));
    writeJson(shadowRoot, "build/project_close.json", close.close);
    const mediaRetention = purgeEpisodeMedia({ root: shadowRoot, episode });
    report.mediaRetention = { filesRemoved: mediaRetention.filesRemoved, bytesFreed: mediaRetention.bytesFreed };
    if (requestedStageIndex <= 19) report.defects.push({ stages: ["S13", "S18"], summary: "The live media plan stores duplicate rows for shared allocationIds. The shadow path exercises canonical allocation conversion and deduplication while blocking conflicting intervals." });
    if (ownedInventoryInput?.library?.length === 0) report.defects.push({ stages: ["S10"], summary: "The copied owned-library inventory is empty and valid; the shadow stage accepts an empty array while still requiring the library field to be an array." });
    report.status = close.status === "succeeded" && close.closed ? "succeeded" : "failed";
    report.closed = close.closed;
    report.destructiveReset = close.destructiveReset;
    report.summary = { lastStage: "S30", stagesRun: report.stageResults.map((item) => item.id), allocationCount: resolved.allocations.length, candidateCount: candidates?.batch?.candidates?.length ?? null, assignments: shortlist?.assignments?.length ?? null, scenes: storyboard?.storyboard?.scenes?.length ?? composition?.chapters?.length ?? null, chapters: composition?.chapters?.length ?? null, durationMs };
  } catch (error) {
    report.status = "failed";
    report.failure = { stage: activeStage, message: error.message, stack: error.stack };
  }
  persistReport();
  return report;
}

const direct = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (direct) {
  const [, , channel, fromStage] = process.argv;
  if (!channel || !fromStage) {
    console.error("usage: node plan/tools/shadow_run.mjs <channel> <fromStage>");
    process.exitCode = 2;
  } else {
    const report = await shadowRun({ channel, fromStage });
    console.log(JSON.stringify(report, null, 2));
    if (report.status !== "succeeded") process.exitCode = 1;
  }
}
