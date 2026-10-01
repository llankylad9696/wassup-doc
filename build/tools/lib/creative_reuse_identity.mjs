import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {computeCurrentEngineTreeHash} from "./engine_tree.mjs";
import {FLOW_CONTRACTS, hashCanonical, resolveEpisodeMediaFlow} from "./media_flow_identity.mjs";

const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SHA256 = /^[a-f0-9]{64}$/;

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`${label} is unavailable: ${error.message}`); }
}

/** Resolve the stable creative route revision used by S09 reuse and its per-episode budget. */
export function creativeAuthorRouteRevision({
  root = process.cwd(), episode, taskName, provider, model, maxOutputTokens, engineRoot = MODULE_ROOT,
} = {}) {
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new TypeError("creative route revision requires the active EP### identity");
  const task = String(taskName || "").trim();
  if (!task) throw new TypeError("creative route revision requires a configured task name");
  const routing = readJson(path.join(root, "build", "config", "llm_routing.json"), "creative route configuration");
  const configured = routing.tasks?.[task];
  if (!configured || configured.provider !== provider || configured.model !== model
    || Number(configured.maxTokens) !== Number(maxOutputTokens)) {
    throw new Error(`creative route revision does not match the configured route for ${task}`);
  }
  const routeAllowlisted = Array.isArray(routing.creativeAuthorRouteAllowlist)
    && routing.creativeAuthorRouteAllowlist.includes(`${provider}/${model}`);
  if (!routeAllowlisted) throw new Error(`creative route revision is not allowlisted for ${task}`);

  const engineFileFingerprint = computeCurrentEngineTreeHash(engineRoot).hash;
  let flowRevision = null;
  if (task === "creative-media-plan-intent-draft") {
    const flow = resolveEpisodeMediaFlow({root, episode: normalizedEpisode});
    if (!flow.ok) throw new Error(`creative route revision cannot resolve the active media flow: ${flow.reason?.message || flow.code}`);
    const contract = FLOW_CONTRACTS[flow.flowId];
    if (!contract) throw new Error(`creative route revision resolved an unknown media flow: ${flow.flowId}`);
    flowRevision = {
      flowId: flow.flowId,
      selectionSource: flow.selectionSource,
      flowContractSha256: flow.flowContractSha256 || hashCanonical(contract),
      cutoverGateSha256: flow.cutoverGateSha256 || null,
      engineTreeSha256: flow.engineTreeSha256 || null,
    };
  }
  const identity = {
    schemaVersion: 1,
    episode: normalizedEpisode,
    taskName: task,
    configuredRoute: {provider, model, maxOutputTokens: Number(maxOutputTokens), routeAllowlisted},
    flowRevision,
    engineFileFingerprint,
  };
  return {...identity, routeRevisionId: hashCanonical(identity), engineFileFingerprint};
}

/** Stable artifact identity: content-bound inputs, configured route/flow revision, and engine tree. */
export function creativeAuthorReuseIdentity({episode, taskName, inputBindings, routeRevisionId, engineFileFingerprint} = {}) {
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new TypeError("creative reuse identity requires the active EP### identity");
  if (!String(taskName || "").trim()) throw new TypeError("creative reuse identity requires taskName");
  if (!SHA256.test(String(routeRevisionId || ""))) throw new TypeError("creative reuse identity requires a route revision SHA-256");
  if (!SHA256.test(String(engineFileFingerprint || ""))) throw new TypeError("creative reuse identity requires an engine fingerprint SHA-256");
  if (!inputBindings || typeof inputBindings !== "object" || Array.isArray(inputBindings)) throw new TypeError("creative reuse identity requires path-to-hash input bindings");
  const inputs = Object.entries(inputBindings).map(([inputPath, inputSha256]) => {
    if (!inputPath || !SHA256.test(String(inputSha256 || ""))) throw new TypeError(`creative reuse identity has an invalid input binding: ${inputPath || "<empty>"}`);
    return {path: inputPath.replaceAll("\\", "/"), sha256: String(inputSha256)};
  }).sort((left, right) => left.path.localeCompare(right.path));
  const identity = {schemaVersion: 1, episode: normalizedEpisode, taskName: String(taskName).trim(), inputs, routeRevisionId, engineFileFingerprint};
  return {...identity, sha256: hashCanonical(identity)};
}

export function sameCreativeReuseIdentity(left, right) {
  const valid = value => {
    try {
      if (!Array.isArray(value?.inputs)) return false;
      const inputBindings = Object.fromEntries(value.inputs.map(row => [row?.path, row?.sha256]));
      const recomputed = creativeAuthorReuseIdentity({episode: value.episode, taskName: value.taskName, inputBindings, routeRevisionId: value.routeRevisionId, engineFileFingerprint: value.engineFileFingerprint});
      return recomputed.sha256 === value.sha256;
    } catch { return false; }
  };
  return Boolean(valid(left) && valid(right) && left.sha256 === right.sha256
    && left.routeRevisionId === right.routeRevisionId
    && left.engineFileFingerprint === right.engineFileFingerprint);
}
