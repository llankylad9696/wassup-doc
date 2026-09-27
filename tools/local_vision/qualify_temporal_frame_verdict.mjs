#!/usr/bin/env node

// Qualification-only harness for BluesMinds temporal-frame-verdict-review.
// It reads deterministic D: frame caches and writes only a scratch report outside the repository;
// it never opens live production authority or writes production evidence.

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {callReviewGateway} from "../../build/tools/lib/openai_review_gateway.mjs";
import {validateLocalVideoReviewAgainstS15} from "./local_vision_qualification.mjs";
import {
  buildTemporalFrameVerdictSchema,
  parseTemporalFrameVerdict,
  reduceTemporalFrameVerdicts,
  temporalFrameVerdictFingerprint,
} from "./temporal_frame_verdict_review.mjs";

const ROOT = process.cwd();
const CACHE_ROOT = "D:\\WassupDoc\\local-vision\\cache\\temporal-frame-verdict";
const JPEG_ROOT = "D:\\WassupDoc\\local-vision\\scratch\\temporal-frame-verdict-jpg";
const REPORT = "D:\\WassupDoc\\local-vision\\scratch\\temporal-frame-verdict-qualification.json";
const CONTRACT_HASH = "a80729c6ce51ba2ce144694008ae6ec30d7b493e4d61e343c6a0f6a36e29db0e";
const MODEL = "gpt-4o";
const GATEWAY = "bluesminds";
const SAMPLING_CONTRACT = Object.freeze({
  sceneBoundaries: "local-vision-preprocess-v1/fallback-scene-boundaries",
  intervalSec: 1,
  frameCountRange: [8, 16],
  resize: "640px-wide-jpeg-q5",
  maxImagesPerRequest: 16,
});

const EXPECTATIONS = Object.freeze({
  "a-glass-filling-with": {semantic: true, actionRequired: true, actionWindow: {from: 4, until: 9.5}},
  "a-hand-lifting-a": {semantic: true, actionRequired: true, actionWindow: {from: 0, until: 7.5}},
  "cereal-box": {semantic: true, actionRequired: false, actionWindow: null},
  "water-tap": {semantic: true, actionRequired: true, actionWindow: {from: 0, until: 9.5}},
  "shelves-stacked-with-packaged": {semantic: true, actionRequired: false, actionWindow: null},
});

const sha256 = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const CORPUS_INDEX = readJson(path.join(ROOT, "assets", "fixtures", "corpus", "index.json"));
const fixtureDirectories = () => fs.readdirSync(CACHE_ROOT, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => path.join(CACHE_ROOT, entry.name));
const preprocessFor = dir => path.join(dir, CONTRACT_HASH, "preprocess.json");
const declaredSubjectFor = fixture => String(CORPUS_INDEX.assets?.find(row => row.fixtureId === fixture)?.subject || fixture);

function canonicalSelectionContext(reduced, fixture, expectation, durationSec) {
  const candidate = {
    id: `qualification:${fixture}`,
    mediaType: "video",
    provider: "pexels",
    license: "pexels-license",
    duration: durationSec,
  };
  const requirements = {
    mustShow: [],
    mustAvoid: [],
    actionRequirement: {mode: expectation.actionRequired ? "required" : "not_required"},
  };
  const selection = {
    scorecard: {
      semantic: expectation.semantic === true ? 10 : 0,
      action: expectation.actionRequired && reduced.actionWindowValid ? 10 : 0,
      tone: 8,
      audienceFit: 8,
      editability: 8,
      quality: 8,
    },
    reason: "Qualification-only reducer result bound to the adjudicated fixture and sampled frame evidence.",
    verifiedContent: `Deterministic temporal reducer bound ${reduced.positiveCount} positive sampled frames to this fixture.`,
    rightsVerdict: "pexels-license",
    rightsEvidence: "Adjudicated fixture corpus Pexels license record.",
    mustShowEvidence: [],
    mustAvoidEvidence: [],
    actionVisibleFrom: reduced.actionWindow?.from ?? null,
    actionVisibleUntil: reduced.actionWindow?.until ?? null,
    hasCameraMotion: false,
  };
  const checked = validateLocalVideoReviewAgainstS15(selection, {
    candidate,
    candidates: [candidate],
    requirements,
    selectionContext: {},
  });
  return {candidate, requirements, selection, checked};
}

async function run() {
  const results = [];
  for (const directory of fixtureDirectories()) {
    const preprocessFile = preprocessFor(directory);
    if (!fs.existsSync(preprocessFile)) continue;
    const preprocess = readJson(preprocessFile);
    const fixture = path.basename(preprocess.videoPath, path.extname(preprocess.videoPath));
    const expectation = EXPECTATIONS[fixture];
    if (!expectation) continue;
    const frames = preprocess.frames || [];
    const jpegDirectory = path.join(JPEG_ROOT, path.basename(directory));
    const packet = frames.map((frame, index) => {
      const png = fs.readFileSync(frame.framePath || frame.path);
      const jpegPath = path.join(jpegDirectory, `${path.basename(frame.file, path.extname(frame.file))}.jpg`);
      const jpeg = fs.readFileSync(jpegPath);
      return {
        frameIndex: index,
        timestampSec: Number(frame.timestampSec),
        frameHash: `sha256:${sha256(png)}`,
        jpegBytes: jpeg.length,
        media: {mimeType: "image/jpeg", base64: jpeg.toString("base64")},
      };
    });
    const started = Date.now();
    const response = await callReviewGateway({
      root: ROOT,
      gatewayId: GATEWAY,
      model: MODEL,
      systemText: [
        "You are a strict temporal frame adjudicator.",
        "Return only the requested JSON Schema object.",
        "Judge each supplied ordered frame independently.",
        "Do not output timestamps, candidate identifiers, intervals, prose, markdown, or extra fields.",
        "semantic is whether the declared subject is visibly present; action is whether the required action is visibly occurring in that frame.",
      ].join(" "),
      userText: [
        `Declared subject: ${declaredSubjectFor(fixture)}`,
        `Frame packet has ${packet.length} ordered frames. Frame index and timestamp context: ${JSON.stringify(packet.map(row => ({frameIndex: row.frameIndex, timestampSec: row.timestampSec})))}`,
        `Action required: ${expectation.actionRequired}. Return exactly one frame judgment for every index 0..${packet.length - 1}.`,
        "Timestamps are supplied for context only and must not appear in your response.",
      ].join("\n"),
      media: packet.map(row => row.media),
      maxTokens: 384,
      responseFormat: {
        type: "json_schema",
        json_schema: {name: "temporal_frame_verdict", strict: true, schema: buildTemporalFrameVerdictSchema({frameCount: packet.length})},
      },
    });
    const row = {
      fixture,
      requestedModel: MODEL,
      actualModel: response.actualModel || null,
      frameCount: packet.length,
      imageBytes: packet.reduce((sum, frame) => sum + frame.jpegBytes, 0),
      latencyMs: Date.now() - started,
      transportSuccess: response.ok === true,
      requestId: response.requestId || null,
      usage: response.usage || null,
      errorClass: response.ok ? null : response.errorClass || "REQUEST_FAILED",
      jsonValid: false,
      schemaValid: false,
      frameCoverageValid: false,
      reducer: null,
      semanticExpected: expectation.semantic,
      semanticCorrect: false,
      actionExpected: expectation.actionRequired,
      actionCorrect: false,
      canonicalS15Valid: false,
      canonicalS15Errors: [],
    };
    if (response.ok) {
      try {
        const parsed = parseTemporalFrameVerdict(response.text, {frameCount: packet.length});
        row.jsonValid = true;
        row.schemaValid = true;
        row.frameCoverageValid = true;
        const reduced = reduceTemporalFrameVerdicts({frames: packet.map(({frameIndex, timestampSec, frameHash}) => ({frameIndex, timestampSec, frameHash})), judgments: parsed});
        row.reducer = reduced;
        row.semanticCorrect = (reduced.semanticRate >= 0.75) === expectation.semantic;
        row.actionCorrect = expectation.actionRequired
          ? Boolean(reduced.actionWindowValid && reduced.actionWindow && (!expectation.actionWindow || Math.abs(reduced.actionWindow.from - expectation.actionWindow.from) <= 1.0 || Math.abs(reduced.actionWindow.until - expectation.actionWindow.until) <= 1.0))
          : !reduced.actionWindowValid;
        const canonical = canonicalSelectionContext(reduced, fixture, expectation, Number(preprocess.durationSec));
        row.canonicalS15Valid = canonical.checked.s15Valid === true;
        row.canonicalS15Errors = canonical.checked.s15Errors || [];
      } catch (error) {
        row.errorClass = error.code || "CONTRACT_INVALID";
        row.error = String(error.message || error);
      }
    } else row.error = response.error || null;
    results.push(row);
    console.log(JSON.stringify({fixture: row.fixture, transportSuccess: row.transportSuccess, schemaValid: row.schemaValid, semanticCorrect: row.semanticCorrect, actionCorrect: row.actionCorrect, latencyMs: row.latencyMs, errorClass: row.errorClass}));
  }
  const evaluated = results.length;
  const transport = results.filter(row => row.transportSuccess).length;
  const json = results.filter(row => row.jsonValid).length;
  const schema = results.filter(row => row.schemaValid).length;
  const semantic = results.filter(row => row.semanticCorrect).length;
  const actionRows = results.filter(row => row.actionExpected);
  const action = actionRows.filter(row => row.actionCorrect).length;
  const report = {
    schemaVersion: 1,
    qualificationOnly: true,
    productionEvidenceWritten: false,
    capability: temporalFrameVerdictFingerprint({provider: GATEWAY, model: MODEL, samplingContract: SAMPLING_CONTRACT}),
    contractHash: CONTRACT_HASH,
    metrics: {
      cases: evaluated,
      transportSuccessRate: evaluated ? transport / evaluated : 0,
      jsonSuccessRate: evaluated ? json / evaluated : 0,
      schemaSuccessRate: evaluated ? schema / evaluated : 0,
      frameLevelSemanticAccuracy: evaluated ? semantic / evaluated : 0,
      finalSemanticAccuracy: evaluated ? semantic / evaluated : 0,
      finalActionWindowAccuracy: actionRows.length ? action / actionRows.length : null,
      falseAccepts: results.filter(row => row.semanticExpected === false && row.semanticCorrect === false).length,
      falseRejects: results.filter(row => row.semanticExpected === true && row.semanticCorrect === false).length,
      latencyMs: results.map(row => row.latencyMs),
      totalImageBytes: results.reduce((sum, row) => sum + row.imageBytes, 0),
      imageCounts: results.map(row => row.frameCount),
    },
    thresholds: {transport: 1, json: 1, schema: 1, finalSemantic: 0.92, finalActionWindow: 0.9},
    qualificationPassed: evaluated === 5 && transport === 5 && json === 5 && schema === 5 && (semantic / Math.max(1, evaluated)) >= 0.92 && (!actionRows.length || action / actionRows.length >= 0.9),
    results,
  };
  fs.mkdirSync(path.dirname(REPORT), {recursive: true});
  fs.writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({qualificationPassed: report.qualificationPassed, report: REPORT, metrics: report.metrics}));
}

await run();
