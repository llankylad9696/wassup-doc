import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const HISTORY_SOURCING_INVALIDATION = Object.freeze({
  version: 1,
  operation: "s12-s15-sourcing-invalidation-v1",
  stages: Object.freeze(["S12", "S13", "S14", "S15"]),
});
const S12_RESUMABLE_CHECKPOINTS = Object.freeze([
  "assets/history/_review/candidate_checkpoint.json",
  "assets/history/_review/pool_candidate_checkpoint.json",
]);

const slash = value => String(value).replaceAll("\\", "/");
const digest = value => crypto.createHash("sha256").update(value).digest("hex");
const canonical = value => {
  if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
  if (!value || typeof value !== "object") return JSON.stringify(value);
  return "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}";
};
const inside = (root, target) => target === root || target.startsWith(root + path.sep);
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));

function assertNoSymlinkAncestors(root, target) {
  const base = path.resolve(root), resolved = path.resolve(target);
  if (!inside(base, resolved)) throw new Error("path escapes the channel root");
  let current = base;
  for (const part of path.relative(base, resolved).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) throw new Error("symbolic link in path: " + slash(path.relative(base, current)));
    } catch (error) {
      if (error.code === "ENOENT") break;
      throw error;
    }
  }
}

function assertSafeRelative(relative) {
  const normalized = slash(relative);
  if (!normalized.startsWith("assets/history/_review/") ||
      normalized.split("/").some(part => !part || part === "." || part === "..") ||
      path.posix.isAbsolute(normalized)) {
    throw new Error("unsupported S12-S15 evidence path: " + normalized);
  }
  return normalized;
}

function safeTarget(root, relative) {
  const normalized = assertSafeRelative(relative);
  const base = path.resolve(root), target = path.resolve(base, ...normalized.split("/"));
  if (!inside(base, target) || target === base) throw new Error("evidence path escapes the channel root");
  assertNoSymlinkAncestors(base, target);
  return target;
}

function snapshot(target) {
  let stat;
  try { stat = fs.lstatSync(target); }
  catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (stat.isSymbolicLink()) throw new Error("symbolic link refused in sourcing evidence: " + target);
  if (stat.isFile()) return {kind: "file", bytes: stat.size, fileCount: 1, sha256: digest(fs.readFileSync(target))};
  if (!stat.isDirectory()) throw new Error("unsupported filesystem object in sourcing evidence: " + target);
  const files = [];
  const walk = (directory, relative = "") => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const child = path.join(directory, entry.name), childRelative = relative ? relative + "/" + entry.name : entry.name;
      if (entry.isSymbolicLink()) throw new Error("symbolic link refused in sourcing evidence: " + slash(path.relative(target, child)));
      if (entry.isDirectory()) walk(child, childRelative);
      else if (entry.isFile()) {
        const contents = fs.readFileSync(child);
        files.push({path: slash(childRelative), bytes: contents.length, sha256: digest(contents)});
      } else throw new Error("unsupported filesystem object in sourcing evidence: " + slash(path.relative(target, child)));
    }
  };
  walk(target);
  const tree = crypto.createHash("sha256");
  for (const file of files) tree.update(file.path + "\0" + file.sha256 + "\n");
  return {kind: "directory", bytes: files.reduce((sum, file) => sum + file.bytes, 0), fileCount: files.length, sha256: tree.digest("hex")};
}

function stageArtifactPaths(map, episode) {
  const rows = [];
  for (const stageId of HISTORY_SOURCING_INVALIDATION.stages) {
    const stage = map?.stages?.find(row => row.id === stageId);
    if (!stage || !Array.isArray(stage.evidence) || !stage.evidence.length)
      throw new Error("execution map does not declare " + stageId + " evidence");
    const stagePaths = [...stage.evidence];
    if (stage.progress) stagePaths.push(stage.progress);
    for (const template of stagePaths) {
      if (typeof template !== "string" || !template.trim())
        throw new Error("execution map has malformed " + stageId + " evidence");
      const relative = assertSafeRelative(template.replaceAll("EP###", episode));
      const existing = rows.find(row => row.sourcePath === relative);
      if (existing) existing.stages.push(stageId);
      else rows.push({stages: [stageId], sourcePath: relative});
    }
  }
  for (const relative of S12_RESUMABLE_CHECKPOINTS) {
    if (!rows.some(row => row.sourcePath === relative)) rows.push({stages: ["S12"], sourcePath: relative});
  }
  return rows.sort((a, b) => a.sourcePath.localeCompare(b.sourcePath));
}

function terminalJobStatus(status) {
  return ["closed", "complete", "completed", "delivered", "cancelled", "canceled", "aborted", "terminal"].includes(String(status || "").toLowerCase());
}

function activeJob(root, episode) {
  const jobsRoot = path.join(root, "production", "jobs");
  if (!fs.existsSync(jobsRoot)) throw new Error("production/jobs is missing");
  const matches = [];
  for (const entry of fs.readdirSync(jobsRoot, {withFileTypes: true})) {
    if (entry.isSymbolicLink()) throw new Error("symbolic job directories are unsupported");
    if (!entry.isDirectory()) continue;
    const file = path.join(jobsRoot, entry.name, "job.json");
    if (!fs.existsSync(file)) continue;
    let job;
    try { job = readJson(file); } catch { throw new Error("unreadable job manifest: " + slash(path.relative(root, file))); }
    if (String(job.episode || "").toUpperCase() === episode && !terminalJobStatus(job.state?.status))
      matches.push({job, directory: path.dirname(file)});
  }
  if (matches.length !== 1) throw new Error("expected one nonterminal job for " + episode + "; found " + matches.length);
  const {job, directory} = matches[0], state = job.state || {};
  const currentStages = [state.lastProgressStage, state.failure?.stage, state.staleReconciliation?.stage, job.stage]
    .map(value => String(value || "").toUpperCase());
  if (!currentStages.some(value => HISTORY_SOURCING_INVALIDATION.stages.includes(value)))
    throw new Error(episode + " is not currently at S12-S15");
  if (String(state.status || "").toLowerCase() === "claimed")
    throw new Error(episode + " still has a claimed supervisor job");
  return {job, directory};
}

function assertNoActiveOwner(root, episode, map) {
  const journalFile = path.join(root, "build", "stage_journal.json");
  if (!fs.existsSync(journalFile)) throw new Error("stage journal is missing; active ownership cannot be checked");
  let journal;
  try { journal = readJson(journalFile); } catch { throw new Error("stage journal is unreadable; active ownership cannot be checked"); }
  const stageNames = new Set(HISTORY_SOURCING_INVALIDATION.stages.flatMap(id => {
    const stage = map.stages.find(row => row.id === id);
    return [stage.id, stage.name, stage.stageRunnerName].filter(Boolean).map(value => String(value));
  }));
  const ownRunId = String(process.env.STAGE_RUN_ID || "");
  for (const [runId, active] of Object.entries(journal.active || {})) {
    if (runId === ownRunId) continue;
    const stage = String(active.stage || "");
    const sameEpisode = String(active.episode || "").toUpperCase() === episode;
    const unscopedSupervisor = stage === "production-autopilot" && !active.episode;
    if ((sameEpisode || unscopedSupervisor) &&
        (stage === "production-autopilot" || stageNames.has(stage))) {
      throw new Error("active " + stage + " owner prevents S12-S15 invalidation; stop it cleanly and retry");
    }
  }
}

function atomicReceipt(file, value) {
  const temporary = file + "." + process.pid + "." + crypto.randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + "\n", {flag: "wx"});
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.rmSync(temporary, {force: true}); } catch {}
    throw error;
  }
}

export function validateHistorySourcingInvalidationReceipt(root, receiptFile) {
  try {
    const base = path.resolve(root), target = path.resolve(receiptFile);
    if (!inside(base, target)) return false;
    assertNoSymlinkAncestors(base, target);
    const receipt = readJson(target);
    if (!/^EP\d{3,4}$/.test(String(receipt.episode || "")) ||
        !/^[0-9]{14,17}-[a-f0-9-]{36}$/.test(String(receipt.invalidationId || ""))) return false;
    const directory = path.dirname(target);
    const expectedDirectory = path.resolve(base, "build", "runtime", "history_sourcing_invalidations", receipt.episode, receipt.invalidationId);
    if (directory !== expectedDirectory || path.basename(target) !== "receipt.json" ||
        receipt.schemaVersion !== HISTORY_SOURCING_INVALIDATION.version ||
        receipt.operation !== HISTORY_SOURCING_INVALIDATION.operation ||
        JSON.stringify(receipt.invalidatedStages) !== JSON.stringify(HISTORY_SOURCING_INVALIDATION.stages) ||
        receipt.status !== "applied" ||
        typeof receipt.reason !== "string" || !receipt.reason.trim() ||
        receipt.reasonSha256 !== digest(receipt.reason) ||
        !Number.isFinite(Date.parse(receipt.recordedAt)) ||
        !Array.isArray(receipt.artifacts) ||
        receipt.archiveManifestSha256 !== digest(canonical(receipt.artifacts))) return false;
    const body = {...receipt};
    delete body.receiptSha256;
    if (receipt.receiptSha256 !== digest(canonical(body))) return false;
    const archiveBase = path.resolve(directory, "archive"), archivePrefix = slash(path.relative(base, archiveBase)) + "/";
    assertNoSymlinkAncestors(base, archiveBase);
    const seen = new Set();
    for (const item of receipt.artifacts) {
      if (!Array.isArray(item.stages) || !item.stages.length ||
          item.stages.some(stage => !HISTORY_SOURCING_INVALIDATION.stages.includes(stage)) ||
          seen.has(item.sourcePath)) return false;
      seen.add(item.sourcePath);
      assertSafeRelative(item.sourcePath);
      if (item.status === "not-present") {
        if (item.archivePath !== null || item.sha256 !== null) return false;
        continue;
      }
      if (item.status !== "archived" || typeof item.archivePath !== "string" ||
          !item.archivePath.startsWith(archivePrefix)) return false;
      const archived = path.resolve(base, ...item.archivePath.split("/"));
      if (!inside(archiveBase, archived)) return false;
      assertNoSymlinkAncestors(archiveBase, archived);
      const current = snapshot(archived);
      if (!current || current.kind !== item.kind || current.bytes !== item.bytes ||
          current.fileCount !== item.fileCount || current.sha256 !== item.sha256) return false;
    }
    return true;
  } catch { return false; }
}

export function invalidateHistorySourcing({root = process.cwd(), episode, reason, now = () => new Date().toISOString()} = {}) {
  const projectRoot = path.resolve(root);
  const normalizedEpisode = String(episode || "").trim().toUpperCase();
  if (!/^EP\d{3,4}$/.test(normalizedEpisode)) throw new Error("an explicit episode ID is required");
  if (typeof reason !== "string" || !reason.trim()) throw new Error("a nonblank verbatim reason is required");
  const mapFile = path.join(projectRoot, "production", "EXECUTION_MAP.json");
  if (!fs.existsSync(mapFile)) throw new Error("production/EXECUTION_MAP.json is missing");
  let map;
  try { map = readJson(mapFile); } catch { throw new Error("production/EXECUTION_MAP.json is unreadable"); }
  const active = activeJob(projectRoot, normalizedEpisode);
  assertNoActiveOwner(projectRoot, normalizedEpisode, map);
  const artifacts = stageArtifactPaths(map, normalizedEpisode).map(item => {
    const source = safeTarget(projectRoot, item.sourcePath);
    return {...item, source, before: snapshot(source)};
  });
  if (!artifacts.some(item => item.before))
    throw new Error("no current S12-S15 evidence exists to invalidate");

  const recordedAt = now();
  if (!Number.isFinite(Date.parse(recordedAt))) throw new Error("invalidation timestamp is invalid");
  const invalidationId = recordedAt.replace(/[^0-9]/g, "").slice(0, 17) + "-" + crypto.randomUUID();
  const invalidationDirectory = path.join(projectRoot, "build", "runtime", "history_sourcing_invalidations", normalizedEpisode, invalidationId);
  const archiveDirectory = path.join(invalidationDirectory, "archive");
  assertNoSymlinkAncestors(projectRoot, invalidationDirectory);
  if (fs.existsSync(invalidationDirectory)) throw new Error("invalidation receipt destination already exists");
  fs.mkdirSync(archiveDirectory, {recursive: true});
  const moved = [];
  const receiptPath = path.join(invalidationDirectory, "receipt.json");
  try {
    const rows = [];
    for (const item of artifacts) {
      if (!item.before) {
        rows.push({stages: item.stages, sourcePath: item.sourcePath, status: "not-present", archivePath: null, kind: null, bytes: 0, fileCount: 0, sha256: null});
        continue;
      }
      const destination = path.join(archiveDirectory, ...item.sourcePath.split("/"));
      assertNoSymlinkAncestors(projectRoot, destination);
      fs.mkdirSync(path.dirname(destination), {recursive: true});
      if (fs.existsSync(destination)) throw new Error("archive collision for " + item.sourcePath);
      fs.renameSync(item.source, destination);
      moved.push({source: item.source, destination});
      const after = snapshot(destination);
      if (!after || after.kind !== item.before.kind || after.bytes !== item.before.bytes ||
          after.fileCount !== item.before.fileCount || after.sha256 !== item.before.sha256)
        throw new Error("archive verification failed for " + item.sourcePath);
      rows.push({
        stages: item.stages,
        sourcePath: item.sourcePath,
        status: "archived",
        archivePath: slash(path.relative(projectRoot, destination)),
        ...after,
      });
    }
    const body = {
      schemaVersion: HISTORY_SOURCING_INVALIDATION.version,
      operation: HISTORY_SOURCING_INVALIDATION.operation,
      status: "applied",
      invalidationId,
      episode: normalizedEpisode,
      jobId: String(active.job.jobId || ""),
      invalidatedStages: [...HISTORY_SOURCING_INVALIDATION.stages],
      reason,
      reasonSha256: digest(reason),
      recordedAt,
      archiveManifestSha256: digest(canonical(rows)),
      artifacts: rows,
      supervisorPolicy: "reconcile-through-existing-staleness-budget-and-transmission-gates",
    };
    const receipt = {...body, receiptSha256: digest(canonical(body))};
    atomicReceipt(receiptPath, receipt);
    if (!validateHistorySourcingInvalidationReceipt(projectRoot, receiptPath))
      throw new Error("invalidation receipt failed post-write verification");
    return {
      episode: normalizedEpisode,
      invalidatedStages: [...HISTORY_SOURCING_INVALIDATION.stages],
      archivedCount: moved.length,
      receiptPath: slash(path.relative(projectRoot, receiptPath)),
      receiptSha256: receipt.receiptSha256,
    };
  } catch (error) {
    for (const move of [...moved].reverse()) {
      try {
        fs.mkdirSync(path.dirname(move.source), {recursive: true});
        if (!fs.existsSync(move.source)) fs.renameSync(move.destination, move.source);
      } catch {}
    }
    try { fs.rmSync(receiptPath, {force: true}); } catch {}
    throw error;
  }
}
