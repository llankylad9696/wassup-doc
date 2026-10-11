import crypto from "node:crypto";
import {computeS12ReuseIdentity} from "./s12_reuse_identity.mjs";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {GATE_FILES} from "./gate_integrity.mjs";
import {engineTreeEntries} from "./engine_tree.mjs";
import {RESEARCH_PLACEHOLDERS, resolveResearchPlaceholder} from "./channel_research.mjs";
import {jobDirectoryForEpisode, jobStructureFile} from "./job_store.mjs";
import {buildReuseIdentity, reuseValueHash} from "./reuse_identity.mjs";
import {validate as validateSchema} from "./schema_check.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");

export function sha256Text(text) {
  if (typeof text !== "string") throw new TypeError("sha256Text expects a string");
  return sha256(text);
}

function stableNarrationValue(value) {
  if (Array.isArray(value)) return `[${value.map(stableNarrationValue).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableNarrationValue(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

/** Fingerprint the retained S05 audio, transcript, chapter boundaries, episode, engine, and schema. */
export function buildNarrationAlignmentInputFingerprint({audio, transcript, chapters = [], episodeId, engineCommit} = {}) {
  if (!audio || typeof audio !== "object" || Array.isArray(audio) || !/^[a-f0-9]{64}$/i.test(String(audio.sha256 || "")))
    throw new Error("audio.sha256 must be a SHA-256 hash");
  if (!transcript || typeof transcript !== "object" || Array.isArray(transcript)) throw new Error("transcript must be an object");
  if (!Array.isArray(chapters)) throw new Error("chapters must be an array");
  const episode = String(episodeId || "").trim().toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("episodeId must match EP###");
  const commit = String(engineCommit || "").trim().toLowerCase();
  if (!/^[a-f0-9]{40,64}$/.test(commit)) throw new Error("engineCommit must be a commit hash");
  const identity = {
    audioSha256: audio.sha256.toLowerCase(),
    transcriptSha256: sha256(stableNarrationValue(transcript)),
    chaptersSha256: sha256(stableNarrationValue(chapters)),
    episodeId: episode,
    engineCommit: commit,
    schemaVersion: "1.0.0",
  };
  return sha256(stableNarrationValue(identity));
}

export async function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

export function canonicalizeBaselineReport(reportText) {
  if (typeof reportText !== "string") throw new TypeError("reportText must be a string");
  const matches = [...reportText.matchAll(/^(baselineReportHash:[ \t]*)([0-9a-f]{64})(?=[ \t]*\r?$)/gm)];
  if (matches.length !== 1) throw new Error("report must contain exactly one valid baselineReportHash field");
  const match = matches[0];
  const digestStart = match.index + match[1].length;
  return reportText.slice(0, digestStart) + "0".repeat(64) + reportText.slice(digestStart + match[2].length);
}

export function computeCanonicalReportHash(reportText) {
  return sha256(canonicalizeBaselineReport(reportText));
}
const slash = value => String(value || "").replaceAll("\\", "/");

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return null; }
}

function hashFile(file) {
  const descriptor = fs.openSync(file, "r");
  const hash = crypto.createHash("sha256");
  const buffer = Buffer.allocUnsafe(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(descriptor, buffer, 0, buffer.length, null)) > 0)
      hash.update(buffer.subarray(0, count));
  } finally {
    fs.closeSync(descriptor);
  }
  return hash.digest("hex");
}

function treeDigest(directory) {
  const rows = [];
  const visit = (current, relative = "") => {
    for (const entry of fs.readdirSync(current, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(current, entry.name);
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      const stat = fs.lstatSync(absolute);
      if (stat.isSymbolicLink()) rows.push([child, `link:${fs.readlinkSync(absolute)}`]);
      else if (stat.isDirectory()) visit(absolute, child);
      else if (stat.isFile()) rows.push([child, hashFile(absolute)]);
      else rows.push([child, `other:${stat.mode}:${stat.size}`]);
    }
  };
  visit(directory);
  return sha256(JSON.stringify(rows));
}

function containedPath(root, relative) {
  const absolute = path.resolve(root, relative);
  const rootPath = path.resolve(root);
  return absolute === rootPath || absolute.startsWith(`${rootPath}${path.sep}`) ? absolute : null;
}

function pathDigest(root, relative) {
  const absolute = containedPath(root, relative);
  if (!absolute) return "unsafe-path";
  if (!fs.existsSync(absolute)) return null;
  const stat = fs.lstatSync(absolute);
  if (stat.isSymbolicLink()) return sha256(`link:${fs.readlinkSync(absolute)}`);
  if (stat.isFile()) return hashFile(absolute);
  if (stat.isDirectory()) return treeDigest(absolute);
  return sha256(`other:${stat.mode}:${stat.size}`);
}

function slug(value) {
  return String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

function projectPath(root, value, episode) {
  if (typeof value !== "string" || !value.trim()) return null;
  const resolved = value.trim().replaceAll("EP###", episode || "");
  const absolute = path.isAbsolute(resolved) ? path.resolve(resolved) : path.resolve(root, resolved);
  const relative = path.relative(path.resolve(root), absolute);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return slash(relative);
}

function collectStagePaths(map, stageId, episode, projectRoot) {
  const stages = Array.isArray(map?.stages) ? map.stages : [];
  const byId = new Map(stages.filter(row => typeof row?.id === "string").map(row => [row.id, row]));
  const paths = new Set();
  const add = value => {
    const relative = projectPath(projectRoot, typeof value === "object" ? value?.path : value, episode);
    if (relative) paths.add(relative);
  };
  const addInput = value => {
    if (value === "{channelProfile.research.structureFile}") {
      const local = `scripts/${episode}/structure.json`;
      if (fs.existsSync(path.join(projectRoot, local))) add(local);
      else {
        try {
          const reservation = readJson(path.join(projectRoot, "production", "reservations", episode, "reservation.json")), jobDirectory = jobDirectoryForEpisode(projectRoot, episode, reservation.jobId), job = readJson(path.join(jobDirectory, "job.json")), declared = job.state?.pendingRevision?.inputs?.structure || job.inputs?.structure;
          const pending = job.state?.pendingRevision?.inputs?.structure;
          const structure = jobStructureFile(projectRoot, episode, reservation.jobId, {revision:typeof pending==="string"?job.state.pendingRevision.revision:null,relativePath:declared});
          if (structure) add(slash(path.relative(projectRoot, structure)));
        } catch {}
      }
    } else if (Object.hasOwn(RESEARCH_PLACEHOLDERS, value)) {
      try { add(resolveResearchPlaceholder(projectRoot, value, episode)); } catch {}
    } else add(value);
  };
  const addStageInputs = stage => {
    for (const value of stage?.inputs || []) addInput(value);
    for (const value of stage?.evidenceDependencies || []) add(value);
    for (const workflow of [stage?.persistentSupervisor?.workflow, stage?.outerSupervisor?.workflow])
      for (const step of workflow || []) {
        for (const value of step?.inputs || []) addInput(value);
        for (const value of step?.optionalInputs || []) add(value);
      }
  };
  const visited = new Set();
  const visitDependency = id => {
    const dependencyId = String(id || "").match(/^S\d{2}/)?.[0];
    if (!dependencyId || visited.has(dependencyId)) return;
    visited.add(dependencyId);
    const dependency = byId.get(dependencyId);
    if (!dependency) return;
    const stageFiveAudioOnly = stageId === "S05" && dependencyId === "S04";
    if (!stageFiveAudioOnly) {
      for (const evidence of dependency.evidence || []) add(evidence);
      addStageInputs(dependency);
    }
    for (const required of dependency.requires || []) visitDependency(required);
  };

  const stage = byId.get(stageId);
  if (stage) {
    addStageInputs(stage);
    if (stageId === "S05") add("assets/TH_Converted.mp3");
    for (const required of stage.requires || []) visitDependency(required);
  }

  const fingerprintSpec = map?.failureInputFingerprint || {};
  const groups = fingerprintSpec.channelConfigGroups || {};
  const groupNames = new Set([
    ...(fingerprintSpec.defaultChannelConfigGroups || []),
    ...(fingerprintSpec.channelConfigGroupsByStage?.[stageId] || []),
  ]);
  for (const name of groupNames)
    for (const value of groups[name] || []) add(value);
  for (const value of fingerprintSpec.channelConfigPathsByStage?.[stageId] || []) add(value);

  if ((fingerprintSpec.channelStandardsStages || []).includes(stageId)) {
    const profile = readJson(path.join(projectRoot, "build", "intelligence", "channel_profile.json")) || {};
    const configured = profile.channel_standards_file || profile.channelStandardsFile;
    const channelId = slug(profile.channel_id || profile.channel_slug || profile.slug);
    const pattern = fingerprintSpec.channelStandardsPathPattern || "research/channels/{channel_id}/channel_standards.json";
    const standardsPath = configured || (channelId ? pattern.replaceAll("{channel_id}", channelId) : null);
    add(standardsPath);
  }

  return [...paths].sort((a, b) => a.localeCompare(b));
}

function gitHead(root) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {cwd: root, encoding: "utf8", windowsHide: true, shell: false});
  return result.status === 0 ? String(result.stdout || "").trim() || null : null;
}

function engineRootFor(projectRoot) {
  const pointer = readJson(path.join(projectRoot, "build", "channel_project.json"));
  return pointer?.schemaVersion === 1 && typeof pointer.engineRoot === "string" && pointer.engineRoot.trim()
    ? path.resolve(projectRoot, pointer.engineRoot)
    : projectRoot;
}

export function computeStageInputFingerprint({root, episode, stage, gitHead: fallbackGitHead = null} = {}) {
  const projectRoot = path.resolve(root || process.cwd());
  const engineRoot = engineRootFor(projectRoot);
  const mapPath = path.join(engineRoot, "production", "EXECUTION_MAP.json");
  const map = readJson(mapPath) || {};
  const stageId = typeof stage === "string" ? stage : stage?.id;
  const declaredInputPaths = collectStagePaths(map, stageId, episode, projectRoot);
  const files = {};
  for (const relative of declaredInputPaths) files[relative] = pathDigest(projectRoot, relative);

  const commit = gitHead(engineRoot) || fallbackGitHead || null;
  files["@engine/commit"] = commit;
  files["@engine/production/EXECUTION_MAP.json"] = pathDigest(engineRoot, "production/EXECUTION_MAP.json");
  files["@engine/build/gate_manifest.json"] = pathDigest(engineRoot, "build/gate_manifest.json");
  if (stageId === "S12") {
    files["@engine/s12-output-identity"] = computeS12ReuseIdentity(engineRoot);
  }
  for (const relative of GATE_FILES) {
    // The flow selector only changes the S09 sourcing route. Earlier episode evidence
    // remains valid across route adoption and is deliberately retained on Video 1.
    if (relative === "build/config/media_flow_selection.json" && Number(String(stageId || "").slice(1)) < 9) continue;
    files[`@engine/${slash(relative)}`] = pathDigest(engineRoot, relative);
  }

  const normalizedFiles = Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b)));
  if (stageId === "S15") {
    // Review-policy repairs can touch non-gate engine files. Bind S15's retry identity to
    // the complete tracked engine working tree so an adopted fix counts even when channel HEAD
    // is unchanged; other stages retain their existing focused input surface.
    try {
      const engineRows = engineTreeEntries(engineRoot).map(entry => [entry.path, entry.mode, pathDigest(engineRoot, entry.path)]);
      normalizedFiles["@engine/tree"] = sha256(JSON.stringify(engineRows));
    } catch {
      normalizedFiles["@engine/tree"] = "unavailable";
    }
  }
  const engineFileHashes = Object.fromEntries(Object.entries(normalizedFiles).filter(([relative]) => relative.startsWith("@engine/") && !relative.startsWith("@engine/build/config/")));
  for (const [relative, value] of Object.entries(engineFileHashes))
    if (value !== null && !/^[a-f0-9]{64}$/i.test(String(value || ""))) engineFileHashes[relative] = reuseValueHash(value);
  const configHashes = Object.fromEntries(Object.entries(normalizedFiles).filter(([relative]) => relative.startsWith("@engine/build/config/")).map(([relative, hash]) => [relative.slice("@engine/".length), hash]));
  const inputHashes = Object.fromEntries(Object.entries(normalizedFiles).filter(([relative]) => !relative.startsWith("@engine/")));
  const reuseIdentity = buildReuseIdentity({
    scope: `stage:${stageId || "unknown"}`,
    engineFileHashes,
    routeRevision: {stage: stageId || null, executionMapSha256: normalizedFiles["@engine/production/EXECUTION_MAP.json"] || null},
    configHashes,
    inputHashes,
  });
  return {
    schemaVersion: 1,
    stage: stageId || null,
    episode: episode || null,
    sha256: reuseIdentity.identitySha256,
    files: normalizedFiles,
    declaredInputPaths,
    reuseIdentity,
  };
}

export function changedFingerprintPaths(previous, current) {
  if (!previous?.files || typeof previous.files !== "object" || !current?.files || typeof current.files !== "object") return [];
  const paths = new Set([...Object.keys(previous.files), ...Object.keys(current.files)]);
  return [...paths].filter(relative => previous.files[relative] !== current.files[relative]).sort((a, b) => a.localeCompare(b));
}

export function lastCommittedChangeAt(root, relative) {
  const result = spawnSync("git", ["log", "-1", "--format=%cI", "--", relative], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
  });
  if (result.status !== 0) return null;
  const value = Date.parse(String(result.stdout || "").trim());
  return Number.isFinite(value) ? value : null;
}

// Full historical reconstruction is unavailable when required episode evidence is generated
// outside Git. Legacy failures therefore use the contract's one-retry fallback: a declared
// input/config path must have a committed change later than the failure timestamp.
export function committedInputChangesAfterFailure({root, inputPaths = [], recordedAt, getLastCommittedChangeAt = lastCommittedChangeAt} = {}) {
  const failureAt = Date.parse(recordedAt || "");
  if (!Number.isFinite(failureAt)) return [];
  return [...new Set(inputPaths)].filter(relative => {
    const changedAt = getLastCommittedChangeAt(root, relative);
    const timestamp = changedAt instanceof Date ? changedAt.getTime() : typeof changedAt === "number" ? changedAt : Date.parse(changedAt || "");
    return Number.isFinite(timestamp) && timestamp > failureAt;
  }).sort((a, b) => a.localeCompare(b));
}

let runConfigSchemaCache;
const RUN_CONFIG_EFFORTS = new Set(["medium", "high"]);

function runConfigSchema() {
  if (!runConfigSchemaCache)
    runConfigSchemaCache = JSON.parse(fs.readFileSync(new URL("../../schemas/RunConfigV1.schema.json", import.meta.url), "utf8"));
  return runConfigSchemaCache;
}

function runConfigIdentity(input) {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw new TypeError("RunConfigV1 input must be an object");
  if (!RUN_CONFIG_EFFORTS.has(input.reasoningEffort))
    throw new TypeError('RunConfigV1 reasoningEffort must be "medium" or "high"');
  return {
    episodeId: input.episodeId,
    channelId: input.channelId,
    engineCommit: input.engineCommit,
    adoptedEngineTreeHash: input.adoptedEngineTreeHash,
    profileHash: input.profileHash,
    policyHash: input.policyHash,
    capabilitySnapshotHash: input.capabilitySnapshotHash,
    deliveryProfileHash: input.deliveryProfileHash,
    providerContractHashes: input.providerContractHashes,
    inputHashes: input.inputHashes,
    reasoningEffort: input.reasoningEffort,
  };
}

/** Serialize JSON-compatible values with stable object-key ordering. */
export function canonicalizeForHash(value) {
  const ancestors = new WeakSet();

  const visit = current => {
    if (current === null) return "null";
    if (typeof current === "string" || typeof current === "boolean") return JSON.stringify(current);
    if (typeof current === "number") {
      if (!Number.isFinite(current)) throw new TypeError("Cannot canonicalize a non-finite number");
      return JSON.stringify(current);
    }
    if (typeof current !== "object")
      throw new TypeError(`Cannot canonicalize unsupported ${typeof current} value`);
    if (ancestors.has(current)) throw new TypeError("Cannot canonicalize a cyclic value");

    ancestors.add(current);
    try {
      if (Array.isArray(current)) {
        const keys = Reflect.ownKeys(current);
        if (keys.some(key => typeof key === "symbol" || (key !== "length" &&
            (!/^(0|[1-9][0-9]*)$/.test(key) || !Number.isSafeInteger(Number(key)) || Number(key) >= current.length))))
          throw new TypeError("Cannot canonicalize an array with non-index properties");
        const values = [];
        for (let index = 0; index < current.length; index += 1) {
          const descriptor = Object.getOwnPropertyDescriptor(current, String(index));
          if (!descriptor || !descriptor.enumerable || !Object.hasOwn(descriptor, "value"))
            throw new TypeError("Cannot canonicalize an array with a hole or accessor");
          values.push(visit(descriptor.value));
        }
        return `[${values.join(",")}]`;
      }

      const prototype = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null)
        throw new TypeError("Cannot canonicalize a non-plain object");
      const keys = Reflect.ownKeys(current);
      if (keys.some(key => typeof key === "symbol"))
        throw new TypeError("Cannot canonicalize an object with symbol keys");
      const entries = keys.map(key => {
        const descriptor = Object.getOwnPropertyDescriptor(current, key);
        if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value"))
          throw new TypeError("Cannot canonicalize a non-enumerable property or accessor");
        return [key, descriptor.value];
      }).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0);
      return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${visit(item)}`).join(",")}}`;
    } finally {
      ancestors.delete(current);
    }
  };

  return visit(value);
}

/** Return a self-describing SHA-256 digest for text or the exact bytes of a Uint8Array. */
export function sha256Hex(value) {
  if (typeof value !== "string" && !(value instanceof Uint8Array))
    throw new TypeError("sha256Hex expects a string or Uint8Array");
  return `sha256:${sha256(value)}`;
}

/** Compute a run identity from every RunConfig identity field except runId itself. */
export function computeRunId(input) {
  const identity = runConfigIdentity(input);
  const digest = sha256Hex(canonicalizeForHash(identity)).slice("sha256:".length);
  return `run-v1-${digest}`;
}

/** Create and schema-check a deterministic RunConfigV1 document. */
export function createRunConfig(input) {
  const identity = runConfigIdentity(input);
  const value = {
    schemaVersion: "RunConfigV1",
    runId: `run-v1-${sha256Hex(canonicalizeForHash(identity)).slice("sha256:".length)}`,
    ...identity,
  };
  const errors = validateSchema(value, runConfigSchema());
  if (errors.length) throw new TypeError(`RunConfigV1 failed schema validation: ${errors.join("; ")}`);
  return value;
}

// Content identity of a P-stage receipt: stage id + output role/sha256 pairs only. Shared by p_stage_runtime and the
// retry store so a rerun with identical outputs (new attempt ids/timestamps) never changes downstream identity.
export function pStageReceiptContentIdentity(receipt) {
  if (!receipt || !/^P(?:0[0-9]|1[0-3])$/.test(receipt.stageId) ||
      !Array.isArray(receipt.outputs) || !receipt.outputs.length)
    throw new TypeError("stage content identity requires a stage and nonempty outputs");
  const roles = new Set();
  const outputs = receipt.outputs.map(row => {
    if (!row || typeof row.role !== "string" || !row.role.trim() || roles.has(row.role) ||
        typeof row.sha256 !== "string" || !/^sha256:[0-9a-f]{64}$/.test(row.sha256))
      throw new TypeError("stage content identity has invalid or duplicate output roles/hashes");
    roles.add(row.role);
    return {role: row.role, sha256: row.sha256};
  }).sort((a, b) => a.role < b.role ? -1 : a.role > b.role ? 1 : 0);
  return sha256Hex(canonicalizeForHash({stageId: receipt.stageId, outputs}));
}
