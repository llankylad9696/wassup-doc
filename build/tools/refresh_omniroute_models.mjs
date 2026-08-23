#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {callReviewGateway, discoverGatewayModels, gatewayConfig} from "./lib/openai_review_gateway.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const probeModel = argv.includes("--probe-model") ? argv[argv.indexOf("--probe-model") + 1] : "";
const outputFile = path.join(ROOT, "build", "runtime", "maintenance", "omniroute_catalog.json");

const atomicWrite = (file, value) => {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(temp, file);
};

const {gateway} = gatewayConfig(ROOT, "omniroute");
const discovery = await discoverGatewayModels({root: ROOT, gatewayId: "omniroute"});
const doc = {
  schemaVersion: 1,
  generatedBy: "refresh_omniroute_models.mjs",
  gatewayId: "omniroute",
  endpoint: gateway.baseUrl,
  discoveredAt: new Date().toISOString(),
  state: discovery.state,
  credentialPresent: discovery.credentialPresent === true,
  modelCount: discovery.models?.length || 0,
  models: discovery.modelCatalog || [],
  exactSolModel: "aug/gpt5.6-sol",
  exactSolPresent: (discovery.models || []).includes("aug/gpt5.6-sol"),
  probe: null,
  error: discovery.error || null,
};
if (probeModel) {
  const probe = await callReviewGateway({
    root: ROOT,
    gatewayId: "omniroute",
    model: probeModel,
    systemText: "Return only strict JSON.",
    userText: 'Return exactly {"probe":"ok"}.',
    maxTokens: 64,
    responseFormat: {type: "json_object"},
  });
  doc.probe = probe.ok
    ? {requestedModel: probe.requestedModel, actualModel: probe.actualModel, requestId: probe.requestId, usage: probe.usage, latencyMs: probe.latencyMs}
    : {requestedModel: probe.requestedModel || probeModel, actualModel: probe.actualModel || null, requestId: probe.requestId || null, errorClass: probe.errorClass, error: probe.error, latencyMs: probe.latencyMs};
}
atomicWrite(outputFile, doc);
console.log(JSON.stringify({gatewayId: doc.gatewayId, state: doc.state, modelCount: doc.modelCount, exactSolPresent: doc.exactSolPresent, probe: doc.probe ? {ok: !doc.probe.errorClass, actualModel: doc.probe.actualModel, errorClass: doc.probe.errorClass} : null, outputFile: path.relative(ROOT, outputFile)}));
