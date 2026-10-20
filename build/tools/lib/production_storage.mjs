import fs from "node:fs";
import path from "node:path";

function directorySizeNoFollow(directory) {
  let total = 0;
  const visit = file => {
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch (error) {
      if (error?.code === "ENOENT") return;
      throw error;
    }
    if (stat.isSymbolicLink()) return;
    if (stat.isFile()) {
      total += stat.size;
      return;
    }
    if (!stat.isDirectory()) return;
    for (const name of fs.readdirSync(file)) visit(path.join(file, name));
  };
  visit(directory);
  return total;
}

function validByteLimit(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

function containedWorkDir(root, episode, template) {
  if (typeof template !== "string" || !template.trim() || path.isAbsolute(template) || path.win32.isAbsolute(template)) {
    throw new TypeError("production episodeWorkDir must be a relative path template");
  }
  const relative = template.replaceAll("{episode}", episode);
  if (relative.replaceAll("\\", "/").split("/").some(segment => !segment || segment === "." || segment === "..")) {
    throw new TypeError("production episodeWorkDir has an unsafe path segment");
  }
  const base = path.resolve(root);
  const directory = path.resolve(base, relative);
  if (!directory.startsWith(`${base}${path.sep}`)) throw new TypeError("production episodeWorkDir escapes the project root");
  return directory;
}

export function checkStageStorage({root, episode, budget, statfs = fs.statfsSync, sizeOf = directorySizeNoFollow} = {}) {
  const limits = {
    minFreeBytes: budget?.minFreeBytes ?? null,
    episodeWorkBudgetBytes: budget?.episodeWorkBudgetBytes ?? null,
  };
  const reasons = [];
  if (typeof root !== "string" || !root.trim()) reasons.push("project root is missing");
  if (typeof episode !== "string" || !/^EP\d{3,}$/.test(episode)) reasons.push("episode identity is invalid");
  if (!validByteLimit(limits.minFreeBytes) || !validByteLimit(limits.episodeWorkBudgetBytes)) reasons.push("production storage budget is missing or invalid");
  if (typeof statfs !== "function") reasons.push("filesystem capacity reader is unavailable");
  if (typeof sizeOf !== "function") reasons.push("episode work size reader is unavailable");
  if (reasons.length) return {ok: false, freeBytes: null, episodeWorkBytes: null, limits, reason: reasons.join("; ")};

  let freeBytes = null;
  let episodeWorkBytes = null;
  try {
    const capacity = statfs(path.resolve(root));
    const blocks = typeof capacity?.bavail === "bigint" ? Number(capacity.bavail) : capacity?.bavail;
    const blockSize = typeof capacity?.bsize === "bigint" ? Number(capacity.bsize) : capacity?.bsize;
    freeBytes = blocks * blockSize;
    if (!Number.isSafeInteger(freeBytes) || freeBytes < 0) throw new TypeError("filesystem returned an invalid available-byte count");
  } catch (error) {
    reasons.push(`cannot read free space for project volume: ${String(error?.message || error)}`);
  }

  try {
    const workDir = containedWorkDir(root, episode, budget.episodeWorkDir);
    episodeWorkBytes = sizeOf(workDir);
    if (!validByteLimit(episodeWorkBytes)) throw new TypeError("episode work size reader returned an invalid byte count");
  } catch (error) {
    reasons.push(`cannot size episode work directory: ${String(error?.message || error)}`);
  }

  if (freeBytes !== null && freeBytes < limits.minFreeBytes) {
    reasons.push(`free disk ${freeBytes} bytes is below the ${limits.minFreeBytes}-byte minimum`);
  }
  if (episodeWorkBytes !== null && episodeWorkBytes > limits.episodeWorkBudgetBytes) {
    reasons.push(`episode work directory ${episodeWorkBytes} bytes exceeds its ${limits.episodeWorkBudgetBytes}-byte budget`);
  }
  return {ok: reasons.length === 0, freeBytes, episodeWorkBytes, limits, reason: reasons.length ? reasons.join("; ") : null};
}

export {directorySizeNoFollow};
