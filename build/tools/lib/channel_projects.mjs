import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

export const CHANNEL_REGISTRY_SCHEMA_VERSION = 1;

const text = value => String(value ?? "").trim();

export function normalizeSlug(value) {
  const slug = text(value).toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error(`channel slug must match [a-z0-9]+(-[a-z0-9]+)*: ${JSON.stringify(value)}`);
  return slug;
}

export function registryPathForEngine(engineRoot) {
  return path.join(path.dirname(path.resolve(engineRoot)), "channels", "registry.json");
}

function safeJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return fallback; }
}

export function readRegistry(engineRoot) {
  const file = registryPathForEngine(engineRoot);
  if (!fs.existsSync(file)) return { schemaVersion: CHANNEL_REGISTRY_SCHEMA_VERSION, channels: {}, file };
  const value = safeJson(file);
  if (!value || value.schemaVersion !== CHANNEL_REGISTRY_SCHEMA_VERSION || !value.channels || typeof value.channels !== "object" || Array.isArray(value.channels)) {
    throw new Error(`channel registry is missing or invalid: ${file}`);
  }
  return { ...value, file };
}

export function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temp, file);
}

export function writeRegistry(engineRoot, registry) {
  const file = registryPathForEngine(engineRoot);
  const next = {
    schemaVersion: CHANNEL_REGISTRY_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    engine: registry.engine || null,
    channels: registry.channels || {},
  };
  writeJsonAtomic(file, next);
  return file;
}

export function git(cwd, args, { allowFailure = false } = {}) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", shell: false, windowsHide: true, maxBuffer: 256 * 1024 * 1024 });
  const stdout = String(result.stdout || "").trim();
  const stderr = String(result.stderr || "").trim();
  if (!allowFailure && (result.error || result.status !== 0)) {
    throw new Error(`git ${args.join(" ")} failed${result.error ? `: ${result.error.message}` : ` (exit ${result.status})`}${stderr ? `: ${stderr}` : ""}`);
  }
  return { status: result.status, stdout, stderr, error: result.error || null };
}

export function gitValue(cwd, args) {
  return git(cwd, args).stdout;
}

export function gitHead(root) {
  return gitValue(root, ["rev-parse", "HEAD"]);
}

export function gitBranch(root) {
  return gitValue(root, ["branch", "--show-current"]);
}

export function gitClean(root) {
  return gitValue(root, ["status", "--porcelain", "--untracked-files=all"]) === "";
}

export function gitStatus(root) {
  return gitValue(root, ["status", "--porcelain", "--untracked-files=all"]);
}

export function resolveBranch(root, branch) {
  const value = text(branch);
  if (!value || value.startsWith("-") || value.includes("..") || value.includes("\\")) throw new Error(`invalid Git branch: ${JSON.stringify(branch)}`);
  return gitValue(root, ["rev-parse", "--verify", `${value}^{commit}`]);
}

export function branchDivergence(root, channelRef, engineRef) {
  const result = git(root, ["rev-list", "--left-right", "--count", `${channelRef}...${engineRef}`]);
  if (result.status !== 0) return { ok: false, reason: result.stderr || "cannot compare branch histories", channelAhead: null, engineAhead: null };
  const [channelAhead, engineAhead] = result.stdout.split(/\s+/).map(value => Number(value));
  return { ok: true, channelAhead, engineAhead, upToDate: channelAhead === 0 && engineAhead === 0 };
}

export function channelBySlug(registry, slug) {
  const key = normalizeSlug(slug);
  const row = registry.channels[key];
  if (!row) throw new Error(`channel ${key} is not registered in ${registry.file}`);
  return row;
}

function readStageJournal(root) {
  const file = path.join(root, "build", "stage_journal.json");
  if (!fs.existsSync(file)) return { status: "idle", episode: null, stage: null, reason: "no stage journal" };
  try {
    const journal = JSON.parse(fs.readFileSync(file, "utf8"));
    const active = Object.values(journal.active || {});
    const last = journal.lastCompleted || null;
    return {
      status: active.length ? "active" : last ? "idle" : "idle",
      episode: journal.episode || last?.episode || null,
      stage: active[0]?.stage || last?.stage || null,
      lastCompleted: last ? { stage: last.stage || null, status: last.status || "completed", completedAt: last.completedAt || last.updatedAt || null } : null,
      active: active.map(item => ({ stage: item.stage || null, status: item.status || null, episode: item.episode || null })),
    };
  } catch (error) {
    return { status: "invalid", episode: null, stage: null, reason: `stage journal unreadable: ${error.message}` };
  }
}

function readJobs(root) {
  const jobsRoot = path.join(root, "production", "jobs");
  if (!fs.existsSync(jobsRoot)) return [];
  const jobs = [];
  for (const entry of fs.readdirSync(jobsRoot, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    const file = path.join(jobsRoot, entry.name, "job.json");
    if (!fs.existsSync(file)) continue;
    try {
      const job = JSON.parse(fs.readFileSync(file, "utf8"));
      jobs.push({ jobId: job.jobId || entry.name, episode: job.episode || null, status: job.state?.status || job.status || "unknown" });
    } catch (error) {
      jobs.push({ jobId: entry.name, episode: null, status: "invalid", reason: error.message });
    }
  }
  return jobs;
}

export function episodeStatus(root) {
  const journal = readStageJournal(root);
  const jobs = readJobs(root);
  const activeJob = jobs.find(job => /^(running|claimed|active|in-progress|in_progress)$/i.test(String(job.status)));
  return {
    ...journal,
    jobs: jobs.slice(0, 20),
    lastEpisode: activeJob?.episode || journal.episode || journal.lastCompleted?.episode || null,
  };
}

export function channelStatus({ engineRoot, row, engineBranch }) {
  const root = path.resolve(row.root || row.dir || "");
  const result = {
    slug: row.slug,
    name: row.name,
    root,
    branch: row.branch,
    registeredAt: row.registeredAt || null,
    exists: fs.existsSync(root),
    clean: null,
    channelHead: null,
    engineBranch,
    engineHead: null,
    divergence: null,
    pendingEngineUpdates: null,
    episode: null,
    error: null,
  };
  try {
    result.engineHead = resolveBranch(engineRoot, engineBranch);
    if (!result.exists) { result.error = "channel worktree is missing"; return result; }
    result.channelHead = gitHead(root);
    result.branch = gitBranch(root) || row.branch;
    result.clean = gitClean(root);
    result.divergence = branchDivergence(engineRoot, result.channelHead, result.engineHead);
    result.pendingEngineUpdates = result.divergence.ok ? result.divergence.engineAhead : null;
    result.episode = episodeStatus(root);
  } catch (error) {
    result.error = error.message;
  }
  return result;
}

