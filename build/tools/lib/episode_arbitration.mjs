import fs from "node:fs";
import path from "node:path";
import {completedJobDirectoryForEpisode, jobDirectoryForEpisode} from "./job_store.mjs";

// Every stage, resume, autopilot claim, and artifact lane uses this resolver. A
// unique active job is primary; its reservation and any non-terminal cursor agree.
// Without one, a unique live reservation wins; then a current non-terminal cursor.
// Explicit IDs only select among those authorities. With none, the result is
// idle; production_mode.json and filenames never infer an episode.
const EPISODE = /^EP\d{3}$/i;
const read = file => {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error(`episode arbitration refuses unsafe authority file: ${file}`);
  return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
};
const TERMINAL = new Set(["completed", "cancelled", "retired", "closed"]);

export function assertProductionModeMatchesEpisode(episode, mode) {
  const current = episode ? String(episode).toUpperCase() : null;
  const declared = mode?.episode ? String(mode.episode).toUpperCase() : null;
  if (current && current !== declared) throw new Error(`production mode episode ${declared || "<missing>"} does not match current episode authority ${current}`);
  return {episode: current, modeEpisode: declared};
}

function retired(root, episode) {
  const directory = path.join(root, "production/reservations", episode);
  let reservedJobId = null;
  for (const file of [path.join(directory, "retired.json"), path.join(directory, "reservation.json")]) {
    if (!fs.existsSync(file)) continue;
    const value = read(file);
    if (value.episode && String(value.episode).toUpperCase() !== episode) throw new Error(`episode reservation identity mismatch for ${episode}`);
    if (value.status && TERMINAL.has(String(value.status).toLowerCase())) return true;
    if (value.state && TERMINAL.has(String(value.state).toLowerCase())) return true;
    if (value.retired === true || value.revokedAt) return true;
    if (file.endsWith("reservation.json")) reservedJobId = value.jobId || null;
    if (value.delegationId) {
      const delegation = read(path.join(root, "build/runtime/build_delegation.json"));
      if (delegation.delegationId === value.delegationId && delegation.status === "revoked") return true;
    }
  }
  if (reservedJobId) for (const base of ["production/jobs", "production/completed"]) {
    const directory = base === "production/jobs"
      ? jobDirectoryForEpisode(root, episode, reservedJobId)
      : completedJobDirectoryForEpisode(root, episode, reservedJobId);
    const jobFile = path.join(directory, "job.json");
    if (!fs.existsSync(jobFile)) continue;
    const job = read(jobFile);
    if (String(job.episode || "").toUpperCase() !== episode) throw new Error(`episode ${episode} reservation job identity mismatch`);
    if (TERMINAL.has(String(job?.state?.status || "").toLowerCase())) return true;
  }
  const delegationFile = path.join(root, "build/runtime/build_delegation.json");
  if (fs.existsSync(delegationFile)) {
    const delegation = read(delegationFile);
    if (String(delegation.scope?.episode || "").toUpperCase() === episode && delegation.status === "revoked") return true;
  }
  return false;
}

function activeJobs(root) {
  const jobsRoot = path.join(root, "production/jobs"), rows = [];
  if (!fs.existsSync(jobsRoot)) return rows;
  const rootStat = fs.lstatSync(jobsRoot);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("episode arbitration jobs path is unsafe");
  for (const entry of fs.readdirSync(jobsRoot, {withFileTypes: true})) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const file = path.join(jobsRoot, entry.name, "job.json");
    if (!fs.existsSync(file)) continue;
    const job = read(file), status = String(job?.state?.status || "").toLowerCase();
    // The inbox contract lets a job directory be named differently from its jobId; identity is the
    // manifest jobId, which must be present and unique across active jobs.
    if (typeof job.jobId !== "string" || !job.jobId.trim()) throw new Error(`episode arbitration active job ${entry.name} has no jobId`);
    if (rows.some(row => row.jobId === job.jobId)) throw new Error(`episode arbitration found duplicate active jobId ${job.jobId}`);
    if (job.episode && !EPISODE.test(String(job.episode))) throw new Error(`active job ${entry.name} has malformed episode identity`);
    if (job.episode && !TERMINAL.has(status)) rows.push({kind: "active-job", episode: String(job.episode).toUpperCase(), jobId: job.jobId, status, file});
  }
  return rows;
}

function reservation(root, episode, jobId = null) {
  const directory = path.join(root, "production/reservations", episode), file = path.join(directory, "reservation.json");
  if (fs.existsSync(directory)) {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`episode ${episode} reservation directory is unsafe`);
  }
  if (!fs.existsSync(file)) throw new Error(`episode ${episode} has no reservation authority`);
  const row = read(file);
  if (String(row.episode || "").toUpperCase() !== episode || !row.jobId) throw new Error(`episode reservation is malformed for ${episode}`);
  if (jobId && row.jobId !== jobId) throw new Error(`episode ${episode} reservation belongs to another job`);
  if (retired(root, episode)) throw new Error(`episode ${episode} is retired`);
  return row;
}

function reservationIfPresent(root, episode, jobId = null) {
  const file = path.join(root, "production/reservations", episode, "reservation.json");
  return fs.existsSync(file) ? reservation(root, episode, jobId) : null;
}

function reservationRows(root) {
  const base = path.join(root, "production/reservations");
  if (!fs.existsSync(base)) return [];
  const directoryStat = fs.lstatSync(base);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new Error("episode arbitration reservations path is unsafe");
  const matches = [];
  for (const entry of fs.readdirSync(base, {withFileTypes: true})) {
    if (!EPISODE.test(entry.name)) continue;
    const directory = path.join(base, entry.name), directoryStat = fs.lstatSync(directory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new Error(`episode ${entry.name} reservation directory is unsafe`);
    const file = path.join(directory, "reservation.json");
    if (!fs.existsSync(file)) {
      const retiredFile = path.join(directory, "retired.json");
      if (fs.existsSync(retiredFile) && retired(root, entry.name.toUpperCase())) continue;
      throw new Error(`episode ${entry.name} reservation directory is incomplete`);
    }
    const row = read(file);
    const episode = entry.name.toUpperCase();
    if (String(row.episode || "").toUpperCase() !== episode || typeof row.jobId !== "string" || !row.jobId.trim()) throw new Error(`episode reservation identity mismatch for ${episode}`);
    if (retired(root, episode)) continue;
    matches.push({episode, row});
  }
  return matches;
}

function reservationForJob(rows, jobId) {
  if (!jobId) return null;
  const matches = rows.filter(value => value.row.jobId === jobId);
  if (matches.length > 1) throw new Error(`episode arbitration is ambiguous: job ${jobId} has multiple reservations`);
  return matches[0] || null;
}

export function resolveEpisodeAuthority(root = process.cwd(), {explicit = "", additionalExplicit = [], jobId = null, source = "stage"} = {}) {
  const base = path.resolve(root), cursorFile = path.join(base, "build/episode_cursor.json");
  let cursor = null;
  if (fs.existsSync(cursorFile)) {
    const stat = fs.lstatSync(cursorFile);
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("episode arbitration cursor is not a regular file");
    cursor = read(cursorFile);
    if (!cursor || cursor.schemaVersion !== 2 || !(cursor.episode === null || EPISODE.test(String(cursor.episode || "")))) throw new Error("episode arbitration cursor is malformed");
  }
  const selectors = [explicit, ...(Array.isArray(additionalExplicit) ? additionalExplicit : [additionalExplicit])]
    .filter(value => value !== null && value !== undefined && String(value).trim() !== "")
    .map(value => String(value).trim().toUpperCase());
  if (new Set(selectors).size > 1) throw new Error(`conflicting explicit episode selectors: ${[...new Set(selectors)].join(", ")}`);
  const requested = selectors[0] || null;
  if (requested && !EPISODE.test(requested)) throw new Error("explicit episode id is malformed");
  const rawCursorEpisode = cursor?.episode ? String(cursor.episode).toUpperCase() : null;
  const cursorTerminal = String(cursor?.stage?.status || "").toLowerCase() === "completed" && cursor?.stage?.id == null;
  const cursorEpisode = cursorTerminal ? null : rawCursorEpisode;
  const jobs = activeJobs(base), matchingJobs = jobId ? jobs.filter(job => job.jobId === jobId) : jobs;
  const reservations = reservationRows(base).filter(row => !(cursorTerminal && row.episode === rawCursorEpisode));
  if (cursorTerminal && requested === rawCursorEpisode) throw new Error(`episode ${rawCursorEpisode} is completed and cannot be resumed`);
  const pendingReservation = matchingJobs.length === 0 ? reservationForJob(reservations, jobId) : null;
  if (jobId && matchingJobs.length !== 1 && !(source === "claim" && matchingJobs.length === 0 && jobs.length === 0 && (!cursorEpisode || pendingReservation))) throw new Error(`episode arbitration cannot resolve unique active job ${jobId}`);
  const active = matchingJobs[0] || null;
  const jobReservation = active ? null : pendingReservation;
  if (active) {
    if (jobs.some(job => job.jobId !== active.jobId)) throw new Error("episode arbitration is ambiguous: multiple non-terminal jobs exist");
    if (!EPISODE.test(active.episode)) throw new Error("active job has malformed episode identity");
    if (retired(base, active.episode)) throw new Error(`episode ${active.episode} is retired`);
    const reserved = reservationIfPresent(base, active.episode, active.jobId);
    if (cursorEpisode && cursorEpisode !== active.episode) throw new Error("episode arbitration conflict: active job and cursor disagree");
    if (reservations.some(row => row.episode !== active.episode)) throw new Error("episode arbitration conflict: active job and another live reservation disagree");
    if (requested && requested !== active.episode) throw new Error(`explicit episode ${requested} does not match active job ${active.episode}`);
    return {episode: active.episode, authority: `active-job${reserved ? "+reservation" : ""}${cursorEpisode ? "+cursor" : ""}`, jobId: reserved?.jobId || active.jobId};
  }
  if (jobReservation) {
    if (cursorEpisode && cursorEpisode !== jobReservation.episode) throw new Error("episode arbitration conflict: job reservation and cursor disagree");
    if (reservations.some(row => row.episode !== jobReservation.episode)) throw new Error("episode arbitration is ambiguous: multiple live reservations exist");
    if (requested && requested !== jobReservation.episode) throw new Error(`explicit episode ${requested} does not match job reservation ${jobReservation.episode}`);
    return {episode: jobReservation.episode, authority: `reservation${cursorEpisode ? "+cursor" : ""}`, jobId: jobReservation.row.jobId};
  }
  if (cursorEpisode) {
    if (retired(base, cursorEpisode)) throw new Error(`episode ${cursorEpisode} is retired`);
    const reserved = reservationIfPresent(base, cursorEpisode, source === "claim" ? jobId : null);
    if (reservations.some(row => row.episode !== cursorEpisode)) throw new Error("episode arbitration conflict: cursor and another live reservation disagree");
    if (requested && requested !== cursorEpisode) throw new Error(`explicit episode ${requested} does not match authoritative cursor ${cursorEpisode}`);
    return {episode: cursorEpisode, authority: `cursor${reserved ? "+reservation" : ""}`, jobId: reserved?.jobId || null};
  }
  if (requested) {
    if (retired(base, requested)) throw new Error(`episode ${requested} is retired`);
    const file = path.join(base, "production/reservations", requested, "reservation.json");
    const reservationDir = path.dirname(file);
    if (fs.existsSync(reservationDir) && !fs.existsSync(file)) throw new Error(`episode ${requested} reservation directory is incomplete`);
    if (fs.existsSync(file)) {
      const reserved = reservation(base, requested, jobId);
      if (reservations.some(row => row.episode !== requested)) throw new Error("episode arbitration is ambiguous: multiple live reservations exist");
      return {episode: requested, authority: "reservation", jobId: reserved.jobId};
    }
    if (source === "claim" && jobs.length === 0 && !cursorEpisode && reservations.length === 0) return {episode: requested, authority: "new-intake", jobId};
    // A fresh episode is authored (A01-A06) before its job exists; its production mode is declared under the same nothing-active
    // condition intake uses (2026-10-21: authoring A02 needs the mode, and the mode needed a job only A06 publishes).
    if (source === "new-authoring" && jobs.length === 0 && !cursorEpisode && reservations.length === 0) return {episode: requested, authority: "new-authoring", jobId: null};
    throw new Error(`explicit episode ${requested} has no active job, reservation, or cursor authority`);
  }
  if (reservations.length === 1) return {episode: reservations[0].episode, authority: "reservation", jobId: reservations[0].row.jobId};
  if (reservations.length > 1) throw new Error("episode arbitration is ambiguous: multiple live reservations exist");
  if (["resume", "stage", "lane", "cursor", "claim", "preflight"].includes(source)) return {episode: null, authority: "idle", jobId: null};
  throw new Error("episode arbitration found no active job, reservation, or non-idle cursor");
}

export function resolveLaneEpisodeAuthority(root = process.cwd(), task = {}) {
  const episode = String(task.episode || "").toUpperCase();
  if (!EPISODE.test(episode)) throw new Error("episode worker lane requires an explicit episode ID");
  const authority = resolveEpisodeAuthority(root, {explicit: episode, additionalExplicit: process.env.EPISODE_ID || "", jobId: task.jobId || null, source: "lane"});
  if (!authority.episode || authority.episode !== episode) throw new Error("episode worker lane has no exact current episode authority");
  return authority;
}
