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
