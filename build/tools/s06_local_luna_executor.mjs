/**
 * Explicit, qualification-only subprocess executor for the local Luna S06 lane.
 *
 * The normal production supervisor does not call this module yet.  A caller must explicitly
 * opt in and supply current lease, fence, provenance and validator hooks.  This keeps an
 * installed Codex/Claude launcher from being mistaken for a qualified production worker.
 * No provider client, model discovery, admission receipt, job state or evidence is touched.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn as childSpawn} from "node:child_process";
import {
  LOCAL_LUNA_ADAPTER_SCHEMA_VERSION,
  LOCAL_LUNA_CONTRACT,
  LOCAL_LUNA_PROVIDER_ID,
  LOCAL_LUNA_STATUS,
  LOCAL_LUNA_REMOTE_PROVIDER_PATTERN,
  normalizeLocalLunaModel,
} from "./lib/local_luna_worker_adapter.mjs";

export const S06_LOCAL_LUNA_EXECUTOR_SCHEMA_VERSION = LOCAL_LUNA_ADAPTER_SCHEMA_VERSION;
export const S06_LOCAL_LUNA_EXECUTOR_CONTRACT = LOCAL_LUNA_CONTRACT;

const text = value => String(value ?? "").trim();
const modelOf = (task, model) => normalizeLocalLunaModel(model || task?.workerModel || task?.modelId || task?.model?.model || task?.preferredModels?.[0]);
const fail = (status, classification, reason, extra = {}) => ({
  schemaVersion: S06_LOCAL_LUNA_EXECUTOR_SCHEMA_VERSION,
  ok: false,
  status,
  provider: LOCAL_LUNA_PROVIDER_ID,
  providerId: LOCAL_LUNA_PROVIDER_ID,
  adapter: LOCAL_LUNA_PROVIDER_ID,
  contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT,
  reason: text(reason) || classification,
  classification,
  providerCalls: 0,
  networkRequests: 0,
  ...extra,
});

function hook(value, fallback = null) {
  return typeof value === "function" ? value : fallback;
}

function pathIsAbsolute(value) {
  return path.isAbsolute(text(value)) || /^[A-Za-z]:[\\/]/.test(text(value)) || text(value).startsWith("\\\\");
}

function effectiveProvider({providerBoundary = {}, env = process.env} = {}) {
  const explicit = text(providerBoundary.configuredProvider);
  if (explicit) return {provider: explicit, source: "supplied"};
  const configPath = text(providerBoundary.configPath || env.CODEX_CONFIG_PATH)
    || path.join(text(env.CODEX_HOME) || path.join(os.homedir(), ".codex"), "config.toml");
  if (!fs.existsSync(configPath)) return {provider: null, source: path.resolve(configPath)};
  let raw;
  try { raw = fs.readFileSync(configPath, "utf8"); }
  catch { return {provider: null, source: path.resolve(configPath)}; }
  const match = raw.match(/^\s*model_provider\s*=\s*["']([^"']+)["']/mi);
  return {provider: text(match?.[1]) || null, source: path.resolve(configPath)};
}

/**
 * Validate all control-plane prerequisites before a child process can be started.  Hooks are
 * required rather than synthesized: a successful launch without an owner/fence/provenance
 * check is not an admitted S06 execution.
 */
export function validateS06LocalLunaExecution({task = {}, model = null, executable = null, backend = null, workspace = null, networkAllowed, prompt = "", hooks = {}, leaseHook, fenceHook, provenanceHook, validatorHook, enabled = false, providerBoundary = {}, env = process.env} = {}) {
  const selectedModel = modelOf(task, model);
  const configured = effectiveProvider({providerBoundary, env});
  const verifiedOrigin = text(providerBoundary.verifiedProviderOrigin);
  const originEvidence = text(providerBoundary.providerOriginEvidence);
  if (!selectedModel) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_MODEL_INVALID", "S06 local Luna requires an exact gpt-5.6-luna or gpt-5.6-luna-xhigh model id", {model: null});
  if (!configured.provider) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROVIDER_UNVERIFIED", "local Luna primary-lane qualification requires an inspectable effective Codex provider", {model: selectedModel, executionLocation: "local-process", configuredProvider: null, providerOriginEvidence: configured.source});
  if (LOCAL_LUNA_REMOTE_PROVIDER_PATTERN.test(configured.provider)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROVIDER_REMOTE", "effective Codex provider is a remote or forbidden route, not a local Luna provider", {model: selectedModel, executionLocation: "local-process", configuredProvider: configured.provider, providerOriginEvidence: configured.source});
  if (!verifiedOrigin) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROVIDER_ORIGIN_UNVERIFIED", "local Luna primary-lane qualification requires explicit verified provider origin evidence", {model: selectedModel, executionLocation: "local-process", configuredProvider: configured.provider, providerOriginEvidence: configured.source});
  if (LOCAL_LUNA_REMOTE_PROVIDER_PATTERN.test(verifiedOrigin)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROVIDER_ORIGIN_REMOTE", "verified provider origin names a remote or forbidden route", {model: selectedModel, executionLocation: "local-process", configuredProvider: configured.provider, verifiedProviderOrigin: verifiedOrigin, providerOriginEvidence: originEvidence || configured.source});
  if (verifiedOrigin.toLowerCase() !== configured.provider.toLowerCase()) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROVIDER_ORIGIN_MISMATCH", "verified provider origin does not match the effective configured provider", {model: selectedModel, executionLocation: "local-process", configuredProvider: configured.provider, verifiedProviderOrigin: verifiedOrigin, providerOriginEvidence: originEvidence || configured.source});
  if (!originEvidence) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROVIDER_ORIGIN_EVIDENCE_MISSING", "verified provider origin requires a non-empty evidence reference", {model: selectedModel, executionLocation: "local-process", configuredProvider: configured.provider, verifiedProviderOrigin: verifiedOrigin});
  if (String(task.stage || "").toUpperCase() !== "S06") return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_STAGE_INVALID", "local Luna executor is limited to S06", {model: selectedModel});
  if (!text(task.workflowStep)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_WORKFLOW_STEP_MISSING", "S06 local Luna requires a declared workflow step", {model: selectedModel});
  if (!text(executable)) return fail(LOCAL_LUNA_STATUS.UNAVAILABLE, "LOCAL_LUNA_EXECUTABLE_MISSING", "local Luna executable was not supplied", {model: selectedModel});
  if (pathIsAbsolute(executable) && !fs.existsSync(path.resolve(text(executable)))) return fail(LOCAL_LUNA_STATUS.UNAVAILABLE, "LOCAL_LUNA_EXECUTABLE_NOT_FOUND", "supplied local Luna executable path does not exist", {model: selectedModel});
  const backendName = text(backend);
  if (!backendName || /(?:agent.?space|opencode|omniroute|agentrouter|sol|native)/i.test(backendName)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_BACKEND_INVALID", "local Luna backend identity is missing or names a provider/forbidden route", {model: selectedModel});
  if (networkAllowed !== false) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_NETWORK_DENIAL_REQUIRED", "local Luna execution requires an explicit networkAllowed:false boundary", {model: selectedModel});
  if (!text(prompt)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_PROMPT_MISSING", "local Luna execution requires a bounded prompt", {model: selectedModel});
  const workspacePath = text(workspace?.path || workspace?.root);
  if (!pathIsAbsolute(workspacePath) || !fs.existsSync(workspacePath) || !fs.statSync(workspacePath).isDirectory()) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_WORKSPACE_INVALID", "local Luna execution requires an existing absolute staging workspace", {model: selectedModel});
  if (workspace?.isolated !== true || workspace?.staging !== true) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_WORKSPACE_NOT_ISOLATED", "local Luna execution requires isolated:true and staging:true workspace declarations", {model: selectedModel});
  const resolvedHooks = {
    lease: hook(leaseHook || hooks.lease || hooks.leaseHook),
    fence: hook(fenceHook || hooks.fence || hooks.fenceHook),
    provenance: hook(provenanceHook || hooks.provenance || hooks.provenanceHook),
    validator: hook(validatorHook || hooks.validator || hooks.validatorHook),
  };
  const missingHooks = Object.entries(resolvedHooks).filter(([, value]) => !value).map(([key]) => key);
  if (missingHooks.length) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_CONTROL_HOOKS_MISSING", `local Luna execution requires lease, fence, provenance and validator hooks (${missingHooks.join(", ")})`, {model: selectedModel});
  if (enabled !== true) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_EXPLICIT_OPT_IN_REQUIRED", "unattended S06 local Luna execution is disabled; supply enabled:true for an explicit isolated run", {model: selectedModel});
  return {ok: true, status: LOCAL_LUNA_STATUS.QUALIFIED, provider: LOCAL_LUNA_PROVIDER_ID, providerId: LOCAL_LUNA_PROVIDER_ID, adapter: LOCAL_LUNA_PROVIDER_ID, contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT, model: selectedModel, workspace: workspacePath, backend: backendName, hooks: resolvedHooks, executionLocation: "local-process", configuredProvider: configured.provider, verifiedProviderOrigin: verifiedOrigin, providerOriginEvidence: originEvidence};
}

async function runHook(name, fn, context) {
  let result;
  try { result = await fn(context); }
  catch (error) { return fail(LOCAL_LUNA_STATUS.UNHEALTHY, `LOCAL_LUNA_${name.toUpperCase()}_HOOK_FAILED`, `${name} hook failed: ${error?.message || error}`); }
  if (!result || typeof result !== "object" || Array.isArray(result) || result.ok !== true) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, `LOCAL_LUNA_${name.toUpperCase()}_HOOK_REJECTED`, `${name} hook did not return an explicit ok:true result`);
  return {ok: true, value: result};
}

function collectChild({file, args, cwd, env, prompt, spawnImpl, timeoutMs}) {
  const spawn = spawnImpl || childSpawn;
  return new Promise(resolve => {
    let child;
    try { child = spawn(file, args, {cwd, env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"]}); }
    catch (error) { resolve({ok: false, kind: "spawn-error", error}); return; }
    let stdout = "", stderr = "", settled = false, timedOut = false;
    const cap = 8 * 1024 * 1024;
    const append = (prior, chunk) => `${prior}${String(chunk || "")}`.slice(-cap);
    const finish = result => { if (settled) return; settled = true; if (timer) clearTimeout(timer); resolve(result); };
    child.stdout?.on("data", chunk => { stdout = append(stdout, chunk); });
    child.stderr?.on("data", chunk => { stderr = append(stderr, chunk); });
    child.once?.("error", error => finish({ok: false, kind: "spawn-error", error, stdout, stderr}));
    child.once?.("close", (status, signal) => finish({ok: Number(status) === 0 && !signal && !timedOut, kind: "closed", status, signal: signal || null, stdout, stderr}));
    try { child.stdin?.write(prompt); child.stdin?.end(); }
    catch (error) { finish({ok: false, kind: "stdin-error", error, stdout, stderr}); return; }
    const timer = setTimeout(() => { timedOut = true; try { child.kill?.("SIGTERM"); } catch {} finish({ok: false, kind: "timeout", stdout, stderr}); }, Math.max(1000, Number(timeoutMs) || 120_000));
  });
}

/**
 * Run one explicit local subprocess.  The returned stdout remains a proposal until the supplied
 * validator hook accepts it.  A failed precondition never starts a child process.
 */
export async function runS06LocalLunaExecutor({task = {}, model = null, executable = null, backend = null, workspace = null, networkAllowed, prompt = "", hooks = {}, leaseHook, fenceHook, provenanceHook, validatorHook, enabled = false, extraEnv = {}, spawnImpl = childSpawn, timeoutMs = 120_000, providerBoundary = {}, env = process.env} = {}) {
  const checked = validateS06LocalLunaExecution({task, model, executable, backend, workspace, networkAllowed, prompt, hooks, leaseHook, fenceHook, provenanceHook, validatorHook, enabled, providerBoundary, env});
  if (!checked.ok) return {...checked, model: checked.model || modelOf(task, model)};
  const context = Object.freeze({task, model: checked.model, backend: checked.backend, contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT, workspace: checked.workspace, networkAllowed: false, providerCalls: 0, networkRequests: 0, executionLocation: checked.executionLocation, configuredProvider: checked.configuredProvider, verifiedProviderOrigin: checked.verifiedProviderOrigin, providerOriginEvidence: checked.providerOriginEvidence});
  const lease = await runHook("lease", checked.hooks.lease, context);
  if (!lease.ok) return {...lease, model: checked.model, provider: LOCAL_LUNA_PROVIDER_ID, adapter: LOCAL_LUNA_PROVIDER_ID, contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT, providerCalls: 0, networkRequests: 0};
  if (!text(lease.value.leaseId || lease.value.id) || !text(lease.value.owner)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_LEASE_IDENTITY_MISSING", "lease hook must return an explicit leaseId and owner", {model: checked.model});
  const fence = await runHook("fence", checked.hooks.fence, {...context, lease: lease.value});
  if (!fence.ok) return {...fence, model: checked.model, provider: LOCAL_LUNA_PROVIDER_ID, adapter: LOCAL_LUNA_PROVIDER_ID, contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT, providerCalls: 0, networkRequests: 0};
  if (!text(fence.value.fenceToken || fence.value.token || fence.value.fenceId)) return fail(LOCAL_LUNA_STATUS.UNQUALIFIED, "LOCAL_LUNA_FENCE_IDENTITY_MISSING", "fence hook must return an explicit fence token/id", {model: checked.model});
  const provenance = await runHook("provenance", checked.hooks.provenance, {...context, lease: lease.value, fence: fence.value});
  if (!provenance.ok) return {...provenance, model: checked.model, provider: LOCAL_LUNA_PROVIDER_ID, adapter: LOCAL_LUNA_PROVIDER_ID, contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT, providerCalls: 0, networkRequests: 0};
  const childEnv = {...process.env, ...extraEnv, S06_LOCAL_LUNA_NETWORK_ALLOWED: "0", WASSUP_DOC_NETWORK_ALLOWED: "0"};
  // The qualification workspace is deliberately an isolated staging directory rather than a
  // trusted repository.  Skip only Codex's repository-trust preflight here; all S06 admission,
  // lease/fence/provenance/validator, workspace, and network-denial checks have already passed.
  // Keep this flag local to this explicit executor—never add it to shared launchers or production
  // paths where it could conceal an unintended checkout.
  const args = ["exec", "--ephemeral", "--skip-git-repo-check", "-m", checked.model, "-s", "workspace-write"];
  const child = await collectChild({file: text(executable), args, cwd: checked.workspace, env: childEnv, prompt, spawnImpl, timeoutMs});
  if (!child.ok) {
    const status = child.kind === "spawn-error" ? LOCAL_LUNA_STATUS.UNAVAILABLE : LOCAL_LUNA_STATUS.UNHEALTHY;
    const classification = child.kind === "spawn-error" ? "LOCAL_LUNA_EXECUTABLE_UNAVAILABLE" : child.kind === "timeout" ? "LOCAL_LUNA_TIMEOUT" : "LOCAL_LUNA_PROCESS_FAILED";
    return fail(status, classification, child.kind === "spawn-error" ? `local Luna executable could not be launched: ${child.error?.message || child.error || "unknown error"}` : `local Luna subprocess did not complete successfully (${child.kind})`, {model: checked.model, lease: lease.value, fence: fence.value, provenance: provenance.value, stdout: child.stdout || "", stderr: child.stderr || "", executionLocation: checked.executionLocation, configuredProvider: checked.configuredProvider, verifiedProviderOrigin: checked.verifiedProviderOrigin, providerOriginEvidence: checked.providerOriginEvidence});
  }
  const validated = await runHook("validator", checked.hooks.validator, {...context, lease: lease.value, fence: fence.value, provenance: provenance.value, stdout: child.stdout, stderr: child.stderr, exitCode: child.status});
  if (!validated.ok) return {...validated, model: checked.model, provider: LOCAL_LUNA_PROVIDER_ID, adapter: LOCAL_LUNA_PROVIDER_ID, contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT, lease: lease.value, fence: fence.value, provenance: provenance.value, providerCalls: 0, networkRequests: 0};
  return {
    schemaVersion: S06_LOCAL_LUNA_EXECUTOR_SCHEMA_VERSION,
    ok: true,
    status: LOCAL_LUNA_STATUS.COMPLETED,
    provider: LOCAL_LUNA_PROVIDER_ID,
    providerId: LOCAL_LUNA_PROVIDER_ID,
    adapter: LOCAL_LUNA_PROVIDER_ID,
    contract: S06_LOCAL_LUNA_EXECUTOR_CONTRACT,
    model: checked.model,
    executionLocation: checked.executionLocation,
    configuredProvider: checked.configuredProvider,
    verifiedProviderOrigin: checked.verifiedProviderOrigin,
    providerOriginEvidence: checked.providerOriginEvidence,
    value: child.stdout,
    stderr: child.stderr || "",
    exitCode: child.status,
    lease: lease.value,
    fence: fence.value,
    provenance: provenance.value,
    providerCalls: 0,
    networkRequests: 0,
  };
}

export const executeS06LocalLuna = runS06LocalLunaExecutor;

