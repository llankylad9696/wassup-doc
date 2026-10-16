#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { computeRegistryHash, validateTreatmentQualification } from "./lib/capability_registry.mjs";
import { qualificationInputsHash } from "./lib/qualification_identity.mjs";
import { validateTreatmentRegistry } from "./lib/treatment_registry.mjs";
import { assertReviewerCalibrated } from "./lib/treatment_qa_review.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const require = createRequire(import.meta.url);
const HASH = /^[a-f0-9]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const TREATMENT_FIXTURE_SCHEMA = 5;

function canonical(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
}

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const hashObject = value => sha256(Buffer.from(canonical(value), "utf8"));
const validHash = value => typeof value === "string" && HASH.test(value);
const validTimestamp = value => typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?Z$/.test(value) && Number.isFinite(Date.parse(value));

function fileHash(file) {
  return sha256(fs.readFileSync(file));
}

function assertCurrentSummaryIdentity({ root, registryHash, engineCommit, treatmentSummary, catalogSummary }) {
  const currentInputsHash = qualificationInputsHash(root);
  const summaryCommitIsCurrent = summary => summary?.engineCommit === engineCommit ||
    (typeof summary?.engineCommit === "string" && COMMIT.test(summary.engineCommit) &&
      qualificationInputsHash(root, {commit: summary.engineCommit}) === currentInputsHash);
  const treatmentProducer = fileHash(path.join(root, "build/tools/render_treatment_fixture.mjs"));
  const catalogProducer = fileHash(path.join(root, "build/tools/render_catalog_adopted_fixture.mjs"));
  if (!treatmentSummary || treatmentSummary.schemaVersion !== TREATMENT_FIXTURE_SCHEMA || treatmentSummary.pixelOnly !== false) {
    throw new Error("treatment fixture summary is missing, stale, or pixel-only");
  }
  if (treatmentSummary.registryHash !== registryHash || treatmentSummary.producerHash !== treatmentProducer ||
      !summaryCommitIsCurrent(treatmentSummary) ||
      !validHash(treatmentSummary.fixtureManifestHash) || typeof treatmentSummary.fixtureId !== "string" || !treatmentSummary.fixtureId.trim() ||
      treatmentSummary.qaProfilesHash !== fileHash(path.join(root, "build/config/treatment_qa_profiles.json")) ||
      !validTimestamp(treatmentSummary.generatedAt) || !Array.isArray(treatmentSummary.results) ||
      !treatmentSummary.pixelTreatmentPassed || typeof treatmentSummary.pixelTreatmentPassed !== "object" ||
      !Array.isArray(treatmentSummary.semanticReview?.rows)) {
    throw new Error("treatment fixture summary identity or evidence is incomplete or stale");
  }
  // Per-treatment qualification (user 2026-10-03): a catalog run with some FAIL/BLOCKED reviews still publishes. Only
  // PASS rows qualify; every other treatment receives a blocked disposition below. Render evidence stays all-or-nothing.
  if (!catalogSummary || catalogSummary.schemaVersion !== 1 || !["passed", "failed"].includes(catalogSummary.status) ||
      catalogSummary.pixelsPassed !== true ||
      catalogSummary.registryHash !== registryHash || catalogSummary.producerHash !== catalogProducer ||
      !summaryCommitIsCurrent(catalogSummary) ||
      catalogSummary.qaProfilesHash !== fileHash(path.join(root, "build/config/treatment_qa_profiles.json")) ||
      !validTimestamp(catalogSummary.createdAt) || !Array.isArray(catalogSummary.results) ||
      !Number.isInteger(catalogSummary.itemCount) || catalogSummary.itemCount !== catalogSummary.results.length ||
      catalogSummary.itemCount !== 46 || !catalogSummary.results.length || catalogSummary.results.some(row => row?.rendered !== true)) {
    throw new Error("catalog-adopted fixture summary identity or render evidence is incomplete or stale");
  }
  const catalogIds = catalogSummary.results.map(row => String(row?.id || ""));
  const catalogReviews = Array.isArray(catalogSummary.semanticReview?.rows) ? catalogSummary.semanticReview.rows : [];
  const reviewIds = catalogReviews.map(row => String(row?.treatmentId || ""));
  if (!["passed", "failed"].includes(catalogSummary.semanticReview?.status) || catalogSummary.semanticReview?.task !== "semantic-frame-review" || catalogSummary.semanticReview?.mayAccept !== false ||
      catalogReviews.length !== catalogSummary.itemCount || new Set(catalogIds).size !== catalogIds.length || new Set(reviewIds).size !== reviewIds.length ||
      [...catalogIds].sort().join("\n") !== [...reviewIds].sort().join("\n") || catalogSummary.semanticReview.rows.some(row =>
        !["PASS", "FAIL", "BLOCKED"].includes(row?.verdict) || row?.mayAccept !== false ||
        (row.verdict === "PASS" && (row?.passed !== true || !validHash(row?.contactSheetSha256) ||
          !validHash(row?.reviewInputSha256) || !row?.authoredBy?.model || row?.authoredBy?.provider !== "gemini")))) {
    throw new Error("catalog-adopted fixture summary lacks complete, independent semantic review rows");
  }
  const reviewsByTreatment = new Map(catalogReviews.map(row => [row.treatmentId, row]));
  for (const result of catalogSummary.results) {
    const review = reviewsByTreatment.get(result.id);
    const samples = Array.isArray(result.contactFrameSamples) ? result.contactFrameSamples.map(row => row.label) : [];
    // A BLOCKED review may carry no contact-sheet hash; it can never qualify, so only a present hash must match.
    const sheetUnbound = review.verdict === "PASS" || review.contactSheetSha256 != null ? review.contactSheetSha256 !== result.contactSha256 : false;
    if (!validHash(result.contactSha256) || sheetUnbound ||
        result.qaProfile !== review.qaProfile || !Array.isArray(result.qaChecks) || !result.qaChecks.length ||
        samples.join(",") !== "10%,50%,90%") {
      throw new Error(`catalog-adopted fixture summary for ${result.id} is not bound to its QA profile/contact sheet`);
    }
  }
  const render = catalogSummary.render;
  if (!render || render.gpu !== true || !validHash(render.sha256) || typeof render.outputFile !== "string" || !render.outputFile.trim()) {
    throw new Error("catalog-adopted fixture summary lacks a current GPU output identity");
  }
}

function parseFrameRate(value) {
  if (typeof value !== "string") return NaN;
  const parts = value.split("/").map(Number);
  if (parts.length === 1) return parts[0];
  if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1]) || parts[1] === 0) return NaN;
  return parts[0] / parts[1];
}

function inside(parent, child) {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function resolveRenderFile(root, outputFile) {
  const candidate = path.isAbsolute(outputFile) ? path.resolve(outputFile) : path.resolve(root, ...outputFile.replaceAll("\\", "/").split("/"));
  if (!inside(root, candidate) && !inside(os.tmpdir(), candidate)) throw new Error("render output escaped the repository and temporary fixture roots");
  const real = fs.realpathSync(candidate);
  if (!inside(root, real) && !inside(os.tmpdir(), real)) throw new Error("render output symlink escaped the repository and temporary fixture roots");
  if (!fs.statSync(real).isFile()) throw new Error("render output is not a file");
  return real;
}

async function hashFileAsync(file) {
  return await new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const input = fs.createReadStream(file);
    input.on("error", reject);
    input.on("data", chunk => hash.update(chunk));
    input.on("end", () => resolve(hash.digest("hex")));
  });
}

async function probeCatalogOutput({ root, catalogSummary }) {
  const render = catalogSummary.render;
  try {
    if (render.gpu !== true) return { passed: false, code: "GPU_RENDER_REQUIRED" };
    const outputPath = resolveRenderFile(root, render.outputFile);
    const actualHash = await hashFileAsync(outputPath);
    if (actualHash !== render.sha256) return { passed: false, code: "RENDER_HASH_MISMATCH" };
    const ffprobePath = process.env.HYPERFRAMES_FFPROBE_PATH || require("ffprobe-static").path;
    if (typeof ffprobePath !== "string" || !fs.existsSync(ffprobePath)) return { passed: false, code: "FFPROBE_UNAVAILABLE" };
    const result = spawnSync(ffprobePath, ["-v", "error", "-show_entries", "format=duration:stream=codec_type,codec_name,width,height,pix_fmt,avg_frame_rate,r_frame_rate", "-of", "json", outputPath], {
      encoding: "utf8", timeout: 30_000, maxBuffer: 2 * 1024 * 1024, shell: false, windowsHide: true,
    });
    if (result.error || result.status !== 0) return { passed: false, code: "OUTPUT_PROBE_FAILED" };
    const probe = JSON.parse(result.stdout || "{}");
    const stream = Array.isArray(probe.streams) ? probe.streams.find(row => row.codec_type === "video") : null;
    const width = Number(stream?.width), height = Number(stream?.height);
    const durationMs = Number(probe.format?.duration) * 1000;
    const frameRate = parseFrameRate(stream?.avg_frame_rate) || parseFrameRate(stream?.r_frame_rate);
    const videoCodec = String(stream?.codec_name || "");
    const pixelFormat = String(stream?.pix_fmt || "");
    const passed = width === 1920 && height === 1080 && Number.isFinite(durationMs) && durationMs > 0 &&
      Number.isFinite(frameRate) && frameRate > 0 && Boolean(videoCodec) && Boolean(pixelFormat);
    const profile = { container: "mp4", width, height, frameRate, videoCodec, pixelFormat };
    return {
      passed,
      code: passed ? null : "OUTPUT_PROBE_INVALID",
      width, height, durationMs, frameRate, videoCodec, pixelFormat,
      deliveryProfileHash: hashObject(profile),
      evidenceRefs: [hashObject({catalogSummaryHash: hashObject(catalogSummary), renderHash: actualHash, gpu: true, probe: profile, durationMs})],
    };
  } catch {
    return { passed: false, code: "OUTPUT_PROBE_UNAVAILABLE" };
  }
}

function summaryRowsFor(summary, treatmentId) {
  return summary.results.filter(row => row?.treatmentId === treatmentId && row.componentFixture !== true);
}

function blockedReasons({ treatmentId, treatmentSummary, catalogSummary, outputProbe }) {
  const reasons = [];
  const catalogRows = catalogSummary.results.filter(row => row?.id === treatmentId);
  const isCatalogAdopted = catalogRows.length > 0;
  const rows = isCatalogAdopted ? catalogRows : summaryRowsFor(treatmentSummary, treatmentId);
  const pixelPassed = isCatalogAdopted
    ? catalogRows.length === 1 && catalogSummary.pixelsPassed === true && catalogRows[0].rendered === true &&
      Array.isArray(catalogRows[0].contactFrameSamples) && ["10%", "50%", "90%"].every(sample => catalogRows[0].contactFrameSamples.some(row => row.label === sample))
    : treatmentSummary.pixelTreatmentPassed[treatmentId] === true && rows.length > 0 &&
      rows.every(row => row.passed === true && Array.isArray(row.samples) && ["10%", "50%", "90%"].every(sample => row.samples.includes(sample)) &&
        row.checks && Object.keys(row.checks).length > 0 && Object.values(row.checks).every(value => value === true));
  if (!pixelPassed || (!isCatalogAdopted && treatmentSummary.treatmentPassed?.[treatmentId] !== true)) reasons.push("PIXEL_CHECKS_FAILED_OR_MISSING");
  const semanticRows = isCatalogAdopted
    ? catalogSummary.semanticReview.rows.filter(row => row?.treatmentId === treatmentId)
    : treatmentSummary.semanticReview.rows.filter(row => row?.treatmentId === treatmentId);
  if (semanticRows.length !== 1 || semanticRows[0].passed !== true || semanticRows[0].verdict !== "PASS") reasons.push("SEMANTIC_REVIEW_FAILED_OR_MISSING");
  if (!outputProbe?.passed) reasons.push(outputProbe?.code || "OUTPUT_PROBE_UNAVAILABLE");
  return { reasons, rows, semanticRow: semanticRows[0] || null, pixelPassed, catalogAdopted: isCatalogAdopted };
}

function buildBlockedDisposition({ root, treatment, registryHash, engineCommit, fixtureId, fixtureManifestHash, reason, verdict = "BLOCKED" }) {
  const rendererPath = String(treatment.renderer.module).split("#")[0];
  const rendererFile = path.join(root, ...rendererPath.split("/"));
  const renderFixturePath = path.join(root, "build/tools/render_treatment_fixture.mjs");
  const capabilityRegistryPath = path.join(root, "build/tools/lib/capability_registry.mjs");
  const receipt = {
    schemaVersion: "TreatmentQualificationDispositionV1",
    treatmentId: treatment.id,
    family: treatment.family || treatment.qaProfile,
    registryHash,
    engineCommit,
    rendererPath,
    rendererHash: fileHash(rendererFile),
    fixtureId,
    fixtureHash: hashObject({schemaVersion: "TreatmentFixtureManifestV1", treatmentId: treatment.id, rendererPath, registryHash, fixtureManifestHash}),
    toolHashes: {renderFixture: fileHash(renderFixturePath), capabilityRegistry: fileHash(capabilityRegistryPath)},
    knownLimitations: [reason],
    verdict,
    reason,
  };
  return receipt;
}

function buildQualification({ treatment, registryHash, engineCommit, qualificationInputsHash: inputsHash, treatmentSummary, catalogSummary, outputProbe, evidenceHashes, facts }) {
  const sourceSummaryHash = facts.catalogAdopted ? evidenceHashes.catalogSummaryHash : evidenceHashes.treatmentSummaryHash;
  const pixelRefs = [hashObject({kind: "treatment-pixel-results", treatmentId: treatment.id, summaryHash: sourceSummaryHash, rows: facts.rows})];
  const semanticRefs = [hashObject({kind: "treatment-semantic-review", treatmentId: treatment.id, summaryHash: sourceSummaryHash, review: facts.semanticRow})];
  const probeRef = outputProbe.evidenceRefs?.[0] || hashObject({kind: "catalog-output-probe", summaryHash: evidenceHashes.catalogSummaryHash, renderHash: catalogSummary.render.sha256});
  const renderHash = hashObject({treatmentId: treatment.id, treatmentSummaryHash: evidenceHashes.treatmentSummaryHash, catalogRenderHash: catalogSummary.render.sha256, pixelRefs, semanticRefs, probeRef});
  const elapsedMs = Number(catalogSummary.render.elapsedSeconds) * 1000;
  const peakMemoryBytes = Number.isSafeInteger(treatmentSummary.peakMemoryBytes) && treatmentSummary.peakMemoryBytes >= 0 ? treatmentSummary.peakMemoryBytes : 0;
  const limitations = Number.isSafeInteger(treatmentSummary.peakMemoryBytes) && treatmentSummary.peakMemoryBytes >= 0
    ? [] : ["Peak-memory telemetry was unavailable in the renderer summary."];
  const receipt = {
    treatmentId: treatment.id,
    registryHash,
    engineCommit,
    qualificationInputsHash: inputsHash,
    fixtureId: treatmentSummary.fixtureId,
    inputManifestHash: treatmentSummary.fixtureManifestHash,
    renderHash,
    outputProbe: {
      passed: true,
      evidenceRefs: [probeRef],
      deliveryProfileHash: outputProbe.deliveryProfileHash,
      width: outputProbe.width,
      height: outputProbe.height,
      durationMs: outputProbe.durationMs,
      frameRate: outputProbe.frameRate,
      videoCodec: outputProbe.videoCodec,
      pixelFormat: outputProbe.pixelFormat,
    },
    timingChecks: {passed: true, evidenceRefs: pixelRefs},
    dataFidelityChecks: {passed: true, evidenceRefs: pixelRefs},
    visualReview: {passed: true, evidenceRefs: semanticRefs},
    performanceMetrics: {
      renderWallTimeMs: Number.isFinite(elapsedMs) && elapsedMs >= 0 ? elapsedMs : 0,
      peakMemoryBytes,
      evidenceRefs: [hashObject({catalogRenderHash: catalogSummary.render.sha256, elapsedMs: Number.isFinite(elapsedMs) ? elapsedMs : null, peakMemoryBytes: treatmentSummary.peakMemoryBytes ?? null})],
    },
    knownLimitations: limitations,
    verdict: "PASS",
    qualifiedAt: catalogSummary.createdAt,
  };
  validateTreatmentQualification(receipt, {treatmentId: treatment.id, registryHash, qualificationInputsHash: inputsHash});
  return receipt;
}

export function buildTreatmentQualificationPublication({ root = ROOT, registry: sourceRegistry, treatmentSummary, catalogSummary, engineCommit, outputProbe, treatmentSummaryHash, catalogSummaryHash } = {}) {
  const registry = structuredClone(sourceRegistry);
  const validationErrors = validateTreatmentRegistry(registry);
  if (validationErrors.length) throw new Error(`treatment registry is invalid: ${validationErrors.join("; ")}`);
  if (typeof engineCommit !== "string" || !COMMIT.test(engineCommit)) throw new Error("engineCommit must be a git commit hash");
  const registryHash = computeRegistryHash(registry);
  const inputsHash = qualificationInputsHash(root);
  assertCurrentSummaryIdentity({root, registryHash, engineCommit, treatmentSummary, catalogSummary});

  const evidenceHashes = {
    treatmentSummaryHash: validHash(treatmentSummaryHash) ? treatmentSummaryHash : hashObject(treatmentSummary),
    catalogSummaryHash: validHash(catalogSummaryHash) ? catalogSummaryHash : hashObject(catalogSummary),
  };
  const normalizedProbe = outputProbe || {passed: false, code: "OUTPUT_PROBE_UNAVAILABLE"};
  const indexRows = [];
  const receiptFiles = new Map();
  for (const treatment of [...registry.treatments].sort((left, right) => left.id.localeCompare(right.id))) {
    if (!/^[a-z0-9-]+$/.test(treatment.id)) throw new Error(`unsupported treatment id for qualification receipt path: ${treatment.id}`);
    const facts = blockedReasons({treatmentId: treatment.id, treatmentSummary, catalogSummary, outputProbe: normalizedProbe});
    if (treatment.requiredDataKinds === null || treatment.rendererDependencies === null) facts.reasons.push("CAPABILITY_METADATA_UNDECLARED");
    const originalStatus = treatment.status;
    let receipt, verdict;
    if (originalStatus === "deprecated") {
      verdict = "DEPRECATED";
      receipt = buildBlockedDisposition({root, treatment, registryHash, engineCommit, fixtureId: treatmentSummary.fixtureId, fixtureManifestHash: treatmentSummary.fixtureManifestHash, reason: "DEPRECATED:Treatment is deprecated by the current registry.", verdict});
      treatment.status = "deprecated";
      treatment.qualificationRefs = [];
    } else if (facts.reasons.length === 0) {
      receipt = buildQualification({treatment, registryHash, engineCommit, qualificationInputsHash: inputsHash, treatmentSummary, catalogSummary, outputProbe: normalizedProbe, evidenceHashes, facts});
      verdict = "PASS";
      treatment.status = "qualified";
      treatment.qualificationRefs = [hashObject(receipt)];
    } else {
      verdict = "BLOCKED";
      const reason = `BLOCKED:${facts.reasons.join("+")}`;
      receipt = buildBlockedDisposition({root, treatment, registryHash, engineCommit, fixtureId: treatmentSummary.fixtureId, fixtureManifestHash: treatmentSummary.fixtureManifestHash, reason, verdict});
      treatment.status = "blocked";
      treatment.qualificationRefs = [];
    }
    const receiptPath = `build/qualification/treatments/receipts/${treatment.id}.json`;
    const bytes = `${JSON.stringify(receipt, null, 2)}\n`;
    receiptFiles.set(receiptPath, bytes);
    indexRows.push({treatmentId: treatment.id, family: treatment.family || treatment.qaProfile, receiptPath, receiptHash: hashObject(receipt), verdict});
  }
  const index = {
    schemaVersion: "TreatmentQualificationIndexV1",
    registryHash,
    engineCommit,
    qualificationInputsHash: inputsHash,
    treatmentCount: indexRows.length,
    treatments: indexRows,
  };
  return {registry, index, receiptFiles, registryHash, engineCommit};
}

function writeJsonTemp(target, value, transactionId) {
  const temp = `${target}.w313-${transactionId}.tmp`;
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  return {temp, target};
}

function writePublication(root, publication) {
  const transactionId = `${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  const pending = [];
  try {
    const receiptDirectory = path.join(root, "build/qualification/treatments/receipts");
    for (const [relative, bytes] of publication.receiptFiles) {
      const target = path.join(root, ...relative.split("/"));
      const temp = `${target}.w313-${transactionId}.tmp`;
      fs.mkdirSync(receiptDirectory, {recursive: true});
      fs.writeFileSync(temp, bytes, {flag: "wx"});
      pending.push({temp, target});
    }
    pending.push(writeJsonTemp(path.join(root, "build/config/treatment_registry.json"), publication.registry, transactionId));
    pending.push(writeJsonTemp(path.join(root, "build/qualification/treatments/index.json"), publication.index, transactionId));
    for (const row of pending) fs.renameSync(row.temp, row.target);
  } catch (error) {
    for (const row of pending) { try { fs.rmSync(row.temp, {force: true}); } catch {} }
    throw error;
  }
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (!["--treatment-summary", "--catalog-summary"].includes(flag) || !argv[index + 1] || args[flag]) {
      throw new Error("usage: publish_treatment_qualification.mjs --treatment-summary <path> --catalog-summary <path>");
    }
    args[flag] = path.resolve(argv[++index]);
  }
  if (!args["--treatment-summary"] || !args["--catalog-summary"]) throw new Error("both renderer summary paths are required");
  return {treatmentSummaryPath: args["--treatment-summary"], catalogSummaryPath: args["--catalog-summary"]};
}

export async function publishTreatmentQualifications({ root = ROOT, treatmentSummaryPath, catalogSummaryPath } = {}) {
  const treatmentBytes = fs.readFileSync(treatmentSummaryPath);
  const catalogBytes = fs.readFileSync(catalogSummaryPath);
  const treatmentSummary = JSON.parse(treatmentBytes.toString("utf8"));
  const catalogSummary = JSON.parse(catalogBytes.toString("utf8"));
  const registryPath = path.join(root, "build/config/treatment_registry.json");
  const registry = JSON.parse(fs.readFileSync(registryPath, "utf8"));
  const engineCommit = execFileSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true}).trim();
  const registryHash = computeRegistryHash(registry);
  assertCurrentSummaryIdentity({root, registryHash, engineCommit, treatmentSummary, catalogSummary});
  // W629: semantic-review PASS rows only count when the pinned reviewer (model, prompt template, request format, route) that produced them has a
  // passing calibration receipt for the committed adjudicated set (calibrate_treatment_reviewer.mjs). No receipt, no publication.
  assertReviewerCalibrated({root, semanticRows: [...(treatmentSummary.semanticReview?.rows || []), ...(catalogSummary.semanticReview?.rows || [])]});
  const outputProbe = await probeCatalogOutput({root, catalogSummary});
  const publication = buildTreatmentQualificationPublication({
    root, registry, treatmentSummary, catalogSummary, engineCommit, outputProbe,
    treatmentSummaryHash: sha256(treatmentBytes), catalogSummaryHash: sha256(catalogBytes),
  });
  writePublication(root, publication);
  const counts = publication.index.treatments.reduce((result, row) => ({...result, [row.verdict]: (result[row.verdict] || 0) + 1}), {});
  return {registryHash: publication.registryHash, engineCommit, treatmentCount: publication.index.treatmentCount, counts};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await publishTreatmentQualifications({...parseArgs(process.argv.slice(2))});
    console.log(`publish_treatment_qualification: ${JSON.stringify(result)}`);
  } catch (error) {
    console.error(`publish_treatment_qualification: FAIL ${error.message}`);
    process.exitCode = 1;
  }
}
