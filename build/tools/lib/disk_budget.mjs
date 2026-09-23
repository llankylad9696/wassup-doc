import fs from "node:fs";
import path from "node:path";

const DAY = 24 * 60 * 60 * 1000;
const DEFAULT_CONFIG = path.resolve(process.cwd(), "build/config/disk_budget.json");

function number(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function parseBytes(value, fallback = 0) {
  if (typeof value === "number") return number(value, fallback);
  const text = String(value ?? "").trim();
  if (!text) return fallback;
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(b|kb|kib|mb|mib|gb|gib|tb|tib)?$/i);
  if (!match) return fallback;
  const units = { b: 1, kb: 1000, kib: 1024, mb: 1000 ** 2, mib: 1024 ** 2, gb: 1000 ** 3, gib: 1024 ** 3, tb: 1000 ** 4, tib: 1024 ** 4 };
  return Math.round(Number(match[1]) * (units[String(match[2] || "b").toLowerCase()] || 1));
}

export function loadDiskBudgetConfig(root = process.cwd(), configFile = null) {
  const requested = configFile ? path.resolve(root, configFile) : path.join(root, "build/config/disk_budget.json");
  // Synthetic-root callers (and isolated CLI probes) may intentionally provide only a root.  Use
  // the checked-in policy as the read-only default rather than silently inventing retention rules.
  const file = fs.existsSync(requested) ? requested : DEFAULT_CONFIG;
  const config = JSON.parse(fs.readFileSync(file, "utf8"));
  if (config.schemaVersion !== 1) throw new Error(`unsupported disk budget schema: ${config.schemaVersion}`);
  return { ...config, file };
}

function rootPath(root) { return path.resolve(root || process.cwd()); }
function relPath(root, file) { return path.relative(rootPath(root), path.resolve(file)).replaceAll(path.sep, "/"); }
function inside(root, file) {
  const base = rootPath(root), candidate = path.resolve(file);
  return candidate === base || candidate.startsWith(`${base}${path.sep}`);
}
function regexes(values = []) { return values.map(value => new RegExp(String(value), "i")); }
function matchesAny(value, patterns) { return patterns.some(pattern => pattern.test(value)); }
function normalizeRel(value) { return String(value || "").replaceAll("\\", "/").replace(/^\.\//, ""); }

function normalizeBoundPath(root, value) {
  const text = normalizeRel(value);
  if (!text) return "";
  const absolute = path.isAbsolute(value) ? path.resolve(value) : null;
  if (absolute && inside(root, absolute)) return relPath(root, absolute);
  return text;
}

function episodeFromRelative(relative) {
  const match = normalizeRel(relative).match(/(?:^|\/)videos\/(EP\d{3})(?:\/|$)/i);
  return match ? match[1].toUpperCase() : null;
}

function markerPath(root, template, episode) {
  return path.resolve(root, String(template).replaceAll("{episode}", episode));
}

export function isEpisodeClosed(root, episode, config = loadDiskBudgetConfig(root), explicitClosedEpisodes = null) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) return false;
  if (explicitClosedEpisodes && new Set([...explicitClosedEpisodes].map(value => String(value).toUpperCase())).has(ep)) return true;
  return (config.closedEpisodeMarkers || []).some(template => {
    const marker = markerPath(root, template, ep);
    return fs.existsSync(marker);
  }) || (() => {
    const completed = path.join(rootPath(root), config.completedJobsRoot || "production/completed");
    if (!fs.existsSync(completed)) return false;
    try {
      return fs.readdirSync(completed, { withFileTypes: true }).some(entry => {
        if (!entry.isDirectory()) return false;
        try { return String(JSON.parse(fs.readFileSync(path.join(completed, entry.name, "job.json"), "utf8")).episode || "").toUpperCase() === ep; } catch { return false; }
      });
    } catch { return false; }
  })();
}

function selectedPaths(root) {
  const out = new Set();
  const addDocument = file => {
    try {
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      const visit = item => {
        if (!item || typeof item !== "object") return;
        for (const key of ["artifactPath", "path", "localPath", "file", "mediaPath"]) {
          if (typeof item[key] === "string" && item[key]) out.add(normalizeBoundPath(root, item[key]));
        }
        for (const child of Object.values(item)) if (child && typeof child === "object") visit(child);
      };
      visit(value);
    } catch {}
  };
  addDocument(path.join(rootPath(root), "assets/history/history_manifest.json"));
  addDocument(path.join(rootPath(root), "assets/history/_review/selections.json"));
  return out;
}

function cacheRootMatch(relative, config) {
  const rel = normalizeRel(relative).toLowerCase();
  return (config.cacheRoots || []).some(root => {
    const value = normalizeRel(root).toLowerCase().replace(/\/$/, "");
    return rel === value || rel.startsWith(`${value}/`);
  });
}

function closedEpisodeCacheMatch(relative, config) {
  const rel = normalizeRel(relative), match = rel.match(/^videos\/(EP\d{3})\/(.+)$/i);
  if (!match) return null;
  const episode = match[1].toUpperCase(), tail = match[2].toLowerCase();
  const roots = (config.closedEpisodeCacheRoots || []).map(value => normalizeRel(value).replace("{episode}", episode).toLowerCase());
  return roots.some(root => {
    const suffix = root.split(`videos/${episode.toLowerCase()}/`)[1] || "";
    return tail === suffix || tail.startsWith(`${suffix}/`);
  }) ? episode : null;
}

function cacheEntryEpisode(relative, config) {
  const fromVideo = episodeFromRelative(relative);
  if (fromVideo) return fromVideo;
  // Review material is shared in the current engine. It is only removable after a global
  // final selection exists; never pretend that a shared cache belongs to the current episode.
  const review = normalizeRel(relative).match(/^assets\/history\/\_review\/(?:media|previews|strips|contact-sheets|contact_sheets)\//i);
  return review ? null : null;
}

export function classifyPath(file, { root = process.cwd(), config = loadDiskBudgetConfig(root), closedEpisodes = null, selected = null } = {}) {
  const absolute = path.resolve(file), relative = normalizeRel(relPath(root, absolute));
  if (!inside(root, absolute)) return { class: "unknown", reason: "outside-root", absolute, relative };
  if (matchesAny(relative, regexes(config.canonicalPathPatterns))) return { class: "canonical", reason: "configured-canonical-pattern", absolute, relative, episode: episodeFromRelative(relative) };
  const selectedPathsForRoot = selected ?? selectedPaths(root);
  if (selectedPathsForRoot.has(relative)) return { class: "canonical", reason: "selected-path-binding", absolute, relative, episode: episodeFromRelative(relative) };
  if (matchesAny(relative, regexes(config.cacheFilePatterns)) || cacheRootMatch(relative, config)) {
    const episode = cacheEntryEpisode(relative, config);
    const requiresClosedEpisode = Boolean(config.retention?.cache?.closedEpisodesOnly);
    // Shared caches (including build/task_cache and assets/history/_review) remain safe to
    // classify as regenerable, but are not eligible for a closed-episode eviction unless an
    // explicit policy opts into shared-cache cleanup.
    return { class: "cache", reason: "configured-cache-root-or-temp", absolute, relative, episode, shared: !episode, requiresClosedEpisode };
  }
  const closedEpisode = closedEpisodeCacheMatch(relative, config);
  if (closedEpisode && isEpisodeClosed(root, closedEpisode, config, closedEpisodes)) {
    return { class: "cache", reason: "closed-episode-render-cache", absolute, relative, episode: closedEpisode };
  }
  return { class: "unknown", reason: "no-safe-retention-rule", absolute, relative, episode: episodeFromRelative(relative) };
}

function walkFiles(root) {
  const files = [], stack = [rootPath(root)];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      let stat;
      try { stat = fs.lstatSync(full); } catch { continue; }
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) stack.push(full);
      else if (stat.isFile()) files.push({ file: full, size: stat.size, mtimeMs: stat.mtimeMs, atimeMs: stat.atimeMs });
    }
  }
  return files;
}

export function measureDiskBudget({ root = process.cwd(), config = loadDiskBudgetConfig(root), closedEpisodes = null } = {}) {
  const selected = selectedPaths(root);
  const entries = walkFiles(root).map(item => ({ ...item, ...classifyPath(item.file, { root, config, closedEpisodes, selected }) }));
  const totals = { canonical: 0, cache: 0, unknown: 0 };
  for (const entry of entries) totals[entry.class] += entry.size;
  return { root: rootPath(root), entries, totals, fileCount: entries.length };
}

export function probeFreeSpace(root = process.cwd()) {
  try {
    const stat = fs.statfsSync(rootPath(root));
    const availableBytes = Number(stat.bavail) * Number(stat.bsize);
    if (!Number.isSafeInteger(availableBytes) || availableBytes < 0) throw new Error("statfs returned an invalid free-space value");
    return { ok: true, availableBytes, source: "fs.statfsSync" };
  } catch (error) {
    return { ok: false, availableBytes: null, source: "fs.statfsSync", error: error.message };
  }
}

function eligibleEntries(measurement, { config, episode = null, excludeEpisode = null, preferOtherEpisodes = false, allowSharedCaches = config.retention?.cache?.allowSharedCaches === true, nowMs = Date.now() } = {}) {
  const minimumAgeDays = number(config.retention?.cache?.minimumAgeDays, 0);
  const minimumAgeMs = minimumAgeDays * DAY;
  return measurement.entries.filter(entry => {
    if (entry.class !== "cache" || !entry.size || !inside(measurement.root, entry.absolute)) return false;
    // An episode-scoped close is deliberately narrow: shared review/provider caches have no
    // trustworthy episode identity and must not be removed by a post-close cleanup for EP###.
    if (episode && entry.episode !== String(episode).toUpperCase()) return false;
    if (excludeEpisode && entry.episode === String(excludeEpisode).toUpperCase()) return false;
    if (config.retention?.cache?.closedEpisodesOnly &&
      (entry.episode ? !isEpisodeClosed(measurement.root, entry.episode, config) : !allowSharedCaches)) return false;
    if (minimumAgeMs && nowMs - entry.mtimeMs < minimumAgeMs) return false;
    return true;
  }).sort((a, b) => {
    const aOther = preferOtherEpisodes && excludeEpisode && a.episode !== String(excludeEpisode).toUpperCase() ? 0 : 1;
    const bOther = preferOtherEpisodes && excludeEpisode && b.episode !== String(excludeEpisode).toUpperCase() ? 0 : 1;
    return aOther - bOther || a.mtimeMs - b.mtimeMs || a.relative.localeCompare(b.relative);
  });
}

export function planEviction({ root = process.cwd(), config = loadDiskBudgetConfig(root), projectedBytes = 0, floorBytes = null, episode = null, excludeEpisode = null, preferOtherEpisodes = false, allowSharedCaches = config.retention?.cache?.allowSharedCaches === true, evictAllEligible = false, closedEpisodes = null } = {}) {
  const measurement = measureDiskBudget({ root, config, closedEpisodes });
  const probe = probeFreeSpace(root);
  const floor = parseBytes(floorBytes ?? config.hardFloorBytes, 0), projected = parseBytes(projectedBytes, config.defaultProjectedNeedBytes || 0);
  const targetBytes = floor + projected, availableBytes = probe.availableBytes ?? 0;
  const requiredBytes = Math.max(0, targetBytes - availableBytes);
  const candidates = eligibleEntries(measurement, { config, episode, excludeEpisode, preferOtherEpisodes, allowSharedCaches });
  const selected = [];
  let plannedBytes = 0;
  if (evictAllEligible || requiredBytes > 0) for (const entry of candidates) {
    selected.push(entry);
    plannedBytes += entry.size;
    if (plannedBytes >= requiredBytes) break;
  }
  return {
    ...measurement,
    probe,
    floorBytes: floor,
    projectedBytes: projected,
    targetBytes,
    availableBytes,
    requiredBytes,
    candidatesBytes: candidates.reduce((sum, entry) => sum + entry.size, 0),
    plannedBytes,
    plannedEntries: selected,
    canMeetFloor: probe.ok && availableBytes + plannedBytes >= targetBytes,
    classification: !probe.ok ? "disk_space_probe_unavailable" : (availableBytes + plannedBytes >= targetBytes ? null : "disk_budget_insufficient")
  };
}

export function evictPlanned(plan, { dryRun = false } = {}) {
  const evicted = [], failures = [];
  if (!dryRun) for (const entry of plan.plannedEntries || []) {
    try {
      const current = classifyPath(entry.absolute, { root: plan.root, config: loadDiskBudgetConfig(plan.root) });
      if (current.class !== "cache" || current.absolute !== entry.absolute) throw new Error("entry no longer classifies as safe cache");
      if (!inside(plan.root, entry.absolute)) throw new Error("entry escaped root");
      fs.rmSync(entry.absolute, { force: true });
      evicted.push({ path: entry.relative, bytes: entry.size, episode: entry.episode });
    } catch (error) { failures.push({ path: entry.relative, bytes: entry.size, error: error.message }); }
  }
  const afterProbe = dryRun ? null : probeFreeSpace(plan.root);
  const freedBytes = evicted.reduce((sum, entry) => sum + entry.bytes, 0);
  return { dryRun, evicted, failures, freedBytes, afterProbe, ok: failures.length === 0 && (dryRun ? plan.canMeetFloor : Boolean(afterProbe.ok && afterProbe.availableBytes >= plan.targetBytes)) };
}

export function ensureDiskBudget(options = {}) {
  const { dryRun = false, ...planOptions } = options;
  const plan = planEviction(planOptions);
  const result = evictPlanned(plan, { dryRun });
  const availableAfterEviction = dryRun ? plan.availableBytes + result.freedBytes : (result.afterProbe?.availableBytes ?? plan.availableBytes);
  return {
    ...plan,
    ...result,
    availableAfterEviction,
    ok: Boolean(plan.probe.ok && availableAfterEviction >= plan.targetBytes && result.failures.length === 0),
    classification: plan.probe.ok && availableAfterEviction >= plan.targetBytes ? null : "disk_budget_insufficient",
    detail: {
      classification: plan.probe.ok && availableAfterEviction >= plan.targetBytes ? null : "disk_budget_insufficient",
      bytesNeeded: plan.requiredBytes,
      bytesAvailable: plan.availableBytes,
      bytesAfterSafeEviction: availableAfterEviction,
      bytesEvictable: plan.candidatesBytes,
      bytesPlanned: plan.plannedBytes
    }
  };
}

export function diskBudgetPreflight(options = {}) {
  const result = ensureDiskBudget({ ...options, dryRun: options.dryRun ?? false });
  return { ok: result.ok, classification: result.ok ? null : "disk_budget_insufficient", ...result.detail, result };
}

export function formatDiskBudgetReport(result) {
  return {
    schemaVersion: 1,
    status: result.ok ? "PASS" : "FAIL",
    classification: result.classification || null,
    root: result.root,
    floorBytes: result.floorBytes,
    projectedBytes: result.projectedBytes,
    availableBytes: result.availableBytes,
    availableAfterEviction: result.availableAfterEviction,
    bytesNeeded: result.detail?.bytesNeeded ?? result.requiredBytes,
    bytesEvictable: result.detail?.bytesEvictable ?? result.candidatesBytes,
    bytesEvicted: result.freedBytes || 0,
    plannedEntries: (result.plannedEntries || []).map(entry => ({ path: entry.relative, bytes: entry.size, class: entry.class, episode: entry.episode })),
    evicted: result.evicted || [],
    failures: result.failures || [],
    totals: result.totals
  };
}
