import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {resolveEngineRoot} from "./env.mjs";

const SHA256 = /^[a-f0-9]{64}$/i;
const MODULE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const fileHashCache = new Map();

export function canonicalReuseJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalReuseJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalReuseJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function reuseValueHash(value) {
  return sha256(canonicalReuseJson(value));
}

/** Remove invocation-only fields before binding reusable stage content. */
export function stableReuseProjection(value) {
  // W721 (2026-10-24): engine attribution and capture times are provenance, not content. Between consecutive EP001 runs the P00
  // outputs differed only in runId, engineCommit, adoptedEngineTreeHash, sourceEngineCommit and capturedAt, which made every
  // downstream stage see a changed upstream. A stage's own code is bound separately (stageCodeReadSet, traced read sets).
  const volatile=/^(?:runId|stageRunId|receiptBytes|receiptHash|createdAt|completedAt|updatedAt|timestamp|startedAt|finishedAt|absolutePath|tempPath|engineCommit|adoptedEngineTreeHash|sourceEngineCommit|capturedAt)$/i;
  const visit=input=>{
    if(Array.isArray(input))return input.map(visit);
    if(input&&typeof input==="object")return Object.fromEntries(Object.entries(input).filter(([key,item])=>!volatile.test(key)&&!(typeof item==="string"&&(path.isAbsolute(item)||path.win32.isAbsolute(item)))).map(([key,item])=>[key,visit(item)]));
    return input;
  };
  return visit(value);
}

function safeFile(root, relative) {
  const base = path.resolve(root), target = path.resolve(base, String(relative || ""));
  if (!relative || target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error(`reuse identity path escapes its root: ${relative || "<empty>"}`);
  let cursor = base;
  const parts = path.relative(base, target).split(path.sep);
  for (let index = 0; index < parts.length; index += 1) {
    cursor = path.join(cursor, parts[index]);
    if (!fs.existsSync(cursor)) return null;
    const stat = fs.lstatSync(cursor);
    if (stat.isSymbolicLink()) throw new Error(`reuse identity refuses a symbolic link: ${relative}`);
    if (index < parts.length - 1 && !stat.isDirectory()) throw new Error(`reuse identity path contains a non-directory: ${relative}`);
  }
  return target;
}

function hashPath(root, relative) {
  const target = safeFile(root, relative);
  if (!target) return null;
  const stat = fs.lstatSync(target);
  if (stat.isFile()) {
    const cached = fileHashCache.get(target);
    if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs && cached.ctimeMs === stat.ctimeMs) return cached.sha256;
    const sha = sha256(fs.readFileSync(target));
    fileHashCache.set(target, {size: stat.size, mtimeMs: stat.mtimeMs, ctimeMs: stat.ctimeMs, sha256: sha});
    return sha;
  }
  if (!stat.isDirectory()) throw new Error(`reuse identity path is not a file or directory: ${relative}`);
  const rows = [];
  const visit = directory => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(directory, entry.name), childRelative = path.relative(root, child).replaceAll("\\", "/"), childStat = fs.lstatSync(child);
      if (childStat.isSymbolicLink()) throw new Error(`reuse identity refuses a symbolic link: ${childRelative}`);
      if (childStat.isDirectory()) visit(child);
      else if (childStat.isFile()) rows.push({path: childRelative, sha256: sha256(fs.readFileSync(child))});
      else throw new Error(`reuse identity refuses an unsupported filesystem entry: ${childRelative}`);
    }
  };
  visit(target);
  return reuseValueHash(rows);
}

function hashMap(value, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`${name} must be an object`);
  const result = {};
  for (const [key, hash] of Object.entries(value).sort(([a], [b]) => a.localeCompare(b))) {
    if (hash !== null && !SHA256.test(String(hash || ""))) throw new TypeError(`${name}.${key} must be a SHA-256 or null for a missing file`);
    result[String(key).replaceAll("\\", "/")] = hash === null ? null : String(hash).toLowerCase();
  }
  return result;
}

/** Build a strict identity for one reusable result. Only supplied, meaning-relevant fields bind it. */
export function buildReuseIdentity({
  scope,
  engineTreeHash = null,
  engineFileHashes = {},
  routeRevision,
  configHashes = {},
  inputHashes = {},
  outputHashes = {},
} = {}) {
  const normalizedScope = String(scope || "").trim();
  if (!normalizedScope) throw new TypeError("reuse identity requires a scope");
  const engine = engineTreeHash
    ? {kind: "tree", sha256: String(engineTreeHash).toLowerCase()}
    : {kind: "files", hashes: hashMap(engineFileHashes, "engineFileHashes")};
  if (engine.kind === "tree" && !SHA256.test(engine.sha256)) throw new TypeError("reuse identity engineTreeHash must be a SHA-256");
  if (engine.kind === "files" && !Object.keys(engine.hashes).length) throw new TypeError("reuse identity requires an engine tree hash or a non-empty engine file fingerprint");
  if (routeRevision === undefined) throw new TypeError("reuse identity requires a route revision (use an explicit empty route object when none applies)");
  const body = {
    schemaVersion: 1,
    scope: normalizedScope,
    engine,
    routeRevisionSha256: SHA256.test(String(routeRevision || "")) ? String(routeRevision).toLowerCase() : reuseValueHash(routeRevision),
    configHashes: hashMap(configHashes, "configHashes"),
    inputHashes: hashMap(inputHashes, "inputHashes"),
    outputHashes: hashMap(outputHashes, "outputHashes"),
  };
  return {...body, identitySha256: reuseValueHash(body)};
}

/** Read the exact path sets for one current identity; missing files stay explicit and invalidate on appearance. */
export function buildReuseIdentityFromPaths({
  scope,
  engineRoot = process.cwd(),
  projectRoot = engineRoot,
  engineTreeHash = null,
  engineFiles = [],
  routeRevision,
  configFiles = [],
  inputFiles = [],
  outputFiles = [],
  inputs = {},
  outputs = {},
} = {}) {
  const fileHashes = (root, files) => Object.fromEntries([...new Set(files.map(String))].sort().map(relative => [relative.replaceAll("\\", "/"), hashPath(root, relative)]));
  const engineFileHashes = fileHashes(engineRoot, engineFiles);
  if (!engineTreeHash && !Object.values(engineFileHashes).some(Boolean)) throw new Error("reuse identity requires at least one current engine implementation file");
  const combinedInputs = {...fileHashes(projectRoot, inputFiles), ...Object.fromEntries(Object.entries(inputs).map(([key, value]) => [key, reuseValueHash(value)]))};
  const combinedOutputs = {...fileHashes(projectRoot, outputFiles), ...Object.fromEntries(Object.entries(outputs).map(([key, value]) => [key, reuseValueHash(value)]))};
  return buildReuseIdentity({
    scope,
    engineTreeHash,
    engineFileHashes: engineTreeHash ? {} : engineFileHashes,
    routeRevision,
    configHashes: fileHashes(projectRoot, configFiles),
    inputHashes: combinedInputs,
    outputHashes: combinedOutputs,
  });
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function stageConfigFiles(map, stageId) {
  const groups = map?.failureInputFingerprint?.channelConfigGroups || {};
  const names = map?.failureInputFingerprint?.channelConfigGroupsByStage?.[stageId] || map?.failureInputFingerprint?.defaultChannelConfigGroups || [];
  const files = names.flatMap(name => Array.isArray(groups[name]) ? groups[name] : []);
  const scoped = {
    S08: ["build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/provider_docs_audit.json"],
    S09: ["build/config/media_flow_selection.json"],
    S10: ["build/config/media_flow_selection.json"],
    S11: ["build/config/media_flow_selection.json", "build/config/media_review_policy.json"],
    S12: ["build/config/media_flow_selection.json", "build/config/documentary_sourcing_policy.json", "build/config/provider_registry.json", "build/config/provider_contracts.json", "build/config/free_first_routing.json"],
    S13: ["build/config/media_flow_selection.json", "build/config/documentary_sourcing_policy.json", "build/config/media_review_policy.json"],
    S14: ["build/config/media_flow_selection.json", "build/config/media_review_policy.json"],
    S15: ["build/config/media_flow_selection.json", "build/config/documentary_sourcing_policy.json", "build/config/media_review_policy.json", "build/config/provider_registry.json", "build/config/provider_contracts.json"],
    S16: ["build/config/media_review_policy.json"],
    S17: ["build/config/codex_image_routing.json"],
    S19: ["build/config/music_scoring_policy.json"],
    S20: ["build/config/ambience_policy.json", "build/config/audio_event_policy.json"],
    S21: ["build/config/storyboard_intelligence.json"],
  };
  return [...new Set([...files, ...(scoped[stageId] || [])])].sort();
}

function packageCommand(root, engineRoot, name) {
  for (const base of [root, engineRoot]) {
    const pkg = readJson(path.join(base, "package.json"));
    if (typeof pkg?.scripts?.[name] === "string") return pkg.scripts[name];
  }
  return null;
}

function packageEntryFiles(command = "") {
  return [...new Set(String(command).match(/(?:build|engine|scripts)\/[A-Za-z0-9_./-]+\.(?:mjs|cjs|js)/g) || [])];
}

function moduleClosure(engineRoot, entries) {
  const pending = [...entries], found = new Set();
  while (pending.length) {
    const relative = pending.pop().replaceAll("\\", "/").replace(/^\.\//, "");
    if (found.has(relative)) continue;
    const file = safeFile(engineRoot, relative);
    if (!file || !fs.statSync(file).isFile()) continue;
    found.add(relative);
    const source = fs.readFileSync(file, "utf8");
    const references = /(?:\bimport\s*(?:[^'";]*?\sfrom\s*)?|\bexport\s+[^'";]*?\sfrom\s*|\bimport\s*\(\s*)["']([^"']+)["']/g;
    for (const match of source.matchAll(references)) {
      if (!match[1]?.startsWith(".")) continue;
      const base = path.posix.normalize(path.posix.join(path.posix.dirname(relative), match[1]));
      const candidates = path.posix.extname(base) ? [base] : [`${base}.mjs`, `${base}.js`, `${base}.cjs`, `${base}/index.mjs`];
      const resolved = candidates.find(candidate => fs.existsSync(path.join(engineRoot, candidate)));
      if (resolved) pending.push(resolved);
    }
  }
  return [...found].sort();
}

function declaredInputPaths(stageRow, step, episode) {
  const paths = [];
  for (const input of step?.inputs || []) paths.push(String(input));
  for (const required of stageRow?.requires || []) {
    const id = String(required).split(":", 1)[0];
    const dependency = /^S\d{2}$/.test(id) ? stageRow._mapStages?.find(row => row.id === id) : null;
    for (const evidence of dependency?.evidence || []) paths.push(String(evidence));
  }
  return [...new Set(paths.map(value => value.replaceAll("EP###", episode || "EP###")))]
    .filter(value => !value.includes("{") && !value.includes("}"))
    .filter(value => !path.isAbsolute(value) && !value.includes(":") && !value.split(/[\\/]/).includes(".."));
}

/** Derive the current stage-scoped identity used by work-order and stage-journal reuse. */
export function currentStageReuseIdentity({
  root = process.cwd(),
  episode = "",
  stage,
  stepId = null,
  outputFiles = [],
  inputFiles = [],
  inputs = {},
  extraConfigFiles = [],
} = {}) {
  const projectRoot = path.resolve(root);
  let engineRoot = resolveEngineRoot(projectRoot);
  if (!fs.existsSync(path.join(engineRoot, "build/tools/lib/reuse_identity.mjs"))) engineRoot = MODULE_ROOT;
  const map = readJson(path.join(projectRoot, "production/EXECUTION_MAP.json")) || readJson(path.join(engineRoot, "production/EXECUTION_MAP.json")) || {};
  const stageRow = (map.stages || []).find(row => [row.id, row.name, row.stageRunnerName].some(value => value && String(value) === String(stage))) || null;
  const stageId = stageRow?.id || String(stage || "unknown-stage");
  const workflow = [...(stageRow?.persistentSupervisor?.workflow || []), ...(stageRow?.outerSupervisor?.workflow || [])];
  const selectedStep = stepId ? workflow.find(row => String(row.id) === String(stepId)) || null : null;
  const steps = selectedStep ? [selectedStep] : workflow;
  const commands = Object.fromEntries([...new Set(steps.map(row => row.packageScript).filter(Boolean))].sort().map(name => [name, packageCommand(projectRoot, engineRoot, name)]));
  const routeFiles = [];
  if (steps.some(row => /author|review|worker/i.test(`${row.kind || ""} ${row.owner || ""}`))) routeFiles.push("build/config/worker_orchestration.json", "build/config/llm_routing.json");
  if (steps.some(row => /provider|remote/i.test(String(row.kind || ""))) || ["S08", "S12", "S14", "S15"].includes(stageId)) routeFiles.push("build/config/provider_registry.json", "build/config/provider_contracts.json");
  const entries = [
    "build/tools/lib/reuse_identity.mjs",
    "build/tools/lib/work_orders.mjs",
    "build/tools/lib/autopilot_supervisor.mjs",
    "build/tools/lib/stage_journal.mjs",
    "build/tools/stage_runner.mjs",
    ...Object.values(commands).flatMap(packageEntryFiles),
  ];
  const engineFiles = moduleClosure(engineRoot, entries);
  const selectedContract = stageRow
    ? selectedStep ? {id: stageRow.id, requires: stageRow.requires || [], step: selectedStep, scriptCommand: selectedStep.packageScript ? commands[selectedStep.packageScript] : null}
      : {stage: stageRow, scriptCommand: stageRow.script ? packageCommand(projectRoot, engineRoot, stageRow.script) : null}
    : {stage: stageId, stepId, route: inputs.route || null};
  const configFiles = [...new Set([...stageConfigFiles(map, stageId), ...routeFiles, ...extraConfigFiles])];
  const currentInputs = [...new Set([...declaredInputPaths({...stageRow, _mapStages: map.stages || []}, selectedStep, episode), ...inputFiles])];
  return buildReuseIdentityFromPaths({
    scope: stepId ? `workflow:${stageId}:${stepId}` : `stage:${stageId}`,
    engineRoot,
    projectRoot,
    engineFiles,
    routeRevision: selectedContract,
    configFiles,
    inputFiles: currentInputs,
    outputFiles,
    inputs: {episode: String(episode || "").toUpperCase(), ...inputs},
  });
}

export function reuseIdentityStatus(stored, current, {scope = null} = {}) {
  const invalid = reason => ({ok: false, reason, mismatches: [reason]});
  if (!stored || !current || typeof stored !== "object" || typeof current !== "object" || Array.isArray(stored) || Array.isArray(current)) return invalid("reuse-identity-missing");
  if (stored.schemaVersion !== 1 || current.schemaVersion !== 1) return invalid("reuse-identity-schema");
  if (scope && (stored.scope !== scope || current.scope !== scope)) return invalid("reuse-identity-scope");
  const storedBody = {...stored}, currentBody = {...current};
  delete storedBody.identitySha256;
  delete currentBody.identitySha256;
  if (!SHA256.test(String(stored.identitySha256 || "")) || reuseValueHash(storedBody) !== stored.identitySha256) return invalid("reuse-identity-stored-hash");
  if (!SHA256.test(String(current.identitySha256 || "")) || reuseValueHash(currentBody) !== current.identitySha256) return invalid("reuse-identity-current-hash");
  if (stored.identitySha256 === current.identitySha256 && canonicalReuseJson(storedBody) === canonicalReuseJson(currentBody)) return {ok: true, reason: "reuse-identity-current", mismatches: []};
  const mismatches = Object.keys({...storedBody, ...currentBody}).filter(key => canonicalReuseJson(storedBody[key]) !== canonicalReuseJson(currentBody[key])).sort();
  return {ok: false, reason: "reuse-identity-changed", mismatches};
}

export function isReuseIdentityCurrent(stored, current, options = {}) {
  return reuseIdentityStatus(stored, current, options).ok;
}
