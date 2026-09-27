#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { purgeEpisodeMedia } from "../../build/tools/lib/episode_media_retention.mjs";
import { createEvidenceContext } from "../../engine/adapters/evidence_context.mjs";
import { mapInput as mapS10 } from "../../engine/adapters/mappers/S10.mjs";
import { mapInput as mapS11 } from "../../engine/adapters/mappers/S11.mjs";
import { mapInput as mapS12 } from "../../engine/adapters/mappers/S12.mjs";
import { runMediaProviderPreflight } from "../../engine/stages/S08/media-provider-preflight/index.mjs";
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
import { mockFrameReview, mockMediaReview, mockSourceBatch, mockStoryboardAuthor, mockStoryboardReview } from "../../engine/tests/fixtures/pipeline_mock_responses.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const MAX_COPY_FILE_BYTES = 25 * 1024 * 1024;
const OMIT_DIRS = new Set([".git", "node_modules", ".tmp"]);
const OMIT_FILES = new Set([".env", ".env.local", "credentials.md"]);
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
      const lowerName = entry.name.toLowerCase();
      if (OMIT_FILES.has(lowerName) || (lowerName.startsWith(".env.") && lowerName !== ".env.example")) { skip("secret-or-local-config", size); continue; }
      if (size > MAX_COPY_FILE_BYTES) { skip("large-file", size); continue; }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
      stats.filesCopied += 1;
      stats.bytesCopied += size;
    }
  };
  walk(sourceRoot, destinationRoot);
  return stats;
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
  throw new Error("Could not resolve exact engine HEAD");
}

function channelSourceRoot(channel) {
  if (!/^[a-z0-9][a-z0-9-]*$/i.test(channel)) throw new Error("channel must be a simple channel slug");
  const checkoutParent = path.basename(path.dirname(ROOT)).toLowerCase() === ".worktrees"
    ? path.resolve(ROOT, "../../..")
    : path.resolve(ROOT, "..");
  return path.join(checkoutParent, "channels", channel);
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

export async function shadowRun({ channel, fromStage, sourceRoot = channelSourceRoot(channel), outputRoot = path.join(ROOT, ".tmp", "shadow-runs") }) {
  const startedAt = new Date().toISOString();
  const runId = `${channel}-${Date.now()}`;
  const runRoot = path.join(outputRoot, runId);
  const shadowRoot = path.join(runRoot, "channel");
  fs.mkdirSync(runRoot, { recursive: true });
  const report = { schemaVersion: 1, runId, channel, fromStage, status: "running", startedAt, sourceRoot, shadowRoot, stageResults: [], mockedResponses: {}, defects: [], limitations: ["S25 assembly, S27 frame observations and S28 media measurements are schema-valid mocks; this run does not render or create a delivery MP4."] };
  let activeStage = null;
  const runStage = (id, callback, extra) => {
    activeStage = id;
    const output = requireSucceeded(id, callback());
    report.stageResults.push(stageSummary(id, output, extra));
    return output;
  };
  const persistReport = () => {
    report.finishedAt = new Date().toISOString();
    report.activeStage = activeStage;
    report.reportPath = path.join(runRoot, "report.json");
    fs.writeFileSync(report.reportPath, `${JSON.stringify(report, null, 2)}\n`);
  };

  try {
    if (fromStage !== "S12") throw new Error("This shadow adapter currently supports fromStage S12, the authorized Video 1 checkpoint.");
    if (!fs.statSync(sourceRoot).isDirectory()) throw new Error(`Channel source does not exist: ${sourceRoot}`);
    report.copy = copyProjectTree(sourceRoot, shadowRoot);
    const cursor = readJson(shadowRoot, "build/episode_cursor.json");
    const episode = cursor.episode;
    if (cursor.stage?.id !== fromStage) throw new Error(`Copied channel cursor is ${cursor.stage?.id ?? "unknown"}; requested ${fromStage}.`);
    if (cursor.recovery?.lastValidCompleted?.id !== "S11") throw new Error("Copied channel does not bind S11 as the last valid completed stage.");
    report.episode = episode;
    report.sourceCursor = { generatedAt: cursor.generatedAt, stage: cursor.stage, lastValidCompleted: cursor.recovery.lastValidCompleted };

    const mediaPlan = readJson(shadowRoot, "build/media_plan.json");
    const profile = readJson(shadowRoot, "build/intelligence/channel_profile.json");
    const beatPackage = readJson(shadowRoot, `scripts/${episode}/beats.json`);
    const transcriptSourcePath = `videos/${episode}/build/transcript/audio.json`;
    const transcriptSource = readJson(shadowRoot, transcriptSourcePath);
    const reviewSourcePath = "assets/history/_review/library_review.json";
    const reviewAttestationPath = "assets/history/_review/library_review_attestation.json";
    const libraryReviewSource = readJson(shadowRoot, reviewSourcePath);
    const libraryReviewAttestation = readJson(shadowRoot, reviewAttestationPath);
    if (!Array.isArray(mediaPlan.items) || mediaPlan.items.length === 0) throw new Error("S09 channel media plan has no serialized items.");
    const durationMs = Math.round(Number(mediaPlan.durationSec) * 1000);
    if (!Number.isSafeInteger(durationMs) || durationMs <= 0) throw new Error("S09 media plan durationSec is invalid.");
    if (!Array.isArray(beatPackage.beats) || beatPackage.beats.length === 0) throw new Error("Episode beat package is missing real beats.");
    if (!Array.isArray(transcriptSource.segments) || transcriptSource.segments.length === 0) throw new Error("Completed S05 transcript has no real segments.");
    if (profile.audience?.language !== "en-GB") throw new Error(`Expected the real en-GB channel profile; got ${profile.audience?.language ?? "unset"}.`);

    const exactHead = currentHead();
    const base = { expectedHead: exactHead, actualHead: exactHead, runIdentity: `shadow-${runId}`, projectIdentity: profile.channel_id ?? channel, episodeIdentity: episode, channel: profile.channel_name, profile: profile.format_id };
    const planHash = sha256File(path.join(shadowRoot, "build/media_plan.json"));
    const plan = { ...base, schemaVersion: mediaPlan.schemaVersion, stageId: "S09", status: "succeeded", planHash, durationMs, plan: { ...mediaPlan, durationMs } };
    const resolved = allocationsFromMediaPlan(plan);
    if (resolved.errors.length > 0) throw new Error(`S09 source plan could not be normalized: ${resolved.errors.join("; ")}`);
    report.prerequisites = {
      planHash,
      planItems: mediaPlan.items.length,
      uniqueAllocations: resolved.allocations.length,
      realBeats: beatPackage.beats.length,
      realTranscriptSegments: transcriptSource.segments.length,
      language: profile.audience.language,
      libraryReviewRows: Object.keys(libraryReviewSource.items ?? {}).length,
      libraryReviewAttestationHash: sha256File(path.join(shadowRoot, reviewAttestationPath)),
    };

    const providers = {
      history: { status: "ready", detail: "offline shadow sourcing fixture", response: { schemaVersion: 1, resultCount: mediaPlan.items.length } },
      gemini: { status: "ready", detail: "offline shadow review fixture", response: { schemaVersion: 1, decision: "fixture-only" } },
      assemblyai: { status: "ready", detail: "offline shadow transcript fixture", response: { schemaVersion: 1, language: profile.audience.language } },
    };
    const preflight = requireSucceeded("S08", runMediaProviderPreflight({ ...base, brief: { topic: profile.channel_name }, policy: { allowZeroEgress: true, offlineFixture: true }, providers, ttlMs: 60000 }));
    report.mockedPrerequisites = { providerPreflight: { stageId: preflight.stageId, status: preflight.status, providers: Object.keys(providers), noEgress: true } };
    const evidenceContext = (prior) => createEvidenceContext({ root: shadowRoot, episode, head: exactHead, identity: base, prior });
    const ownedInventoryInput = mapS10(evidenceContext({ S09: plan }));
    const ownedInventory = requireSucceeded("S10", runOwnedLibrary({ ...base, ...ownedInventoryInput }));
    const libraryReviewInput = mapS11(evidenceContext({ S10: ownedInventory }));
    const libraryReview = requireSucceeded("S11", runOwnedLibraryReview({ ...base, ...libraryReviewInput }));
    report.hydratedPrerequisites = { S10: { status: ownedInventory.status, inventoryItems: ownedInventory.inventory.items.length }, S11: { status: libraryReview.status, reviewRows: libraryReviewInput.reviews.length, realReviewMapRows: report.prerequisites.libraryReviewRows } };

    activeStage = "S12";
    const sourceMock = mockSourceBatch({ kind: `${channel}-shadow` }, mediaPlan.items, base);
    const candidateRows = {};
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
          reviewEvidence: { mediaSha256: mock.sha256, artifactSha256: sha256(`candidate-review:${mock.candidateId}`) },
          localPreview: `assets/history/_review/strips/${mock.candidateId}.jpg`,
        }],
      };
    }
    const candidateLedger = { schemaVersion: 2, episode, producerRunId: `${runId}-source-mock`, batchHash: sha256(JSON.stringify(candidateRows)), items: candidateRows };
    writeJson(shadowRoot, "assets/history/_review/candidates.json", candidateLedger);
    const mappedCandidates = mapS12(evidenceContext({ S08: preflight, S09: plan, S11: libraryReview }));
    const candidates = runStage("S12", () => runCandidates({ ...base, ...mappedCandidates }), { mockedCandidates: sourceMock.results.length });
    report.mockedResponses.sourcing = { provider: sourceMock.provider, model: sourceMock.model, requestId: sourceMock.requestId, resultCount: sourceMock.results.length };
    writeJson(shadowRoot, "assets/history/_review/candidate_progress.json", candidates.progress);

    const shortlist = runStage("S13", () => runMediaShortlist({ ...base, plan, candidates }));
    report.stageResults.at(-1).assignments = shortlist.assignments.length;
    writeJson(shadowRoot, "assets/history/_review/shortlist.json", shortlist.shortlist);
    const reviewArtifacts = runStage("S14", () => runReviewArtifacts({ ...base, shortlist, artifacts: shortlist.assignments.map((assignment) => ({ assignmentIdentity: assignment.assignmentIdentity, artifactSha256: sha256(`shadow-strip:${assignment.assignmentIdentity}`), readable: true, kind: "fixture-strip" })) }), { artifacts: shortlist.assignments.length });
    writeJson(shadowRoot, "assets/history/_review/shadow_review_artifacts.json", reviewArtifacts.manifest);

    const mediaReviewMock = mockMediaReview(base, shortlist.assignments);
    report.mockedResponses.mediaReview = { provider: mediaReviewMock.provider, model: mediaReviewMock.model, requestId: mediaReviewMock.requestId, decisionCount: mediaReviewMock.decisions.length };
    const mediaReview = runStage("S15", () => runMediaReview({ ...base, plan, shortlist, artifacts: reviewArtifacts, producerId: "offline-history-producer", reviewerId: mediaReviewMock.provider, decisions: mediaReviewMock.decisions }));
    writeJson(shadowRoot, "assets/history/_review/selections.json", mediaReview.attestation);
    const selections = runStage("S16", () => runApplySelections({ ...base, plan, review: mediaReview, candidates }));
    writeJson(shadowRoot, "assets/history/history_manifest.json", selections.manifest);
    const generated = runStage("S17", () => runGeneratedResiduals({ ...base, manifest: selections, residuals: [] }));
    const census = runStage("S18", () => runMediaCensus({ ...base, plan, manifest: selections, generated, transcriptDurationMs: durationMs }), { intervals: resolved.allocations.length });
    writeJson(shadowRoot, "build/storyboard/media_census.json", census.census);

    const music = runStage("S19", () => runMusic({ ...base, census, durationMs, cues: [] }));
    writeJson(shadowRoot, "build/music_plan.json", music.manifest);
    const sfx = runStage("S20", () => runSfx({ ...base, census, music, durationMs, cues: [] }));
    writeJson(shadowRoot, "build/sfx_generation_plan.json", sfx.manifest);

    const storyboardScenes = sceneDrafts(beatPackage, mediaPlan, resolved.allocations);
    if (storyboardScenes.length === 0) throw new Error("S21 could not bind real planned allocations to script beats.");
    const storyboardAuthorMock = mockStoryboardAuthor(base, storyboardScenes);
    const storyboardReviewMock = mockStoryboardReview(base);
    report.mockedResponses.storyboard = { author: { provider: storyboardAuthorMock.provider, model: storyboardAuthorMock.model, requestId: storyboardAuthorMock.requestId, sceneCount: storyboardAuthorMock.scenes.length }, reviewer: { provider: storyboardReviewMock.provider, model: storyboardReviewMock.model, requestId: storyboardReviewMock.requestId, findings: storyboardReviewMock.findings.length } };
    const storyboard = runStage("S21", () => runStoryboard({ ...base, census, music, sfx, durationMs, producerId: storyboardAuthorMock.provider, revisions: [{ revisionId: storyboardAuthorMock.revisionId, scenes: storyboardAuthorMock.scenes, review: { reviewerId: storyboardReviewMock.reviewerId, clean: storyboardReviewMock.clean, findings: storyboardReviewMock.findings } }] }), { scenes: storyboardAuthorMock.scenes.length });
    writeJson(shadowRoot, "build/storyboard/final.json", storyboard.storyboard);
    writeJson(shadowRoot, "build/storyboard_cycle_lock.json", storyboard.lock);

    const transcript = { ...base, schemaVersion: 1, stageId: "S05", status: "succeeded", transcriptHash: sha256File(path.join(shadowRoot, transcriptSourcePath)), transcript: transcriptSource };
    const bridge = runStage("S22", () => runBridge({ ...base, storyboard, census, music, sfx, transcript, fps: 30 }));
    writeJson(shadowRoot, "build/storyboard_compiled.json", bridge.compiled);
    writeJson(shadowRoot, "build/media_geometry.json", bridge.geometry);
    writeJson(shadowRoot, "build/render_input.json", bridge.renderInput);
    fs.mkdirSync(path.join(shadowRoot, "build"), { recursive: true });
    fs.writeFileSync(path.join(shadowRoot, "build/data.mjs"), bridge.dataModule);
    writeJson(shadowRoot, "build/snap_report.json", bridge.snapReport);

    const composition = runStage("S23", () => runCompositionGeneration({ ...base, bridge, episodeMode: { name: "offline-shadow", channel: profile.channel_id } }), { chapters: bridge.renderInput.scenes.length });
    writeJson(shadowRoot, "build/render_plan.json", composition.renderPlan);
    const audit = runStage("S24", () => runSliceAndAudit({ ...base, composition }));
    writeJson(shadowRoot, "build/audit_pass.json", { slices: audit.slices, audits: audit.audits, auditPassHash: audit.auditPassHash });

    const mockFinalHash = sha256(`${runId}:schema-valid-mock-final-media`);
    const assembly = runStage("S25", () => runGuardedAssembly({ ...base, audit, capability: { id: `${runId}-assembly`, kind: "assembly", oneUse: true, consumed: false, scope: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: episode } }, assembly: { assemblyId: `${runId}-mock-mp4`, status: "succeeded", outputMedia: { path: `videos/${episode}/${episode}_FINAL.mp4`, mp4Hash: mockFinalHash } } }));
    writeJson(shadowRoot, "build/run_summary_identity.json", assembly.runSummary);
    fs.writeFileSync(path.join(shadowRoot, "build/RUN_SUMMARY.md"), `# Shadow assembly\n\nMocked S25 output ${mockFinalHash}\n`);

    const semanticRoute = runStage("S26", () => runSummaryRouting({ ...base, assembly }));
    if (semanticRoute.route !== ROUTE_TYPES.SEMANTIC_REVIEW) throw new Error("S26 did not route the mocked assembly to semantic review.");
    writeJson(shadowRoot, "build/run_summary_route.json", semanticRoute.routing);
    const renderedChapters = composition.chapters.map((chapter) => ({ chapterId: chapter.chapterId, renderHash: mockFinalHash, frames: [{ frameIndex: Math.floor(chapter.frameCount / 2), sha256: sha256(`${chapter.chapterId}:frame`) }] }));
    const frameReviewMock = mockFrameReview(base, renderedChapters);
    report.mockedResponses.frameReview = { provider: frameReviewMock.provider, model: frameReviewMock.model, requestId: frameReviewMock.requestId, chapterCount: frameReviewMock.reviews.length };
    const qa = runStage("S27", () => runSemanticQa({ ...base, route: semanticRoute, storyboard, assembly, renderedChapters, producerId: "offline-shadow-assembly", reviewerId: "gemini-frame-review-fixture", reviews: frameReviewMock.reviews }), { reviewedChapters: frameReviewMock.reviews.length });
    writeJson(shadowRoot, `build/semantic_qa/${episode}/review_sheet.json`, qa.reviewSheet);
    writeJson(shadowRoot, "build/semantic_qa_pass.json", qa.reviewSheet);
    const finalRoute = runStage("S26", () => runSummaryRouting({ ...base, assembly, semanticQa: qa }));
    if (finalRoute.route !== ROUTE_TYPES.FRESH_FINAL_VERIFICATION) throw new Error("S26 did not route passing QA to fresh final verification.");
    writeJson(shadowRoot, "build/run_summary_route.json", finalRoute.routing);

    const audioHash = sha256(`${runId}:schema-valid-mock-audio-mix`);
    const title = `${profile.channel_name} shadow run`;
    const runMap = { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: episode, exactHead, verified: true };
    const delivery = runStage("S28", () => runDeliveryVerification({ ...base, route: finalRoute, assembly, qa, finalMedia: { path: `videos/${episode}/${episode}_FINAL.mp4`, sha256: mockFinalHash, bytes: 1, durationMs, decode: true, audioMix: true, metadata: true }, audioEvidence: { mixHash: audioHash, verified: true, source: "schema-valid shadow mock" }, metadataEvidence: { title, finalMediaSha256: mockFinalHash, verified: true }, runMap }));
    writeJson(shadowRoot, "build/delivery_verification.json", delivery);
    writeJson(shadowRoot, "build/final_media_pass.json", { sha256: mockFinalHash, verified: true });
    const completion = runStage("S29", () => runDeliveryFinalization({ ...base, verification: delivery }));
    writeJson(shadowRoot, "build/delivery_complete.json", completion);

    const retainedPaths = ["build/run_summary_identity.json", `build/semantic_qa/${episode}/review_sheet.json`, "build/delivery_verification.json", "build/delivery_complete.json", "build/render_input.json", "assets/history/history_manifest.json"];
    const retainedEvidence = retainedPaths.map((relative) => ({ path: relative, sha256: sha256File(path.join(shadowRoot, ...relative.split("/"))) }));
    const close = runStage("S30", () => runProjectClose({ ...base, completion, retainedEvidence }));
    writeJson(shadowRoot, "build/project_close.json", close.close);
    const mediaRetention = purgeEpisodeMedia({ root: shadowRoot, episode });
    report.mediaRetention = { filesRemoved: mediaRetention.filesRemoved, bytesFreed: mediaRetention.bytesFreed };
    report.defects.push({ stages: ["S13", "S18"], summary: "The live media plan stores 470 sourcing items as duplicate rows for 235 allocationIds. Consumers assumed allocations[] and either missed all coverage or counted the duplicate intervals twice.", fix: "Shared media-plan adapter accepts serialized items, converts seconds to milliseconds, deduplicates identical allocationIds and blocks conflicting intervals; fixture regression test covers the real shape." });
    if (ownedInventoryInput.library.length === 0) report.defects.push({ stages: ["S10"], summary: "The real owned-library inventory has zero files, a valid documented-miss state, but S10 rejected the empty library array as invalid.", fix: "S10 now accepts an empty array while still requiring the library field to be an array; the regression fixture proves it emits a successful empty inventory." });
    report.status = close.status === "succeeded" && close.closed ? "succeeded" : "failed";
    report.closed = close.closed;
    report.destructiveReset = close.destructiveReset;
    report.summary = { lastStage: "S30", stagesRun: report.stageResults.map((item) => item.id), allocationCount: resolved.allocations.length, candidateCount: candidates.batch.candidates.length, assignments: shortlist.assignments.length, scenes: storyboardScenes.length, chapters: composition.chapters.length, durationMs };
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
