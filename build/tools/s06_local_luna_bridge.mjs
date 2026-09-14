/**
 * S06 local-Luna bridge.
 *
 * This is a proposal/qualification boundary, not unattended production wiring.  It delegates
 * to the explicit executor only when the caller supplies every control-plane hook.  Otherwise
 * it returns a typed local result and a metadata-only Agent.Space fallback suggestion; it never
 * invokes the fallback itself.
 */

import fs from "node:fs";
import path from "node:path";
import {runLocalLunaTask, LOCAL_LUNA_PROVIDER_ID, LOCAL_LUNA_STATUS} from "./lib/local_luna_worker_adapter.mjs";
import {runS06LocalLunaExecutor} from "./s06_local_luna_executor.mjs";

export const S06_LOCAL_LUNA_BRIDGE_SCHEMA_VERSION = 1;
export const S06_LOCAL_LUNA_BRIDGE_CONTRACT = "s06-local-luna-worker-v1";

const text = value => String(value ?? "").trim();

function structuredValue(execution, task) {
  const value = execution?.value;
  if (typeof value !== "string" || task?.outputSchema?.type !== "object") return {ok: true, value};
  try {
    return {ok: true, value: JSON.parse(value.trim())};
  } catch (error) {
    return {
      ok: false,
      status: "unhealthy",
      classification: "LOCAL_LUNA_OUTPUT_JSON_INVALID",
      reason: `local Luna executor output is not valid JSON: ${error?.message || error}`,
    };
  }
}

function fallbackFor(local) {
  return {
    eligible: local?.status !== LOCAL_LUNA_STATUS.COMPLETED,
    provider: "agent-space",
    requiresAstraAuthority: true,
    requiresCurrentDiscovery: true,
    requiresQualifiedModel: true,
    invoked: false,
    reason: local?.reason || "local Luna did not complete",
  };
}

/**
 * Run an explicitly admitted local task.  If no executor configuration is supplied, the
 * adapter still performs read-only admission and returns a typed refusal with fallback metadata.
 */
export async function runS06LocalLunaBridge({root = process.cwd(), task = {}, model = null, admissionFile, admission, executable = null, backend = null, workspace = null, networkAllowed, prompt = "", hooks = {}, leaseHook, fenceHook, provenanceHook, validatorHook, enabled = false, extraEnv = {}, spawnImpl, timeoutMs = 120_000, providerBoundary = {}, env = process.env} = {}) {
  const hasExecutorConfig = text(executable) && text(backend) && workspace && text(workspace.path || workspace.root);
  let local;
  if (!hasExecutorConfig) {
    local = await runLocalLunaTask({root, task, model, admissionFile, admission, invoke: null});
    if (local.status === LOCAL_LUNA_STATUS.QUALIFIED) local = {...local, ok: false, status: LOCAL_LUNA_STATUS.UNQUALIFIED, classification: "LOCAL_LUNA_EXECUTOR_CONFIGURATION_MISSING", reason: "qualified local Luna admission has no explicit isolated executor configuration"};
  } else {
    // Admission is checked by the adapter before the subprocess executor.  The executor then
    // repeats its own control-plane checks immediately before launch; neither step writes state.
    local = await runLocalLunaTask({root, task, model, admissionFile, admission, invoke: async () => {
      const execution = await runS06LocalLunaExecutor({task, model, executable, backend, workspace, networkAllowed, prompt, hooks, leaseHook, fenceHook, provenanceHook, validatorHook, enabled, extraEnv, spawnImpl, timeoutMs, providerBoundary, env});
      if (!execution.ok) return execution;
      const parsed = structuredValue(execution, task);
      if (!parsed.ok) return parsed;
      return {ok: true, value: parsed.value, providerCalls: execution.providerCalls, networkRequests: execution.networkRequests, executionLocation: execution.executionLocation, configuredProvider: execution.configuredProvider, verifiedProviderOrigin: execution.verifiedProviderOrigin, providerOriginEvidence: execution.providerOriginEvidence, execution};
    }});
  }
  return {
    schemaVersion: S06_LOCAL_LUNA_BRIDGE_SCHEMA_VERSION,
    contract: S06_LOCAL_LUNA_BRIDGE_CONTRACT,
    ok: local.ok === true && local.status === LOCAL_LUNA_STATUS.COMPLETED,
    status: local.status,
    provider: LOCAL_LUNA_PROVIDER_ID,
    model: local.model || null,
    local,
    fallback: fallbackFor(local),
    providerCalls: 0,
    networkRequests: 0,
  };
}

async function cli() {
  const args = process.argv.slice(2), value = flag => { const index = args.indexOf(flag); return index < 0 ? null : args[index + 1]; };
  const taskFile = value("--task"), outputFile = value("--output");
  if (!taskFile || !outputFile) throw new Error("s06_local_luna_bridge requires --task <json> and --output <json>");
  const task = JSON.parse(fs.readFileSync(path.resolve(taskFile), "utf8"));
  // The CLI intentionally cannot supply executable-control hooks.  This makes unattended
  // invocation a durable typed refusal instead of a hidden production route.
  const result = await runS06LocalLunaBridge({root: process.cwd(), task, model: value("--model"), admissionFile: value("--admission"), executable: value("--executable"), backend: value("--backend"), workspace: value("--workspace") ? {path: path.resolve(value("--workspace")), isolated: false, staging: false} : null, networkAllowed: false, prompt: value("--prompt") || "", enabled: false});
  fs.mkdirSync(path.dirname(path.resolve(outputFile)), {recursive: true});
  fs.writeFileSync(path.resolve(outputFile), `${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.ok ? 0 : 75;
}

if (import.meta.url === `file://${process.argv[1]?.replaceAll("\\", "/")}`) cli().catch(error => { console.error(error.message || error); process.exitCode = 2; });

