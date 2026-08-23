#!/usr/bin/env node

// Qualification-only benchmark for the exact Flash-Lite temporal fallback. It uses the checked-in
// non-production fixture corpus and writes one capability record only after every case satisfies
// the strict frame contract and the repository-owned reducer. It never writes S15 selections.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildTemporalFramePacket} from "./lib/temporal_frame_packet.mjs";
import {
  GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE,
  GEMINI_FLASH_TEMPORAL_CONTRACT,
  GEMINI_FLASH_TEMPORAL_MODEL,
  runGeminiFlashTemporalReview,
} from "./lib/gemini_flash_temporal.mjs";
import {TEMPORAL_FRAME_VERDICT_REDUCER_VERSION} from "./lib/temporal_frame_verdict.mjs";
import {mediaReviewTransmissionAuthority} from "./lib/build_delegation.mjs";

const ROOT = process.cwd();
const FIXTURE_CASES = Object.freeze([
  {file: "a-glass-filling-with.mp4", actionRequired: true, actionWindow: {from: 4, until: 9.5}},
  {file: "a-hand-lifting-a.mp4", actionRequired: true, actionWindow: {from: 0, until: 7.5}},
  {file: "cereal-box.mp4", actionRequired: false, actionWindow: null},
  {file: "water-tap.mp4", actionRequired: true, actionWindow: {from: 0, until: 9.5}},
  {file: "shelves-stacked-with-packaged.mp4", actionRequired: false, actionWindow: null},
]);

const argv = process.argv.slice(2);
const arg = (flag) => { const index = argv.indexOf(flag); return index >= 0 ? argv[index + 1] : ""; };
const EPISODE = arg("--episode");
const PURPOSE = arg("--purpose") || "candidate-review";
const FIXTURE_ROOT = path.join(ROOT, "assets", "fixtures", "corpus");
const CAPABILITY_FILE = path.join(ROOT, GEMINI_FLASH_TEMPORAL_CAPABILITY_FILE);
const sha256 = (value) => crypto.createHash("sha256").update(value).digest("hex");

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function subjectFor(file) {
  try {
    const fixtureId = path.basename(file, path.extname(file));
    const corpus = readJson(path.join(FIXTURE_ROOT, "index.json"));
    return String(corpus.assets?.find(row => row.fixtureId === fixtureId)?.subject || fixtureId);
  } catch {
    return path.basename(file, path.extname(file));
  }
}

function boundaryCorrect(window, expected) {
  if (!expected) return !window;
  if (!window) return false;
  // Fixture labels describe the adjudicated action envelope, not a demand that the model
  // reproduce its outermost timestamps. A shorter strongest sub-window is valid when it stays
  // inside that envelope; the production policy makes the same distinction for 9-second clips.
  return Number(window.from) >= expected.from - 1
    && Number(window.until) <= expected.until + 1
    && Number(window.until) > Number(window.from);
}

export async function qualifyGeminiFlashTemporal({root = ROOT, episode, purpose = PURPOSE, now = new Date(), cases = FIXTURE_CASES} = {}) {
  if (!episode) return {ok: false, errorClass: "episode-required", error: "--episode is required"};
  const authority = mediaReviewTransmissionAuthority(root, {episode, purpose, provider: "gemini"});
  if (!authority) return {ok: false, errorClass: "transmission-authorization-required", error: "Gemini media transmission authority is not active for this exact qualification probe"};

  const results = [];
  for (const fixture of cases) {
    const videoPath = path.join(root, "assets", "fixtures", "corpus", fixture.file);
    if (!fs.existsSync(videoPath)) return {ok: false, errorClass: "fixture-required", error: `missing qualification fixture: ${fixture.file}`, results};
    const packet = buildTemporalFramePacket({videoPath});
    if (!packet.ok) return {ok: false, errorClass: packet.errorClass || "packet-invalid", error: packet.error, results};
    const started = Date.now();
    const response = await runGeminiFlashTemporalReview({
      root,
      episode,
      purpose,
      frames: packet.frames,
      semanticRequirement: [
        `Declared subject: ${subjectFor(fixture.file)}`,
        `Required action present: ${fixture.actionRequired}.`,
        "Judge each supplied ordered frame independently. Return only the strict frame-verdict JSON object.",
      ].join("\n"),
      systemText: "This is a bounded Flash-Lite capability probe. Never return timestamps, hashes, candidate ids, or action-window boundaries.",
      qualificationProbe: true,
    });
    const reduced = response.reduced || null;
    results.push({
      fixture: fixture.file,
      sourceSha256: packet.sourceSha256,
      frameCount: packet.frameCount,
      latencyMs: Date.now() - started,
      transportSuccess: response.fallback !== true,
      contract: response.contract || GEMINI_FLASH_TEMPORAL_CONTRACT,
      actualModel: response.authoredBy?.model || null,
      semanticRate: reduced?.semanticRate ?? null,
      actionWindowValid: reduced?.actionWindowValid === true,
      actionWindow: reduced?.actionWindow || null,
      semanticCorrect: Number(reduced?.semanticRate || 0) >= 0.75,
      actionCorrect: boundaryCorrect(reduced?.actionWindow || null, fixture.actionWindow),
      reducerOk: reduced?.ok !== false && Boolean(reduced),
      errorClass: response.fallback ? (response.errorClass || "provider-fallback") : null,
      error: response.error || null,
    });
  }

  const transport = results.filter(row => row.transportSuccess).length;
  const semantic = results.filter(row => row.semanticCorrect).length;
  const actionRows = results.filter(row => FIXTURE_CASES.find(test => test.file === row.fixture)?.actionRequired);
  const action = actionRows.filter(row => row.actionCorrect).length;
  const schema = results.filter(row => row.reducerOk && row.contract === GEMINI_FLASH_TEMPORAL_CONTRACT && row.actualModel === GEMINI_FLASH_TEMPORAL_MODEL).length;
  const metrics = {
    cases: results.length,
    transportSuccessRate: results.length ? transport / results.length : 0,
    strictContractRate: results.length ? schema / results.length : 0,
    frameLevelSemanticAccuracy: results.length ? semantic / results.length : 0,
    finalActionWindowAccuracy: actionRows.length ? action / actionRows.length : null,
    latencyMs: results.map(row => row.latencyMs),
  };
  const thresholds = {transport: 1, strictContract: 1, finalSemantic: 0.92, finalActionWindow: 0.9};
  const qualificationPassed = results.length === FIXTURE_CASES.length
    && metrics.transportSuccessRate >= thresholds.transport
    && metrics.strictContractRate >= thresholds.strictContract
    && metrics.frameLevelSemanticAccuracy >= thresholds.finalSemantic
    && (metrics.finalActionWindowAccuracy === null || metrics.finalActionWindowAccuracy >= thresholds.finalActionWindow);
  const checkedAt = new Date(now).toISOString();
  const probe = {
    schemaVersion: 1,
    model: GEMINI_FLASH_TEMPORAL_MODEL,
    contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
    reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
    checkedAt,
    episode,
    purpose,
    metrics,
    thresholds,
    results,
  };
  if (!qualificationPassed) return {ok: false, errorClass: "qualification-threshold-failed", error: "Flash-Lite temporal qualification thresholds were not met", probe};

  const capability = {
    schemaVersion: 1,
    capability: "gemini-flash-temporal-review-v1",
    generatedBy: "qualify_gemini_flash_temporal.mjs",
    models: {
      [GEMINI_FLASH_TEMPORAL_MODEL]: {
        status: "qualified",
        model: GEMINI_FLASH_TEMPORAL_MODEL,
        contract: GEMINI_FLASH_TEMPORAL_CONTRACT,
        reducerVersion: TEMPORAL_FRAME_VERDICT_REDUCER_VERSION,
        checkedAt,
        probeSha256: sha256(JSON.stringify(probe)),
        probe,
      },
    },
  };
  fs.mkdirSync(path.dirname(CAPABILITY_FILE), {recursive: true});
  const temporary = `${CAPABILITY_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(capability, null, 2)}\n`, {encoding: "utf8", flag: "wx"});
  fs.renameSync(temporary, CAPABILITY_FILE);
  return {ok: true, file: CAPABILITY_FILE, capability};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const result = await qualifyGeminiFlashTemporal({root: ROOT, episode: EPISODE, purpose: PURPOSE});
  if (!result.ok) {
    console.error(JSON.stringify({ok: false, errorClass: result.errorClass, error: result.error, probe: result.probe || null}));
    process.exit(75);
  }
  console.log(JSON.stringify({ok: true, file: path.relative(ROOT, result.file), model: GEMINI_FLASH_TEMPORAL_MODEL, checkedAt: result.capability.models[GEMINI_FLASH_TEMPORAL_MODEL].checkedAt, metrics: result.capability.models[GEMINI_FLASH_TEMPORAL_MODEL].probe.metrics}));
}
