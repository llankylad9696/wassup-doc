#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { readEpisodeItemStructure } from "../../build/tools/lib/item_structure.mjs";
import { renderHyperFramesGpu } from "../../build/tools/lib/hyperframes_render_wrapper.mjs";
import { resolveHyperframesBinaries } from "../../build/tools/lib/hyperframes_binaries.mjs";
import { bindIntake, validateIntakeBinding } from "../stages/S04/intake/index.mjs";
import { transcribeNarration, validateTranscript } from "../stages/S05/transcription/index.mjs";
import { buildScriptEvidence } from "../stages/S06/script-and-evidence/index.mjs";
import { createBriefing } from "../stages/S07/briefing/index.mjs";
import { runMediaProviderPreflight } from "../stages/S08/media-provider-preflight/index.mjs";
import { runMediaPlan } from "../stages/S09/media-plan/index.mjs";
import { runOwnedLibrary } from "../stages/S10/owned-library/index.mjs";
import { runOwnedLibraryReview } from "../stages/S11/owned-library-review/index.mjs";
import { runCandidates } from "../stages/S12/candidates/index.mjs";
import { runMediaShortlist } from "../stages/S13/media-shortlist/index.mjs";
import { runReviewArtifacts } from "../stages/S14/review-artifacts/index.mjs";
import { runMediaReview } from "../stages/S15/media-review/index.mjs";
import { runApplySelections } from "../stages/S16/apply-selections/index.mjs";
import { runGeneratedResiduals } from "../stages/S17/generated-residuals/index.mjs";
import { runMediaCensus } from "../stages/S18/media-census/index.mjs";
import { runMusic } from "../stages/S19/music/index.mjs";
import { runSfx } from "../stages/S20/sfx/index.mjs";
import { runStoryboard } from "../stages/S21/storyboard-cycles/index.mjs";
import { runBridge } from "../stages/S22/storyboard-lock-compile-render-input-bridge/index.mjs";
import { runCompositionGeneration } from "../stages/S23/composition-generation/index.mjs";
import { runSliceAndAudit } from "../stages/S24/slice-and-audit/index.mjs";
import { runGuardedAssembly } from "../stages/S25/autonomous-guarded-assembly/index.mjs";
import { ROUTE_TYPES, runSummaryRouting } from "../stages/S26/run-summary-routing/index.mjs";
import { runSemanticQa } from "../stages/S27/semantic-and-visual-qa/index.mjs";
import { runDeliveryVerification } from "../stages/S28/delivery-verification/index.mjs";
import { runDeliveryFinalization } from "../stages/S29/delivery-finalization/index.mjs";
import { runProjectClose } from "../stages/S30/project-close/index.mjs";
import { reconcileResume } from "../stages/S01/resume/index.mjs";
import { establishProductionMode } from "../stages/S02/production-mode/index.mjs";
import { runPreflight } from "../stages/S03/preflight/index.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const EPISODE = "EP900";
const EXACT_HEAD = git(["rev-parse", "HEAD"]).trim();
const FPS = 30;
const DURATION_MS = 2000;
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = (file) => sha256(fs.readFileSync(file));
const numberWords = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty", "twenty-one", "twenty-two", "twenty-three", "twenty-four", "twenty-five", "twenty-six", "twenty-seven", "twenty-eight", "twenty-nine", "thirty", "thirty-one", "thirty-two", "thirty-three", "thirty-four", "thirty-five", "thirty-six", "thirty-seven", "thirty-eight", "thirty-nine", "forty", "forty-one", "forty-two", "forty-three", "forty-four", "forty-five", "forty-six", "forty-seven", "forty-eight", "forty-nine", "fifty"];

function git(args) {
  const result = spawnSync("git", args, { cwd: ROOT, encoding: "utf8", windowsHide: true, shell: false });
  assert.equal(result.status, 0, `git ${args.join(" ")} failed: ${result.stderr || result.error?.message || "unknown error"}`);
  return result.stdout;
}

function write(root, relative, value) {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
}

function runLocal(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", windowsHide: true, shell: false, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, `${path.basename(command)} ${args.join(" ")} failed: ${result.stderr || result.stdout || result.error?.message || "no diagnostic"}`);
  return result.stdout;
}

function requireSuccess(stageId, value) {
  if (!value || value.status !== "succeeded") {
    const detail = [value?.reason, value?.classification, ...(value?.errors ?? [])].filter(Boolean).join("; ") || JSON.stringify(value);
    throw new Error(`${stageId} failed: ${detail}`);
  }
  return value;
}

function makeDocumentaryBeats() {
  return numberWords.map((spokenNumber, index) => ({
    id: `doc-beat-${String(index + 1).padStart(2, "0")}`,
    role: "narrative",
    narration: `At point ${spokenNumber}, the harbour's colour shifts beside the old centre marker.`,
    approxDurationSec: 0.04,
    visualAnchors: [`harbour marker ${index + 1}`, `colour change ${index + 1}`],
    queryFamilies: [`harbour evidence ${index + 1}`, `regional map ${index + 1}`],
  }));
}

function makeRankedBeats() {
  return [
    { id: "opening-beat", role: "hook", narration: "A ranked comparison begins with a practical question.", approxDurationSec: 0.2, visualAnchors: ["comparison board", "ranked options"], queryFamilies: ["ranked comparison", "option overview"] },
    { id: "quiet-rank-three", role: "item", itemGroup: "reviewed-options", displayRank: 3, narration: "Number three balances access with a measured trade-off.", approxDurationSec: 0.6, visualAnchors: ["third option", "access route"], queryFamilies: ["third option evidence", "access comparison"] },
    { id: "quiet-rank-three-detail", role: "item-detail", itemGroup: "reviewed-options", displayRank: 3, narration: "Its measured route keeps the main entrance in view.", approxDurationSec: 0.3, visualAnchors: ["main entrance", "measured route"], queryFamilies: ["entrance route", "site plan"] },
    { id: "quiet-rank-two", role: "item", itemGroup: "reviewed-options", displayRank: 2, narration: "Number two improves capacity while adding a longer crossing.", approxDurationSec: 0.6, visualAnchors: ["second option", "crossing"], queryFamilies: ["capacity evidence", "crossing comparison"] },
    { id: "closing-beat", role: "outro", narration: "The final choice depends on which constraint matters most.", approxDurationSec: 0.3, visualAnchors: ["decision scale", "constraint summary"], queryFamilies: ["decision comparison", "constraint summary"] },
  ];
}

function channelFixture(kind) {
  const documentary = kind === "documentary";
  const beats = documentary ? makeDocumentaryBeats() : makeRankedBeats();
  const profile = {
    channel_id: documentary ? "fixture-documentary" : "fixture-ranked-list",
    channel_name: documentary ? "Documentary Fixture" : "Ranked List Fixture",
    format_id: documentary ? "documentary" : "ranked-list",
    item_structure_mode: documentary ? "optional" : "required",
    audience: { language: "en-GB", knowledge_level: "general viewers" },
  };
  const script = beats.map((beat) => beat.narration).join("\n");
  return { kind, documentary, beats, profile, script, durationMs: DURATION_MS };
}

function fixtureRunIdentity(fixture) {
  return {
    expectedHead: EXACT_HEAD,
    actualHead: EXACT_HEAD,
    runIdentity: `w119-${fixture.kind}-${path.basename(fixture.root)}`,
    projectIdentity: fixture.profile.channel_id,
    episodeIdentity: EPISODE,
    channel: fixture.profile.channel_name,
    profile: fixture.profile.format_id,
  };
}

function validateMockEnvelope(mock, label) {
  assert.equal(mock.schemaVersion, 1, `${label} mock schemaVersion`);
  assert.equal(mock.status, "succeeded", `${label} mock status`);
  assert.ok(mock.provider && mock.model && mock.requestId, `${label} mock records provider, model and request id`);
}

function mockTranscript(fixture, base) {
  let cursor = 0;
  const segments = fixture.beats.map((beat, index) => {
    const startMs = cursor;
    const durationMs = Math.round(beat.approxDurationSec * 1000);
    cursor += durationMs;
    const endMs = index === fixture.beats.length - 1 ? fixture.durationMs : cursor;
    return { startMs, endMs, text: beat.narration };
  });
  // The final beat absorbs any rounding remainder so the transcript exactly binds the intake audio.
  segments.at(-1).endMs = fixture.durationMs;
  return {
    schemaVersion: 1,
    status: "succeeded",
    provider: "assemblyai-fixture",
    model: "assemblyai-fixture-v1",
    requestId: `${base.runIdentity}-transcript-request`,
    transcript: { language: "en-GB", segments },
  };
}

function mockSourceBatch(fixture, allocations, base) {
  return {
    schemaVersion: 1,
    status: "succeeded",
    provider: "offline-sourcing-fixture",
    model: "fixture-media-catalog-v1",
    requestId: `${base.runIdentity}-sourcing-request`,
    results: allocations.map((allocation, index) => ({
      candidateId: `${fixture.kind}-candidate-${index + 1}`,
      sha256: sha256(`${fixture.kind}:media:${allocation.id}`),
      allocationIds: [allocation.id],
      mediaType: "image",
      rights: { basis: "public-domain", license: "CC0 fixture record", rightsStatus: "approved", recordUrl: `https://example.test/${fixture.kind}/${index + 1}` },
      provenance: { provider: "offline-sourcing-fixture", model: "fixture-media-catalog-v1", requestId: `${base.runIdentity}-sourcing-request` },
      status: "available",
    })),
  };
}

function mockCreativeIntent(fixture, base) {
  return {
    schemaVersion: 1,
    status: "succeeded",
    provider: "creative-author-fixture",
    model: "creative-json-fixture-v1",
    requestId: `${base.runIdentity}-creative-intent-request`,
    episode: EPISODE,
    beats: fixture.beats.map((beat) => ({
      scriptBeatId: beat.id,
      visualIntent: `Show ${beat.visualAnchors[0]} in the context of ${beat.queryFamilies[0]}.`,
      mustShow: [beat.visualAnchors[0]],
      mustAvoid: ["Unverified details outside the supplied fixture context"],
      evidenceIntent: "Keep each factual visual tied to the supplied fixture evidence record.",
      rationale: `This view makes ${beat.id} legible without adding claims.`,
    })),
  };
}

function frameHtml(title, scenes) {
  const escape = (value) => String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const durationSec = DURATION_MS / 1000;
  return `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=1920,height=1080">
<meta http-equiv="Content-Security-Policy" content="default-src 'self' data: file:; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: file:; font-src 'self' file: data:; connect-src 'none'; object-src 'none">
<title>${escape(title)}</title><style>*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;background:#10191d;color:#f0e9dc;font-family:Georgia,serif}#root{position:relative;width:100%;height:100%;overflow:hidden}.clip{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:120px 150px;background:linear-gradient(120deg,#102027,#273a3b 62%,#a47b50)}.eyebrow{color:#e3bd82;font:700 28px Arial,sans-serif;letter-spacing:.16em;text-transform:uppercase}h1{max-width:1450px;margin:30px 0;font-size:112px;line-height:1.02}p{max-width:1320px;margin:0;color:#d6d9d1;font:34px/1.35 Arial,sans-serif}.rule{width:120px;height:6px;margin-top:54px;background:#e3bd82}</style></head>
<body><main id="root" data-composition-id="main" data-start="0" data-width="1920" data-height="1080" data-duration="${durationSec}">
${scenes.map((scene) => `<section class="clip" data-start="${(scene.startFrame / FPS).toFixed(3)}" data-duration="${(scene.frameCount / FPS).toFixed(3)}"><div class="eyebrow">Offline fixture · ${escape(title)}</div><h1>${escape(scene.title)}</h1><p>${escape(scene.visualIntent)}</p><div class="rule"></div></section>`).join("\n")}
</main></body></html>`;
}

async function runChannel(fixture) {
  const fixtureParent = path.join(ROOT, ".tmp", "w119-pipeline-e2e");
  fs.mkdirSync(fixtureParent, { recursive: true });
  fixture.root = fs.mkdtempSync(path.join(fixtureParent, `${fixture.kind}-`));
  let activeStage = "S01";
  const at = (stageId, run) => {
    activeStage = stageId;
    return requireSuccess(stageId, run());
  };
  try {
    const base = fixtureRunIdentity(fixture);
    const audioBytes = Buffer.from(`w119 synthetic ${fixture.kind} narration`, "utf8");
    const audio = { sha256: sha256(audioBytes), durationMs: fixture.durationMs, mimeType: "audio/wav" };
    write(fixture.root, "scripts/EP900/beats.json", { episode: EPISODE, beats: fixture.beats });
    write(fixture.root, "build/intelligence/channel_profile.json", fixture.profile);
    const structure = readEpisodeItemStructure({ root: fixture.root, beats: fixture.beats, source: "scripts/EP900/beats.json" });
    if (fixture.documentary) {
      assert.equal(fixture.beats.length, 50, "documentary fixture has fifty beats");
      assert.equal(structure.itemStructureMode, "optional");
      assert.equal(structure.items.length, 0, "itemless documentary remains itemless");
      assert.ok(fixture.beats.every((beat) => !beat.itemGroup && beat.displayRank === undefined));
      assert.match(fixture.script, /harbour's colour/);
      assert.ok(numberWords.every((word) => fixture.script.includes(word)), "spoken counts use words through fifty");
      assert.equal(fixture.profile.audience.language, "en-GB");
    } else {
      assert.equal(structure.itemStructureMode, "required");
      assert.deepEqual(structure.items.map((item) => item.displayRank), [3, 2]);
      assert.ok(structure.items.every((item) => item.itemGroup === "reviewed-options"));
    }

    const resume = at("S01", () => reconcileResume({ ...base, resumeState: { episode: EPISODE, stageId: "S01", nextAction: "start synthetic fixture" } }));
    const mode = at("S02", () => establishProductionMode({ ...base, resume }));
    const checks = { capabilities: true, dependencies: "ready", credentials: { qualified: true }, gates: "pass", storage: "available", providers: { zeroEgress: true } };
    const preflight = at("S03", () => runPreflight({ ...base, mode, checks }));
    const intake = at("S04", () => bindIntake({ ...base, preflight, audio: { ...audio, bytes: audioBytes }, script: { text: fixture.script, language: "en-GB" }, rights: { audio: "synthetic-fixture", script: "synthetic-fixture" } }));
    assert.equal(validateIntakeBinding(intake.currentInputBinding).valid, true, "S04 binds fixture inputs atomically");

    activeStage = "S05";
    const transcriptMock = mockTranscript(fixture, base);
    validateMockEnvelope(transcriptMock, "AssemblyAI");
    const transcription = requireSuccess("S05", transcribeNarration({ ...base, intake, audio, languageProfile: "en-GB", providerResult: { status: transcriptMock.status, model: transcriptMock.model, requestId: transcriptMock.requestId, transcript: transcriptMock.transcript } }));
    assert.equal(validateTranscript(transcription.transcript, { durationMs: fixture.durationMs }).valid, true, "S05 validates the mocked word-for-word transcript segments");
    write(fixture.root, "videos/EP900/build/transcript/audio.json", transcription.transcript);

    const scriptBeats = fixture.beats.map((beat, index) => {
      const startMs = Math.round(fixture.beats.slice(0, index).reduce((sum, item) => sum + item.approxDurationSec * 1000, 0));
      const endMs = index === fixture.beats.length - 1 ? fixture.durationMs : Math.round(startMs + beat.approxDurationSec * 1000);
      return { beatId: beat.id, startMs, endMs, text: beat.narration, claimIds: [] };
    });
    const evidence = at("S06", () => buildScriptEvidence({ ...base, transcript: transcription, script: { text: fixture.script, language: "en-GB" }, claims: [{ claimId: "fixture-synthetic-claim", text: "This narration is synthetic fixture text and makes no factual claim about a real harbour.", sourceIds: ["fixture-source"] }], sources: [{ sourceId: "fixture-source", title: "Synthetic fixture source record", locator: "https://example.test/fixture-source" }], beats: scriptBeats, pronunciations: [{ term: "harbour", pronunciation: "HAR-buh", source: "fixture language profile" }] }));
    const briefing = at("S07", () => createBriefing({ ...base, scriptEvidence: evidence, policy: { channel: fixture.profile.channel_name, audience: "general viewers", format: fixture.profile.format_id, language: "en-GB" } }));

    const providerMock = {
      history: { status: "ready", detail: "offline fixture candidate source", response: { schemaVersion: 1, resultCount: fixture.beats.length } },
      gemini: { status: "ready", detail: "offline fixture reviewer", response: { schemaVersion: 1, decision: "fixture-only" } },
      assemblyai: { status: "ready", detail: "offline fixture transcript", response: { schemaVersion: 1, language: "en-GB" } },
    };
    const providerPreflight = at("S08", () => runMediaProviderPreflight({ ...base, brief: { topic: fixture.profile.channel_name }, policy: { allowZeroEgress: true, offlineFixture: true }, providers: providerMock, ttlMs: 60000 }));

    activeStage = "S09";
    const creativeIntentMock = mockCreativeIntent(fixture, base);
    validateMockEnvelope(creativeIntentMock, "creative author");
    assert.equal(creativeIntentMock.beats.length, fixture.beats.length, "S09 creative response covers every source beat");
    let cursorMs = 0;
    const allocations = fixture.beats.map((beat, index) => {
      const startMs = cursorMs;
      cursorMs += Math.round(beat.approxDurationSec * 1000);
      const endMs = index === fixture.beats.length - 1 ? fixture.durationMs : cursorMs;
      const intent = creativeIntentMock.beats[index];
      return { id: `allocation-${beat.id}`, startMs, endMs, intent: intent.visualIntent, mustShow: intent.mustShow, mustAvoid: intent.mustAvoid, evidenceIds: [], visualKind: "primary" };
    });
    allocations.at(-1).endMs = fixture.durationMs;
    assert.equal(cursorMs <= fixture.durationMs, true, "S09 source timing fits the fixture duration");
    const mediaPlan = at("S09", () => runMediaPlan({ ...base, preflight: providerPreflight, durationMs: fixture.durationMs, allocations }));

    const libraryHash = sha256(`${fixture.kind}:owned-library-miss`);
    const library = at("S10", () => runOwnedLibrary({ ...base, plan: mediaPlan, library: [{ candidateId: `${fixture.kind}-library-miss`, sha256: libraryHash, mediaType: "image", rights: { basis: "owned", rightsStatus: "review-required" } }] }));
    const libraryReview = at("S11", () => runOwnedLibraryReview({ ...base, inventory: library, policy: { offlineFixture: true }, producerId: "fixture-library-inventory", reviewerId: "fixture-library-reviewer", reviews: [{ candidateId: `${fixture.kind}-library-miss`, decision: "rejected", reason: "Synthetic fixture library intentionally has no usable visual", mediaSha256: libraryHash }] }));

    activeStage = "S12";
    const sourceMock = mockSourceBatch(fixture, allocations, base);
    validateMockEnvelope(sourceMock, "sourcing");
    assert.equal(sourceMock.results.length, allocations.length, "S12 mock source returns a candidate for each allocation");
    const candidates = requireSuccess("S12", runCandidates({ ...base, plan: mediaPlan, review: libraryReview, preflight: providerPreflight, candidates: sourceMock.results }));
    const shortlist = at("S13", () => runMediaShortlist({ ...base, plan: mediaPlan, candidates }));
    const reviewArtifacts = at("S14", () => runReviewArtifacts({ ...base, shortlist, artifacts: shortlist.assignments.map((assignment) => ({ assignmentIdentity: assignment.assignmentIdentity, artifactSha256: sha256(`review-strip:${assignment.assignmentIdentity}`), readable: true, kind: "fixture-strip" })) }));

    activeStage = "S15";
    const mediaReviewMock = {
      schemaVersion: 1,
      status: "succeeded",
      provider: "gemini-fixture",
      model: "gemini-review-fixture-v1",
      requestId: `${base.runIdentity}-media-review-request`,
      decisions: shortlist.assignments.map((assignment) => ({ assignmentIdentity: assignment.assignmentIdentity, decision: "final", candidateSha256: assignment.sha256 })),
    };
    validateMockEnvelope(mediaReviewMock, "Gemini media review");
    const mediaReview = requireSuccess("S15", runMediaReview({ ...base, plan: mediaPlan, shortlist, artifacts: reviewArtifacts, producerId: "offline-history-producer", reviewerId: mediaReviewMock.provider, decisions: mediaReviewMock.decisions }));
    const selections = at("S16", () => runApplySelections({ ...base, plan: mediaPlan, review: mediaReview, candidates }));
    const generated = at("S17", () => runGeneratedResiduals({ ...base, manifest: selections, residuals: [] }));
    const census = at("S18", () => runMediaCensus({ ...base, plan: mediaPlan, manifest: selections, generated, transcriptDurationMs: fixture.durationMs }));

    const music = at("S19", () => runMusic({ ...base, census, durationMs: fixture.durationMs, cues: [] }));
    const sfx = at("S20", () => runSfx({ ...base, census, music, durationMs: fixture.durationMs, cues: [] }));
    activeStage = "S21";
    const scene = { sceneId: `${fixture.kind}-complete-story`, startMs: 0, endMs: fixture.durationMs, allocationIds: allocations.map((allocation) => allocation.id), visualIntent: creativeIntentMock.beats.map((beat) => beat.visualIntent).join(" "), title: `${fixture.profile.channel_name} end-to-end fixture` };
    const storyboardAuthorMock = { schemaVersion: 1, status: "succeeded", provider: "creative-author-fixture", model: "creative-json-fixture-v1", requestId: `${base.runIdentity}-storyboard-request`, revisionId: "fixture-revision-1", scenes: [scene] };
    validateMockEnvelope(storyboardAuthorMock, "storyboard author");
    const storyboardReviewMock = { schemaVersion: 1, status: "succeeded", provider: "gemini-fixture", model: "gemini-review-fixture-v1", requestId: `${base.runIdentity}-storyboard-review-request`, reviewerId: "gemini-storyboard-fixture", clean: true, findings: [] };
    validateMockEnvelope(storyboardReviewMock, "Gemini storyboard review");
    const storyboard = requireSuccess("S21", runStoryboard({ ...base, census, music, sfx, durationMs: fixture.durationMs, producerId: storyboardAuthorMock.provider, revisions: [{ revisionId: storyboardAuthorMock.revisionId, scenes: storyboardAuthorMock.scenes, review: { reviewerId: storyboardReviewMock.reviewerId, clean: storyboardReviewMock.clean, findings: storyboardReviewMock.findings } }] }));
    const bridge = at("S22", () => runBridge({ ...base, storyboard, census, music, sfx, transcript: transcription, fps: FPS }));
    const composition = at("S23", () => runCompositionGeneration({ ...base, bridge, episodeMode: { name: "offline-fixture", channel: fixture.profile.channel_id } }));
    const audit = at("S24", () => runSliceAndAudit({ ...base, composition }));
    const gapComposition = { ...composition, chapters: [{ ...composition.chapters[0], startFrame: 0, endFrame: 20, frameCount: 20 }, { ...composition.chapters[0], chapterId: "gap-fixture", startFrame: 21, endFrame: 60, frameCount: 39 }] };
    assert.equal(runSliceAndAudit({ ...base, composition: gapComposition }).status, "blocked", "S24 must identify a chapter gap");

    activeStage = "S25";
    const binaries = resolveHyperframesBinaries();
    const compositionDir = path.join(fixture.root, "hyperframes");
    fs.mkdirSync(compositionDir, { recursive: true });
    const title = `${fixture.profile.channel_name} S01-S30 fixture`;
    fs.writeFileSync(path.join(compositionDir, "index.html"), frameHtml(title, composition.chapters));
    write(fixture.root, "hyperframes/hyperframes.json", { schemaVersion: 1, title, width: 1920, height: 1080, fps: FPS, duration: fixture.durationMs / 1000 });
    const renderedFile = path.join(fixture.root, "videos", EPISODE, "rendered.mp4");
    fs.mkdirSync(path.dirname(renderedFile), { recursive: true });
    const render = renderHyperFramesGpu({ root: ROOT, projectDir: compositionDir, outputFile: renderedFile, fps: FPS, quality: "draft", networkIsolation: "csp-enforced" });
    assert.equal(render.gpu, true, "S25 fixture uses the GPU render wrapper");
    const silenceFile = path.join(fixture.root, "videos", EPISODE, "planned-silence.wav");
    runLocal(binaries.ffmpegPath, ["-y", "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=48000", "-t", String(fixture.durationMs / 1000), "-c:a", "pcm_s16le", silenceFile], fixture.root);
    const finalFile = path.join(fixture.root, "videos", EPISODE, `${EPISODE}_FINAL.mp4`);
    runLocal(binaries.ffmpegPath, ["-y", "-i", renderedFile, "-i", silenceFile, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest", "-metadata", `title=${title}`, "-movflags", "+faststart", finalFile], fixture.root);
    const probeText = runLocal(binaries.ffprobePath, ["-v", "error", "-show_entries", "format=duration:format_tags=title:stream=codec_type,width,height", "-of", "json", finalFile], fixture.root);
    const finalProbe = JSON.parse(probeText);
    const finalHash = sha256File(finalFile);
    const durationMs = Math.round(Number(finalProbe.format.duration) * 1000);
    assert.ok(durationMs > 0);
    assert.ok(finalProbe.streams.some((stream) => stream.codec_type === "video"));
    assert.ok(finalProbe.streams.some((stream) => stream.codec_type === "audio"), "fixture delivery includes verified planned silence");
    assert.equal(finalProbe.format.tags?.title, title, "fixture output contains the expected metadata");
    runLocal(binaries.ffmpegPath, ["-v", "error", "-i", finalFile, "-f", "null", "-"], fixture.root);
    const frameFile = path.join(fixture.root, "videos", EPISODE, "qa-frame.png");
    runLocal(binaries.ffmpegPath, ["-y", "-v", "error", "-ss", "0.5", "-i", finalFile, "-frames:v", "1", frameFile], fixture.root);
    const frameHash = sha256File(frameFile);
    const assembly = requireSuccess("S25", runGuardedAssembly({ ...base, audit, capability: { id: `${fixture.kind}-fixture-assembly`, kind: "assembly", oneUse: true, consumed: false, scope: { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: EPISODE } }, assembly: { assemblyId: `${fixture.kind}-fixture-mp4`, status: "succeeded", outputMedia: { path: `videos/${EPISODE}/${EPISODE}_FINAL.mp4`, mp4Hash: finalHash } } }));
    write(fixture.root, "build/run_summary_identity.json", assembly.runSummary);

    const semanticRoute = at("S26", () => runSummaryRouting({ ...base, assembly }));
    assert.equal(semanticRoute.route, ROUTE_TYPES.SEMANTIC_REVIEW);
    assert.equal(semanticRoute.nextStage, "S27");
    const renderedChapters = [{ chapterId: composition.chapters[0].chapterId, renderHash: finalHash, frames: [{ frameIndex: Math.floor(FPS / 2), sha256: frameHash }] }];
    const frameReviewMock = { schemaVersion: 1, status: "succeeded", provider: "gemini-fixture", model: "gemini-frame-review-fixture-v1", requestId: `${base.runIdentity}-frame-review-request`, reviews: [{ chapterId: renderedChapters[0].chapterId, renderHash: finalHash, reviewerId: "gemini-frame-review-fixture", decision: "pass", frameChecks: [Math.floor(FPS / 2)], findings: [] }] };
    validateMockEnvelope(frameReviewMock, "Gemini frame review");
    const qa = at("S27", () => runSemanticQa({ ...base, route: semanticRoute, storyboard, assembly, renderedChapters, producerId: "hyperframes-gpu-renderer", reviewerId: "gemini-frame-review-fixture", reviews: frameReviewMock.reviews }));
    write(fixture.root, "build/semantic_qa/EP900/review_sheet.json", qa.reviewSheet);
    assert.equal(qa.completeCoverage, true);
    const finalRoute = at("S26", () => runSummaryRouting({ ...base, assembly, semanticQa: qa }));
    assert.equal(finalRoute.route, ROUTE_TYPES.FRESH_FINAL_VERIFICATION);
    assert.equal(finalRoute.nextStage, "S28");

    const audioEvidence = { mixHash: sha256File(silenceFile), verified: true, source: "locally generated planned silence" };
    const metadataEvidence = { title, finalMediaSha256: finalHash, verified: finalProbe.format.tags?.title === title };
    const runMap = { runIdentity: base.runIdentity, projectIdentity: base.projectIdentity, episodeIdentity: EPISODE, exactHead: EXACT_HEAD, verified: true };
    const delivery = at("S28", () => runDeliveryVerification({ ...base, route: finalRoute, assembly, qa, finalMedia: { path: `videos/${EPISODE}/${EPISODE}_FINAL.mp4`, sha256: finalHash, bytes: fs.statSync(finalFile).size, durationMs, decode: true, audioMix: true, metadata: true }, audioEvidence, metadataEvidence, runMap }));
    write(fixture.root, "build/delivery_verification.json", delivery);
    const completion = at("S29", () => runDeliveryFinalization({ ...base, verification: delivery }));
    write(fixture.root, "build/delivery_complete.json", completion);
    const evidencePaths = ["build/run_summary_identity.json", "build/semantic_qa/EP900/review_sheet.json", "build/delivery_verification.json", "build/delivery_complete.json", `videos/${EPISODE}/${EPISODE}_FINAL.mp4`, "build/render_input.json"];
    write(fixture.root, "build/render_input.json", bridge.renderInput);
    const close = at("S30", () => runProjectClose({ ...base, completion, retainedEvidence: evidencePaths.map((relative) => ({ path: relative, sha256: sha256File(path.join(fixture.root, ...relative.split("/"))) })) }));
    assert.equal(close.destructiveReset, false, "S30 is non-destructive");

    return {
      channel: fixture.profile.channel_id,
      format: fixture.profile.format_id,
      stageCalls: ["S01", "S02", "S03", "S04", "S05", "S06", "S07", "S08", "S09", "S10", "S11", "S12", "S13", "S14", "S15", "S16", "S17", "S18", "S19", "S20", "S21", "S22", "S23", "S24", "S25", "S26", "S27", "S26", "S28", "S29", "S30"],
      itemStructure: { mode: structure.itemStructureMode, itemCount: structure.items.length, ranks: structure.items.map((item) => item.displayRank) },
      beats: fixture.beats.length,
      mockedProviders: ["AssemblyAI", "creative author", "sourcing", "Gemini media/storyboard/frame review"],
      noProviderEgress: true,
      render: { gpu: render.gpu, durationMs, sha256: finalHash },
      delivery: { status: completion.status, destructiveReset: close.destructiveReset },
    };
  } catch (error) {
    throw new Error(`[${fixture.kind} ${activeStage}] ${error.message}`, { cause: error });
  } finally {
    fs.rmSync(fixture.root, { recursive: true, force: true });
    if (fs.existsSync(fixtureParent) && fs.readdirSync(fixtureParent).length === 0) fs.rmdirSync(fixtureParent);
  }
}

test("offline fixtures drive S01-S30 for an itemless documentary and a ranked-list channel", { timeout: 360_000 }, async () => {
  const startedAt = performance.now();
  const documentary = await runChannel(channelFixture("documentary"));
  const ranked = await runChannel(channelFixture("ranked-list"));
  const elapsedMs = Math.round(performance.now() - startedAt);
  assert.deepEqual(documentary.itemStructure, { mode: "optional", itemCount: 0, ranks: [] });
  assert.deepEqual(ranked.itemStructure, { mode: "required", itemCount: 2, ranks: [3, 2] });
  for (const result of [documentary, ranked]) {
    assert.equal(result.stageCalls[0], "S01");
    assert.equal(result.stageCalls.at(-1), "S30");
    assert.ok(result.render.gpu);
    assert.equal(result.delivery.destructiveReset, false);
  }
  assert.ok(elapsedMs < 360_000, `fixture suite exceeded the six-minute bound (${elapsedMs}ms)`);
  console.log(JSON.stringify({ status: "passed", elapsedMs, channels: [documentary, ranked], range: "S01-S30; S26 routes semantic review then fresh final verification", realRender: "two-second GPU render per channel", providerEgress: 0 }));
});
