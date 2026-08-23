#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {callReviewGateway, configuredGatewayCredential, discoverGatewayModels, loadReviewGatewayPolicy} from "./lib/openai_review_gateway.mjs";
import {benchmarkEvidenceIsCurrent, runGatewayQualificationBenchmark} from "./lib/review_gateway_qualification.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = name => { const index = argv.indexOf(name); return index >= 0 ? argv[index + 1] : ""; };
const LIVE = argv.includes("--live");
const gatewayFilter = arg("--gateway");
const explicitModel = arg("--model");
const benchmarkManifest = arg("--benchmark-manifest");
const imageFiles = argv.flatMap((value, index) => value === "--image" && argv[index + 1] ? [argv[index + 1]] : []);
const outputFile = path.join(ROOT, "build", "runtime", "maintenance", "review_gateway_capabilities.json");
const policy = loadReviewGatewayPolicy(ROOT);
const gatewayIds = gatewayFilter ? [gatewayFilter] : Object.keys(policy.gateways).sort();
for (const id of gatewayIds) if (!policy.gateways[id]) throw new Error(`unknown --gateway ${id}`);
if (benchmarkManifest && !LIVE) throw new Error("--benchmark-manifest requires --live because qualification evidence must come from real model calls");
if (benchmarkManifest && !explicitModel) throw new Error("--benchmark-manifest requires an explicit --model");

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const qualificationToolSha256 = sha256(fs.readFileSync(path.join(ROOT, "build", "tools", "lib", "review_gateway_qualification.mjs")));
const readPrior = () => { try { return JSON.parse(fs.readFileSync(outputFile, "utf8")); } catch { return {schemaVersion: 1, gateways: {}}; } };
const write = doc => {
  fs.mkdirSync(path.dirname(outputFile), {recursive: true});
  const temp = `${outputFile}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(temp, outputFile);
};

const doc = readPrior();
doc.schemaVersion = 1;
doc.generatedAt = new Date().toISOString();
doc.policySha256 = sha256(fs.readFileSync(path.join(ROOT, "build", "config", "review_gateway_policy.json")));
doc.gateways ||= {};

for (const gatewayId of gatewayIds) {
  const config = policy.gateways[gatewayId];
  const credentialPresent = Boolean(configuredGatewayCredential(ROOT, gatewayId));
  const prior = doc.gateways[gatewayId] || {};
  const selectedModel = explicitModel || prior.selectedModel || null;
  const priorBenchmarkCurrent = Boolean(selectedModel)
    && benchmarkEvidenceIsCurrent(prior.benchmarkEvidence, {root:ROOT, gatewayId, model:selectedModel})
    && prior.benchmarkEvidence?.qualificationToolSha256 === qualificationToolSha256;
  const row = {
    gatewayId,
    credentialEnv: config.credentialEnv,
    credentialPresent,
    fundingState: config.fundingState,
    confirmedOpeningCreditUsd: config.confirmedOpeningCreditUsd ?? null,
    catalogState: "NOT_PROBED",
    discoveredModels: [],
    discoveredModelCatalog: [],
    selectedModel,
    checks: {
      credentialPresent,
      modelsDiscovered: false,
      textJson: false,
      singleImage: false,
      multiImage: false,
      strictReviewSchema: priorBenchmarkCurrent && prior.benchmarkEvidence?.strictReviewSchema === true,
      benchmark: priorBenchmarkCurrent && prior.benchmarkEvidence?.benchmark?.pass === true,
    },
    benchmarkEvidence: priorBenchmarkCurrent ? prior.benchmarkEvidence : null,
    benchmarkQualified: priorBenchmarkCurrent && prior.benchmarkEvidence?.qualificationPassed === true,
    actualModel: priorBenchmarkCurrent ? prior.benchmarkEvidence?.actualModel || null : null,
    actualModelStable: false,
    routeState: "UNQUALIFIED",
    lastProbeAt: LIVE ? new Date().toISOString() : prior.lastProbeAt || null,
    errors: [],
  };

  if (!LIVE) {
    row.errors.push("live probing not requested; no network/model credits were used");
    doc.gateways[gatewayId] = row;
    continue;
  }
  if (!credentialPresent) {
    row.routeState = "AUTH_FAILED";
    row.errors.push(`${config.credentialEnv} is missing or PENDING`);
    doc.gateways[gatewayId] = row;
    continue;
  }

  const discovery = await discoverGatewayModels({root: ROOT, gatewayId});
  row.catalogState = discovery.state;
  row.discoveredModels = discovery.models || [];
  row.discoveredModelCatalog = discovery.modelCatalog || [];
  row.checks.modelsDiscovered = discovery.ok === true && row.discoveredModels.length > 0;
  if (!discovery.ok) {
    row.routeState = discovery.state || "UNQUALIFIED";
    row.errors.push(discovery.error || "model discovery failed");
    doc.gateways[gatewayId] = row;
    continue;
  }

  // Catalog discovery is intentionally not model selection. Router catalogs and key-bound pools
  // can change, and authoritative reviewer identity must never be an opaque `auto` model.
  if (!explicitModel) {
    row.errors.push("models discovered; rerun with an explicit --model after inspecting the key-bound catalog");
    doc.gateways[gatewayId] = row;
    continue;
  }
  if (!row.discoveredModels.includes(explicitModel)) {
    row.errors.push(`explicit model ${explicitModel} is not in this key's current /models catalog`);
    doc.gateways[gatewayId] = row;
    continue;
  }

  const servedModels = new Set();
  const textProbe = await callReviewGateway({
    root: ROOT,
    gatewayId,
    model: explicitModel,
    systemText: "Return only strict JSON.",
    userText: 'Return exactly {"probe":"ok"}.',
    maxTokens: 64,
    responseFormat: {type: "json_object"},
  });
  row.lastTextProbe = textProbe.ok ? {
    requestedModel: textProbe.requestedModel,
    actualModel: textProbe.actualModel,
    requestId: textProbe.requestId,
    usage: textProbe.usage,
    actualCostUsd: textProbe.actualCostUsd,
    latencyMs: textProbe.latencyMs,
  } : {errorClass: textProbe.errorClass, error: textProbe.error, latencyMs: textProbe.latencyMs};
  if (textProbe.ok) {
    if (textProbe.actualModel) servedModels.add(String(textProbe.actualModel));
    try { row.checks.textJson = JSON.parse(textProbe.text)?.probe === "ok"; }
    catch { row.errors.push("text probe returned non-JSON or wrong JSON"); }
  } else row.errors.push(textProbe.error || "text probe failed");

  const media = [];
  for (const relative of imageFiles) {
    const absolute = path.resolve(ROOT, relative);
    if (absolute !== ROOT && !absolute.startsWith(`${ROOT}${path.sep}`)) throw new Error(`--image must stay inside project: ${relative}`);
    if (!fs.existsSync(absolute)) throw new Error(`--image file missing: ${relative}`);
    const ext = path.extname(absolute).toLowerCase();
    const mimeType = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : ext === ".gif" ? "image/gif" : "image/jpeg";
    media.push({mimeType, base64: fs.readFileSync(absolute).toString("base64")});
  }
  if (media.length) {
    const single = await callReviewGateway({root: ROOT, gatewayId, model: explicitModel, systemText: "Return only strict JSON.", userText: 'Inspect this image and return {"visible":true}.', media: media.slice(0, 1), maxTokens: 64, responseFormat: {type: "json_object"}});
    row.lastSingleImageProbe = single.ok ? {actualModel:single.actualModel, requestId:single.requestId, usage:single.usage, actualCostUsd:single.actualCostUsd, latencyMs:single.latencyMs} : {errorClass:single.errorClass,error:single.error,latencyMs:single.latencyMs};
    if (single.ok) {
      if (single.actualModel) servedModels.add(String(single.actualModel));
      try { row.checks.singleImage = JSON.parse(single.text)?.visible === true; }
      catch { row.errors.push("single-image probe returned invalid JSON"); }
    } else row.errors.push(single.error || "single-image probe failed");
    if (media.length >= 2) {
      const multi = await callReviewGateway({root: ROOT, gatewayId, model: explicitModel, systemText: "Return only strict JSON.", userText: 'Inspect all images and return {"count":N} where N is the number supplied.', media: media.slice(0, 4), maxTokens: 64, responseFormat: {type: "json_object"}});
      row.lastMultiImageProbe = multi.ok ? {actualModel:multi.actualModel, requestId:multi.requestId, usage:multi.usage, actualCostUsd:multi.actualCostUsd, latencyMs:multi.latencyMs} : {errorClass:multi.errorClass,error:multi.error,latencyMs:multi.latencyMs};
      if (multi.ok) {
        if (multi.actualModel) servedModels.add(String(multi.actualModel));
        try { row.checks.multiImage = Number(JSON.parse(multi.text)?.count) === Math.min(media.length, 4); }
        catch { row.errors.push("multi-image probe returned invalid JSON"); }
      } else row.errors.push(multi.error || "multi-image probe failed");
    }
  } else {
    row.errors.push("no --image supplied; vision checks remain false without spending media-review credits");
  }

  // Strict-review-schema and semantic benchmark evidence are produced only by the canonical live
  // harness. Generic transport probes can never promote a model. The benchmark binds the exact
  // current review contract, policy, adjudication file, manifest, media hashes, requested model,
  // actual served model, request ids and measured threshold results without storing media bytes or secrets.
  if (benchmarkManifest) {
    try {
      const evidence = await runGatewayQualificationBenchmark({
        root: ROOT,
        gatewayId,
        model: explicitModel,
        manifestFile: benchmarkManifest,
        benchmarkPolicy: policy.qualification?.benchmarkPolicy || {},
        callReviewGatewayImpl: callReviewGateway,
      });
      row.benchmarkEvidence = evidence;
      row.checks.strictReviewSchema = evidence.strictReviewSchema === true;
      row.checks.benchmark = evidence.benchmark?.pass === true;
      row.benchmarkQualified = evidence.qualificationPassed === true;
      row.actualModel = evidence.actualModel || null;
      if (evidence.actualModel) servedModels.add(String(evidence.actualModel));
      if (!evidence.qualificationPassed) row.errors.push("live strict-schema/benchmark evidence did not meet the configured qualification thresholds");
    } catch (error) {
      row.benchmarkEvidence = null;
      row.checks.strictReviewSchema = false;
      row.checks.benchmark = false;
      row.benchmarkQualified = false;
      row.errors.push(`benchmark qualification failed: ${String(error?.message || error)}`);
    }
  } else if (!priorBenchmarkCurrent) {
    row.checks.strictReviewSchema = false;
    row.checks.benchmark = false;
    row.benchmarkEvidence = null;
    row.benchmarkQualified = false;
    row.errors.push("no current --benchmark-manifest evidence for this exact model/review contract; strict schema and benchmark remain false");
  } else if (row.benchmarkEvidence?.actualModel) {
    servedModels.add(String(row.benchmarkEvidence.actualModel));
    row.actualModel = row.benchmarkEvidence.actualModel;
  }

  row.actualModelStable = servedModels.size === 1 && Boolean(row.actualModel || [...servedModels][0]);
  if (!row.actualModel && row.actualModelStable) row.actualModel = [...servedModels][0];
  if (!row.actualModelStable) row.errors.push(`actual served model identity is not stable across qualification probes (${[...servedModels].join(", ") || "none"})`);

  const required = ["credentialPresent", "modelsDiscovered", "textJson", "singleImage", "multiImage", "strictReviewSchema", "benchmark"];
  const complete = required.every(key => row.checks[key] === true) && row.benchmarkQualified === true && row.actualModelStable === true;
  row.routeState = complete ? (config.fundingState === "CONFIRMED_CREDIT" ? "ACTIVE_FUNDED" : config.fundingState === "FREE" ? "ACTIVE_FREE" : "ACTIVE_UNKNOWN_BILLING") : "UNQUALIFIED";
  doc.gateways[gatewayId] = row;
}

write(doc);
const summary = Object.values(doc.gateways).map(row => `${row.gatewayId}:${row.routeState}`).join(" ");
console.log(`review gateway qualification state -> ${path.relative(ROOT, outputFile)} ${summary}`);
if (!LIVE) console.log("No live network probes were run. Use --live only on the credentialed workstation.");
if (LIVE && !benchmarkManifest) console.log("Transport/catalog probing completed, but authoritative review qualification remains fail-closed without --benchmark-manifest evidence for the selected model.");
