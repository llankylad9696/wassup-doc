import fs from "node:fs";
import path from "node:path";

// Job-scoped stores (work orders, ledgers) live in the ACTIVE JOB'S directory. New jobs are claimed into
// production/jobs/<jobId>; a legacy job may live under a different folder name, and building
// production/jobs/<jobId> for it created a second, manifest-less folder the supervisor then mistook for
// a broken job. Resolve by manifest jobId: the <jobId> folder when its manifest matches, else the one
// active folder whose job.json names this jobId, else <jobId> (a store for a job not yet claimed).
// `base` selects the job root (production/jobs or production/completed). Every reader that goes from a
// reservation jobId to its job manifest must use this: a raw production/jobs/<jobId> join silently missed
// Video 1's director structure (S06 author step, stage fingerprint, script validator, 2026-09-26).
export function jobStoreDirectory(root, jobId, {base = "production/jobs"} = {}) {
  const jobsRoot = path.join(root, ...String(base).split("/")), direct = path.join(jobsRoot, String(jobId));
  const manifestJobId = dir => { try { return JSON.parse(fs.readFileSync(path.join(dir, "job.json"), "utf8")).jobId; } catch { return undefined; } };
  if (manifestJobId(direct) === jobId) return direct;
  let entries = [];
  try { entries = fs.readdirSync(jobsRoot, {withFileTypes: true}); } catch { return direct; }
  const matches = entries.filter(entry => entry.isDirectory() && entry.name !== String(jobId)).map(entry => path.join(jobsRoot, entry.name)).filter(dir => manifestJobId(dir) === jobId);
  return matches.length === 1 ? matches[0] : direct;
}

export function jobWorkOrderFile(root, jobId) {
  return path.join(jobStoreDirectory(root, jobId), "work_orders.json");
}

export function jobPipelineMigrationDirectory(root, jobId, {base = "production/jobs"} = {}) {
  const directory = jobStoreDirectory(root, jobId, {base});
  const manifest = path.join(directory, "job.json");
  if (!fs.existsSync(manifest)) throw new Error(`job manifest is missing for migration owner ${jobId}`);
  const job = JSON.parse(fs.readFileSync(manifest, "utf8"));
  if (job.jobId !== jobId) throw new Error("job migration owner identity mismatch");
  return path.join(directory, "migrations");
}

export function jobDirectoryForEpisode(root, episode, jobId, {requireMatch = false} = {}) {
  return resolveJobDirectory(root, "production/jobs", episode, jobId, jobStoreDirectory(root, jobId), {requireMatch});
}

export function completedJobDirectoryForEpisode(root, episode, jobId, {requireMatch = false} = {}) {
  return resolveJobDirectory(root, "production/completed", episode, jobId, path.join(root, "production", "completed", String(jobId)), {requireEpisode: false, requireMatch});
}

function resolveJobDirectory(root, relativeRoot, episode, jobId, direct, {requireEpisode = true, requireMatch = false} = {}) {
  const jobsRoot = path.join(root, ...relativeRoot.split("/"));
  const candidates = [direct, ...(() => {
    try { return fs.readdirSync(jobsRoot, {withFileTypes: true}).filter(entry => entry.isDirectory()).map(entry => path.join(jobsRoot, entry.name)); }
    catch { return []; }
  })()];
  const matches = [...new Set(candidates)].filter(directory => {
    try {
      const job = JSON.parse(fs.readFileSync(path.join(directory, "job.json"), "utf8"));
      return job.jobId === jobId && (!requireEpisode || String(job.episode || "").toUpperCase() === String(episode || "").toUpperCase());
    } catch { return false; }
  });
  if (matches.length > 1 && requireEpisode) throw new Error(`more than one job directory claims jobId ${jobId} and episode ${episode}`);
  if (matches.length > 1 && !requireEpisode) {
    const completed = matches.filter(directory => {
      try { return String(JSON.parse(fs.readFileSync(path.join(directory, "job.json"), "utf8")).state?.status || "").toLowerCase() === "completed"; }
      catch { return false; }
    });
    if (completed.length === 1) return completed[0];
    throw new Error(`completed job ${jobId} has ambiguous matching directories`);
  }
  if (!matches.length && requireMatch) throw new Error(`job ${jobId} has no matching directory for episode ${episode}`);
  if (!matches.length && requireEpisode) {
    try {
      const declared = JSON.parse(fs.readFileSync(path.join(direct, "job.json"), "utf8"));
      if (declared.jobId === jobId) throw new Error(`job ${jobId} belongs to episode ${declared.episode || "<unassigned>"}, not ${episode}`);
    } catch (error) {
      if (/^job .* belongs to episode/.test(String(error?.message || ""))) throw error;
    }
  }
  return matches[0] || direct;
}

export function jobStructureFile(root, episode, jobId, {revision = null, relativePath = null} = {}) {
  const directory = jobDirectoryForEpisode(root, episode, jobId, {requireMatch: true});
  const job = JSON.parse(fs.readFileSync(path.join(directory, "job.json"), "utf8"));
  const declared = relativePath || (revision == null
    ? job.inputs?.structure || job.inputs?.structureFile
    : job.state?.pendingRevision?.inputs?.structure || job.inputs?.structure || job.inputs?.structureFile);
  if (typeof declared !== "string" || !declared.trim()) return null;
  const normalized = declared.trim().replaceAll("\\", "/");
  if (path.isAbsolute(normalized) || normalized.includes(":") || normalized.split("/").some(part => !part || part === "." || part === "..")) throw new Error("job structure input must be a safe relative path");
  const revisionDirectory = revision == null ? directory : path.join(directory, "revisions", `r${revision}`);
  const file = path.resolve(revisionDirectory, normalized);
  if (!file.startsWith(`${path.resolve(revisionDirectory)}${path.sep}`) || !fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`job structure declaration is missing or escapes its owner directory: ${normalized}`);
  return file;
}
