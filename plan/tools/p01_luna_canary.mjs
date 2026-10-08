import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createProductionCodexAdmissionServices } from "../../build/tools/lib/p_codex_admission_services.mjs";
import { selectCodexAccounts } from "../../build/tools/lib/codex_text_client.mjs";
import { validateProductionLunaPolicy, lunaPolicyHash } from "../../build/tools/lib/p_luna_routes.mjs";

const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === "object" && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
function contained(base, target) { const relative = path.relative(base, target); return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`); }
function resolveContained(root, value) { const base = fs.realpathSync(root), target = path.resolve(base, value); if (!contained(base, target)) throw Object.assign(new Error("canary path must stay inside its scratch root"), { code: "CANARY_PATH_INVALID" }); return target; }
function billingValid(value, accountId, now) {
  if (!value || Object.keys(value).sort().join("|") !== ["accountId", "source", "observedAt", "incrementalChargeUsd", "recordHash"].sort().join("|") || value.accountId !== accountId || typeof value.source !== "string" || !value.source.trim() || value.incrementalChargeUsd !== 0 || !Number.isFinite(Date.parse(value.observedAt || "")) || Math.abs(now - Date.parse(value.observedAt)) > 5 * 60_000 || !/^[0-9a-f]{64}$/.test(value.recordHash || "")) return false;
  const body = Object.fromEntries(Object.entries(value).filter(([key]) => key !== "recordHash")); return hash(canonical(body)) === value.recordHash;
}
function blocked(accountId, billingEvidence = null) { return { accountId, launcherHash: null, accountAuthStatus: "unverified", incrementalChargeStatus: "unavailable", billingEvidence, observedAt: new Date().toISOString(), expiresAt: null, sessionId: null, requestId: null, responseId: null, terminalEventType: null, requestHash: null, responseHash: null, wireSchemaHash: null, usage: { available: false } }; }
function writeAtomic(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const temp = `${file}.${process.pid}.tmp`; fs.writeFileSync(temp, JSON.stringify(value, null, 2) + "\n", { flag: "wx" }); fs.renameSync(temp, file); }
export async function main(argv = process.argv.slice(2), deps = {}) {
  const args = {}; for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) args[argv[i].slice(2)] = argv[++i];
  const rootArg = args.root, accountId = args.account, outputArg = args.output, billingArg = args["billing-evidence"], maxCost = Number(args["max-incremental-cost-usd"]);
  if (!rootArg || !accountId || !outputArg || maxCost !== 0) throw Object.assign(new Error("canary requires root, account, output, and a zero incremental cost ceiling"), { code: "CANARY_ARGUMENT_INVALID" });
  const projectRoot = path.resolve(deps.projectRoot || process.cwd()), scratchBase = fs.realpathSync(path.join(projectRoot, ".tmp"));
  const root = path.resolve(rootArg); fs.mkdirSync(root, { recursive: true }); const realRoot = fs.realpathSync(root); if (!contained(scratchBase, realRoot)) throw Object.assign(new Error("canary root must be contained under the project .tmp directory"), { code: "CANARY_PATH_INVALID" });
  const output = resolveContained(realRoot, outputArg);
  let billingEvidence = deps.billingEvidence || null;
  if (!billingEvidence && billingArg) { const file = resolveContained(realRoot, billingArg); try { billingEvidence = JSON.parse(fs.readFileSync(file, "utf8")); } catch { billingEvidence = null; } }
  const now = (deps.clock || Date.now)();
  if (!billingValid(billingEvidence, accountId, now)) { const evidence = blocked(accountId); writeAtomic(output, evidence); return { ...evidence, blockCode: "BILLING_EVIDENCE_UNAVAILABLE" }; }
  const routing = deps.routing || JSON.parse(fs.readFileSync(path.join(projectRoot, "build/config/llm_routing.json"), "utf8"));
  const checked = validateProductionLunaPolicy(routing); if (!checked.ok) { const evidence = blocked(accountId, billingEvidence); writeAtomic(output, evidence); return { ...evidence, blockCode: "SCHEMA_MISMATCH" }; }
  const policy = { ...checked, group: checked.group, taskSpecs: checked.taskSpecs, policyHash: lunaPolicyHash(checked) };
  const context = { root: projectRoot, policy: { productionLunaTransport: policy }, services: {} };
  const services = deps.services || createProductionCodexAdmissionServices({ context, clock: deps.clock || Date.now, env: deps.env || process.env, dependencies: deps.admissionDependencies || {} });
  const inventory = deps.accountInventory || await selectCodexAccounts({ root: projectRoot, env: deps.env || process.env, clock: deps.clock || Date.now, accountInventory: deps.accountInventory });
  const account = (Array.isArray(inventory) ? inventory : inventory.accounts || []).find(row => row.id === accountId);
  if (!account) { const evidence = blocked(accountId, billingEvidence); writeAtomic(output, evidence); return { ...evidence, blockCode: "AUTH_UNAVAILABLE" }; }
  const chapterId = "canary-chapter", beatIds = ["canary-beat-a", "canary-beat-b"];
  const responseJsonSchema = { type: "object", additionalProperties: false, required: ["chapterId", "beatIds", "summary"], properties: { chapterId: { const: chapterId }, beatIds: { type: "array", minItems: beatIds.length, maxItems: beatIds.length, items: { enum: beatIds } }, summary: { type: "string", maxLength: 240 } } };
  const request = { systemText: "Return the requested bounded chapter projection.", userText: JSON.stringify({ chapterId, beatIds }), responseContract: responseJsonSchema, configurationManifestHash: null, inputManifestHash: null };
  let prepared, result, value;
  try {
    prepared = await services.prepareBoundedCodexRequest({ request, taskName: "p01-context-extract", model: "gpt-6-luna", accountId, transport: "codex-exec", requestedOutputTokens: 256, reasoningEffort: checked.taskSpecs["p01-context-extract"].reasoningEffort, policyHash: policy.policyHash, boundedContextCeilingTokens: checked.group.boundedContextCeilingTokens });
    result = await services.codexTextTransport({ root: projectRoot, model: "gpt-6-luna", reasoningEffort: checked.taskSpecs["p01-context-extract"].reasoningEffort, systemText: request.systemText, userText: request.userText, responseContract: responseJsonSchema, requestedOutputTokens: 256, requestId: prepared.boundedResponse.requestHash, outputBudget: prepared.budget, boundedResponse: prepared.boundedResponse, taskName: "p01-context-extract", account, timeoutMs: checked.group.timeoutMs });
    const validation = result.boundedValidation;
    if (typeof result.sessionId !== "string" || !result.sessionId.trim() || result.finishReason !== "completed" || !["turn.completed", "turn.finished", "response.completed"].includes(result.terminalEventType) || (result.requestId != null && result.requestId !== prepared.boundedResponse.requestHash) || !validation || validation.requestHash !== prepared.boundedResponse.requestHash || validation.wireSchemaHash !== prepared.boundedResponse.wireSchemaHash || validation.responseHash !== `sha256:${hash(result.text)}` || result.rawResponseHash !== validation.rawResponseHash) throw Object.assign(new Error("canary response lacks matching bounded terminal and payload evidence"), { code: "PROVIDER_SHAPE_ERROR" });
    value = JSON.parse(result.text); if (value.chapterId !== chapterId || !Array.isArray(value.beatIds) || value.beatIds.length !== beatIds.length || [...value.beatIds].sort().join("|") !== [...beatIds].sort().join("|")) throw Object.assign(new Error("canary response chapter or beat identity is invalid"), { code: "PROVIDER_SHAPE_ERROR" });
  } catch (error) {
    const evidence = { accountId, launcherHash: prepared?.boundedResponse?.launcherHash || null, accountAuthStatus: "unverified", incrementalChargeStatus: "verified-zero", billingEvidence, observedAt: new Date((deps.clock || Date.now)()).toISOString(), expiresAt: null, sessionId: null, requestId: null, responseId: null, terminalEventType: null, requestHash: prepared?.boundedResponse?.requestHash || null, responseHash: null, wireSchemaHash: prepared?.boundedResponse?.wireSchemaHash || null, usage: { available: false } };
    writeAtomic(output, evidence); return { ...evidence, blockCode: error?.code || "PROVIDER_SHAPE_ERROR" };
  }
  const observedAt = new Date((deps.clock || Date.now)()).toISOString(), record = { accountId, launcherHash: prepared.boundedResponse.launcherHash, accountAuthStatus: "observed-success", incrementalChargeStatus: "verified-zero", billingEvidence, observedAt, expiresAt: new Date(Date.parse(observedAt) + 15 * 60_000).toISOString(), sessionId: result.sessionId, requestId: result.requestId ?? null, responseId: result.responseId ?? null, terminalEventType: result.terminalEventType, requestHash: prepared.boundedResponse.requestHash, responseHash: hash(result.text), wireSchemaHash: prepared.boundedResponse.wireSchemaHash, usage: result.usage?.available ? result.usage : { available: false } };
  writeAtomic(output, record); return record;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().then(value => process.stdout.write(`${JSON.stringify(value)}\n`), error => { process.stderr.write(`${JSON.stringify({ code: error?.code || "CANARY_FAILURE", message: String(error?.message || "canary failed").slice(0, 240) })}\n`); process.exitCode = 1; });
