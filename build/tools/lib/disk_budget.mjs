import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {isRuntimeStatePath} from "./engine_tree.mjs";
import {clearAuthorization} from "./episode_clear_gate.mjs";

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
  if (![1, 2].includes(config.schemaVersion)) throw new Error(`unsupported disk budget schema: ${config.schemaVersion}`);
  return { ...config, file };
}

export function estimateReviewPreviewBytes({ candidateCount = 0, perCandidateBytes = null, config = null } = {}) {
  const each = parseBytes(perCandidateBytes ?? config?.estimators?.reviewPreviewBytesPerCandidate ?? 0);
  return Math.max(0, Math.ceil(Number(candidateCount) || 0) * each);
}

export function estimateRenderBytes({ durationsSeconds = [], durationSeconds = null, bytesPerSecond = null, config = null } = {}) {
  const durations = Array.isArray(durationsSeconds) ? durationsSeconds : [durationSeconds];
  const totalSeconds = durations.reduce((sum, value) => {
    const seconds = Number(value);
    return sum + (Number.isFinite(seconds) && seconds > 0 ? seconds : 0);
  }, 0);
  const rate = Number(bytesPerSecond ?? config?.estimators?.renderBytesPerSecond ?? 0);
  return Math.max(0, Math.ceil(totalSeconds * (Number.isFinite(rate) && rate >= 0 ? rate : 0)));
}

export function estimateAssemblyBytes({ chapterBytes = [], overheadFactor = null, config = null } = {}) {
  const total = (Array.isArray(chapterBytes) ? chapterBytes : [chapterBytes]).reduce((sum, value) => {
    const bytes = Number(value);
    return sum + (Number.isFinite(bytes) && bytes > 0 ? bytes : 0);
  }, 0);
  const factor = Number(overheadFactor ?? config?.estimators?.assemblyOverheadFactor ?? 1.1);
  return Math.ceil(total * (Number.isFinite(factor) && factor >= 1 ? factor : 1.1));
}

export function estimateProjectedNeed({ stage, candidateCount = 0, durationsSeconds = [], chapterBytes = [], config = null } = {}) {
  const id = String(stage || "").toUpperCase();
  if (id === "S14") return estimateReviewPreviewBytes({ candidateCount, config });
  if (id === "S23") return estimateRenderBytes({ durationsSeconds, config });
  if (id === "S25") return estimateAssemblyBytes({ chapterBytes, config });
  return parseBytes(config?.defaultProjectedNeedBytes || 0);
}

export function stageProjectedNeed({ root = process.cwd(), stage, episode = null, config = loadDiskBudgetConfig(root) } = {}) {
  const read = relative => { try { return JSON.parse(fs.readFileSync(path.join(rootPath(root), relative), "utf8")); } catch { return null; } };
  if (String(stage).toUpperCase() === "S14") {
    const items = Object.values(read("assets/history/_review/shortlist.json")?.items || {});
    return estimateProjectedNeed({ stage, candidateCount: items.reduce((sum, value) => sum + (Array.isArray(value) ? value.length : 0), 0), config });
  }
  let chapters = read(episode ? `videos/${episode}/chapters/manifest.json` : "") || read("build/render_input.json")?.chapters || [];
  const durations = chapters.map(chapter => Number(chapter.dur ?? chapter.duration ?? ((Number(chapter.end) || 0) - (Number(chapter.start) || 0))));
  if (String(stage).toUpperCase() === "S23") return estimateProjectedNeed({ stage, durationsSeconds: durations, config });
  const chapterBytes = [];
  if (episode) {
    try {
      for (const name of fs.readdirSync(path.join(rootPath(root), "videos", episode, "chapters"))) {
        const file = path.join(rootPath(root), "videos", episode, "chapters", name, "render.mp4");
        if (fs.existsSync(file)) chapterBytes.push(fs.statSync(file).size);
      }
    } catch {}
  }
  return chapterBytes.length ? estimateProjectedNeed({ stage, chapterBytes, config }) : estimateAssemblyBytes({ chapterBytes: estimateRenderBytes({ durationsSeconds: durations, config }), config });
}

export function ensureStageDiskBudget({ root = process.cwd(), stage, episode = null, config = loadDiskBudgetConfig(root), candidateCount = 0, durationsSeconds = [], chapterBytes = [], ...options } = {}) {
  const hasExplicitEstimateInputs = candidateCount > 0 || durationsSeconds.length > 0 || chapterBytes.length > 0;
  const projectedBytes = options.projectedBytes ?? (hasExplicitEstimateInputs
    ? estimateProjectedNeed({ stage, candidateCount, durationsSeconds, chapterBytes, config })
    : stageProjectedNeed({ root, stage, episode, config }));
  return ensureDiskBudget({ root, config, projectedBytes, excludeEpisode: episode, preferOtherEpisodes: true, allowSharedCaches: false, ...options });
}

function rootPath(root) { return path.resolve(root || process.cwd()); }
function relPath(root, file) { return path.relative(rootPath(root), path.resolve(file)).replaceAll(path.sep, "/"); }
const trackedPathCache = new Map();
function trackedPathSet(root) {
  const base = rootPath(root);
  if (trackedPathCache.has(base)) return trackedPathCache.get(base);
  const result = spawnSync("git", ["ls-files", "-z"], {cwd: base, encoding: "buffer", windowsHide: true, shell: false, maxBuffer: 256 * 1024 * 1024});
  const paths = result.status === 0 && !result.error
    ? new Set(String(result.stdout || "", "utf8").split("\0").filter(Boolean).map(value => value.replaceAll("\\", "/")))
    : new Set();
  trackedPathCache.set(base, paths);
  return paths;
}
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
  const normalized = normalizeRel(relative);
  const match = normalized.match(/(?:^|\/)videos\/(EP\d{3})(?:\/|$)/i) || normalized.match(/(?:^|\/)build\/runtime\/episode-media\/(EP\d{3})(?:\/|$)/i) || normalized.match(/(?:^|\/)build\/runtime\/audio-stems\/(EP\d{3})(?:\/|$)/i) || normalized.match(/(?:^|\/)build\/task_cache\/generated_images\/(EP\d{3})_/i) || normalized.match(/^(?:assets\/(?:history|generated|audio)\/|build\/runtime\/media-cache\/).*(?:\/|^)(EP\d{3})[_-]/i);
  return match ? match[1].toUpperCase() : null;
}
function isFinalThumbnailPath(root, relative) {
  const ep=episodeFromRelative(relative);
  if(!ep)return false;
  const file=path.join(rootPath(root),"videos",ep,"thumbnails","package.json");
  try{const doc=JSON.parse(fs.readFileSync(file,"utf8"));return doc.episode===ep&&Array.isArray(doc.thumbnails)&&doc.thumbnails.some(row=>normalizeRel(row.path)===normalizeRel(relative));}
  catch{return false;}
}
function isAmbiguousEpisodeCache(relative) {
  const rel=normalizeRel(relative).toLowerCase();
  return (/^assets\/history\//.test(rel)&&!/^assets\/history\/_review\/provider[-_]cache\//.test(rel)) ||
    /^assets\/audio\/(?:music|sfx)\/_review\//.test(rel) ||
    /^build\/runtime\/media-cache\//.test(rel) ||
    /^build\/task_cache\/generated_images\//.test(rel);
}
function episodeIsClearAuthorized(root,episode,cache){
  if(!cache.has(episode))cache.set(episode,clearAuthorization({root,episode}).authorized);
  return cache.get(episode);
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

function liveJournalBoundPaths(root) {
  const file = path.join(rootPath(root), "build", "stage_journal.json");
  const out = new Set();
  try {
    const journal = JSON.parse(fs.readFileSync(file, "utf8"));
    const rows = [...Object.values(journal.active || {}), ...(journal.history || []).filter(row => ["started", "running"].includes(row?.status) || ["started", "running"].includes(row?.event))];
    const visit = value => {
      if (!value || typeof value !== "object") return;
      if (typeof value.path === "string" && (value.sha256 || value.hash || value.exists !== undefined)) out.add(normalizeBoundPath(root, value.path));
      for (const child of Object.values(value)) visit(child);
    };
    for (const row of rows) visit(row?.evidence || row);
  } catch { /* no journal means no additional bound paths */ }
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

function isProtectedControlPath(relative) {
  const rel = normalizeRel(relative).toLowerCase();
  return rel === "production/jobs" || rel.startsWith("production/jobs/") || rel === "production/reservations" || rel.startsWith("production/reservations/");
}

function patternMatch(relative, config, key) {
  return matchesAny(relative, regexes(config?.[key] || []));
}

function isEvidencePath(relative, config) {
  const rel = normalizeRel(relative);
  return patternMatch(rel, config, "evidencePathPatterns") ||
    /(^|\/)(?:manifest|attestation|ledger|receipt|proof|summary|status|metadata|qa|close)[^/]*\.(?:json|jsonl|md|sqlite3?)$/i.test(rel);
}

function isDeliverablePath(relative, config) { return patternMatch(normalizeRel(relative), config, "deliverablePathPatterns"); }

function refetchRecipe(value) {
  const seen = new Set();
  const walk = item => {
    if (!item || typeof item !== "object" || seen.has(item)) return false;
    seen.add(item);
    const provider = item.provider || item.sourceProvider || item.provenance?.provider;
    const url = item.sourceUrl || item.downloadUrl || item.recordUrl || item.previewUrl || item.url || item.provenance?.sourceUrl;
    const hash = item.sourceSha256 || item.mediaSha256 || item.contentHash || item.sha256 || item.fileSha256 || item.artifactSha256;
    if (provider && url && /^[a-f0-9]{32,64}$/i.test(String(hash || ""))) return true;
    return Object.values(item).some(walk);
  };
  return walk(value);
}

export function hasRefetchRecipe(value) { return refetchRecipe(value); }

export function recipeAwareHashStatus({ root = process.cwd(), file, expectedSha256, evidence = null } = {}) {
  const absolute = path.resolve(root, file);
  if (fs.existsSync(absolute)) {
    try {
      const actual = crypto.createHash("sha256").update(fs.readFileSync(absolute)).digest("hex").toLowerCase();
      return {ok: actual === String(expectedSha256 || "").toLowerCase(), status: actual === String(expectedSha256 || "").toLowerCase() ? "present" : "hash-mismatch", actual};
    } catch (error) { return {ok: false, status: "unreadable", error: error.message}; }
  }
  if (evidence?.retentionState === "evicted-with-recipe" && String(evidence.artifactSha256 || evidence.mediaSha256 || evidence.sourceSha256 || "").toLowerCase() === String(expectedSha256 || "").toLowerCase() && refetchRecipe(evidence)) {
    return {ok: true, status: "evicted-with-recipe", recipe: evidence.refetchRecipe || evidence};
  }
  // Retention metadata is also durably recorded in the disk ledger. This lets an older
  // candidate/review row remain immutable while validators still recognize a safe eviction.
  try {
    const relative = relPath(root, absolute), ledger = path.resolve(rootPath(root), "build/disk_budget_ledger.jsonl");
    if (fs.existsSync(ledger)) for (const line of fs.readFileSync(ledger, "utf8").split(/\r?\n/).filter(Boolean).reverse()) {
      const row = JSON.parse(line);
      const hit = (row.evicted || []).find(entry => normalizeRel(entry.path) === normalizeRel(relative) && entry.retentionState === "evicted-with-recipe");
      if (hit && String(hit.refetchRecipe?.sha256 || "").toLowerCase() === String(expectedSha256 || "").toLowerCase() && refetchRecipe(hit.refetchRecipe)) return {ok: true, status: "evicted-with-recipe", recipe: hit.refetchRecipe};
    }
  } catch { /* malformed ledger never weakens the normal missing/hash-mismatch result */ }
  return {ok: false, status: "missing"};
}

export function classifyLifetime(file, { root = process.cwd(), config = loadDiskBudgetConfig(root), selected = null } = {}) {
  const absolute = path.resolve(file), relative = normalizeRel(relPath(root, absolute));
  if (!inside(root, absolute)) return { class: "unknown", reason: "outside-root", absolute, relative };
  if (trackedPathSet(root).has(relative)) return { class: "persistent-input", reason: "tracked-by-git", absolute, relative, episode: episodeFromRelative(relative) };
  if (!isRuntimeStatePath(relative, root)) return { class: "unknown", reason: "not-runtime-state", absolute, relative, episode: episodeFromRelative(relative) };
  if (isDeliverablePath(relative, config)) return { class: "deliverable", reason: "configured-deliverable", absolute, relative, episode: episodeFromRelative(relative) };
  const selectedPathsForRoot = selected ?? selectedPaths(root);
  if (selectedPathsForRoot.has(relative) || patternMatch(relative, config, "selectedAssetPathPatterns")) return { class: "selected-asset", reason: "selected-asset-binding", absolute, relative, episode: episodeFromRelative(relative) };
  if (isEvidencePath(relative, config) || matchesAny(relative, regexes(config.canonicalPathPatterns))) return { class: "evidence", reason: "evidence-or-canonical-pattern", absolute, relative, episode: episodeFromRelative(relative) };
  if (patternMatch(relative, config, "transientCandidatePathPatterns")) return { class: "transient-candidate", reason: "candidate-review-material", absolute, relative, episode: episodeFromRelative(relative) };
  if (patternMatch(relative, config, "renderIntermediatePathPatterns")) return { class: "render-intermediate", reason: "render-stage-intermediate", absolute, relative, episode: episodeFromRelative(relative) };
  if (matchesAny(relative, regexes(config.cacheFilePatterns)) || cacheRootMatch(relative, config)) return { class: "cache", reason: "configured-cache-root-or-temp", absolute, relative, episode: episodeFromRelative(relative) };
  return { class: "unknown", reason: "no-safe-retention-rule", absolute, relative, episode: episodeFromRelative(relative) };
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
  const liveBound = liveJournalBoundPaths(root);
  const entries = walkFiles(root).map(item => ({ ...item, ...classifyPath(item.file, { root, config, closedEpisodes, selected }), lifetime: classifyLifetime(item.file, { root, config, selected }).class, liveJournalBound: liveBound.has(normalizeRel(relPath(root, item.file))) }));
  const totals = { canonical: 0, evidence: 0, deliverable: 0, "selected-asset": 0, "transient-candidate": 0, "render-intermediate": 0, cache: 0, unknown: 0 };
  for (const entry of entries) totals[entry.class] = (totals[entry.class] || 0) + entry.size;
  return { root: rootPath(root), entries, totals, fileCount: entries.length };
}

export function probeFreeSpace(root = process.cwd(), freeSpaceProbe = null) {
  if (typeof freeSpaceProbe === "function") {
    try {
      const value = freeSpaceProbe(root);
      const availableBytes = Number(value?.availableBytes ?? value);
      if (!Number.isSafeInteger(availableBytes) || availableBytes < 0) throw new Error("free-space probe returned an invalid value");
      return { ok: true, availableBytes, source: "injected" };
    } catch (error) { return { ok: false, availableBytes: null, source: "injected", error: error.message }; }
  }
  try {
    const stat = fs.statfsSync(rootPath(root));
    const availableBytes = Number(stat.bavail) * Number(stat.bsize);
    if (!Number.isSafeInteger(availableBytes) || availableBytes < 0) throw new Error("statfs returned an invalid free-space value");
    return { ok: true, availableBytes, source: "fs.statfsSync" };
  } catch (error) {
    return { ok: false, availableBytes: null, source: "fs.statfsSync", error: error.message };
  }
}

function eligibleEntries(measurement, { config, episode = null, excludeEpisode = null, preferOtherEpisodes = false, allowSharedCaches = config.retention?.cache?.allowSharedCaches === true, closedEpisodes = null, nowMs = Date.now() } = {}) {
  const minimumAgeDays = number(config.retention?.cache?.minimumAgeDays, 0);
  const minimumAgeMs = minimumAgeDays * DAY;
  const clearCache=new Map();
  return measurement.entries.filter(entry => {
    if (entry.class !== "cache" || !entry.size || !inside(measurement.root, entry.absolute) || entry.liveJournalBound || isProtectedControlPath(entry.relative) || isFinalThumbnailPath(measurement.root,entry.relative) || (!entry.episode&&isAmbiguousEpisodeCache(entry.relative))) return false;
    if (entry.episode && !episodeIsClearAuthorized(measurement.root,entry.episode,clearCache)) return false;
    // An episode-scoped close is deliberately narrow: shared review/provider caches have no
    // trustworthy episode identity and must not be removed by a post-close cleanup for EP###.
    if (episode && entry.episode !== String(episode).toUpperCase()) return false;
    if (excludeEpisode && entry.episode === String(excludeEpisode).toUpperCase()) return false;
    if (config.retention?.cache?.closedEpisodesOnly &&
      (entry.episode ? !isEpisodeClosed(measurement.root, entry.episode, config, closedEpisodes) : !allowSharedCaches)) return false;
    if (minimumAgeMs && nowMs - entry.mtimeMs < minimumAgeMs) return false;
    return true;
  }).sort((a, b) => {
    // Shared caches are eligible before any confirmed episode's edit window.
    if (Boolean(a.episode) !== Boolean(b.episode)) return a.episode ? 1 : -1;
    const aOther = preferOtherEpisodes && excludeEpisode && a.episode !== String(excludeEpisode).toUpperCase() ? 0 : 1;
    const bOther = preferOtherEpisodes && excludeEpisode && b.episode !== String(excludeEpisode).toUpperCase() ? 0 : 1;
    return aOther - bOther || a.mtimeMs - b.mtimeMs || a.relative.localeCompare(b.relative);
  });
}

export function planEviction({ root = process.cwd(), config = loadDiskBudgetConfig(root), projectedBytes = 0, floorBytes = null, episode = null, excludeEpisode = null, preferOtherEpisodes = false, allowSharedCaches = config.retention?.cache?.allowSharedCaches === true, evictAllEligible = false, closedEpisodes = null, freeSpaceProbe = null } = {}) {
  const measurement = measureDiskBudget({ root, config, closedEpisodes });
  const probe = probeFreeSpace(root, freeSpaceProbe);
  const floor = parseBytes(floorBytes ?? config.hardFloorBytes, 0), projected = parseBytes(projectedBytes, config.defaultProjectedNeedBytes || 0);
  const targetBytes = floor + projected, availableBytes = probe.availableBytes ?? 0;
  const requiredBytes = Math.max(0, targetBytes - availableBytes);
  const candidates = eligibleEntries(measurement, { config, episode, excludeEpisode, preferOtherEpisodes, allowSharedCaches, closedEpisodes });
  const blockedCache=new Map();
  const blockedEntries = measurement.entries.filter(entry => entry.class === "cache" && (entry.episode ? !episodeIsClearAuthorized(root,entry.episode,blockedCache) : isAmbiguousEpisodeCache(entry.relative)));
  // NOT_AUTHORIZED only when the user's clear confirmation is what stands between the shortfall and the target; a shortfall
  // that even the unconfirmed media could not cover is plain disk_budget_insufficient.
  const blockedBytes = blockedEntries.reduce((sum, entry) => sum + (Number(entry.size) || 0), 0);
  const selected = [];
  let plannedBytes = 0;
  if (evictAllEligible || requiredBytes > 0) for (const entry of candidates) {
    selected.push(entry);
    plannedBytes += entry.size;
    if (plannedBytes >= requiredBytes) break;
  }
  return {
    config,
    closedEpisodes,
    ...measurement,
    probe,
    floorBytes: floor,
    projectedBytes: projected,
    targetBytes,
    availableBytes,
    freeSpaceProbe,
    requiredBytes,
    candidatesBytes: candidates.reduce((sum, entry) => sum + entry.size, 0),
    plannedBytes,
    plannedEntries: selected,
    canMeetFloor: probe.ok && availableBytes + plannedBytes >= targetBytes,
    classification: !probe.ok ? "disk_space_probe_unavailable" : (availableBytes + plannedBytes >= targetBytes ? null : blockedBytes > 0 && availableBytes + plannedBytes + blockedBytes >= targetBytes ? "NOT_AUTHORIZED_EPISODE_MEDIA" : "disk_budget_insufficient")
  };
}

export function evictPlanned(plan, { dryRun = false } = {}) {
  const evicted = [], failures = [];
  const clearCache=new Map();
  if (!dryRun) for (const entry of plan.plannedEntries || []) {
    try {
      const current = classifyPath(entry.absolute, { root: plan.root, config: plan.config || loadDiskBudgetConfig(plan.root), closedEpisodes: plan.closedEpisodes });
      if (current.class !== "cache" || current.absolute !== entry.absolute || isProtectedControlPath(entry.relative) || isFinalThumbnailPath(plan.root,entry.relative) || (!current.episode&&isAmbiguousEpisodeCache(entry.relative))) throw new Error("entry no longer classifies as safe cache");
      if (current.episode && !episodeIsClearAuthorized(plan.root,current.episode,clearCache)) throw Object.assign(new Error("episode clear is NOT_AUTHORIZED"), {code: "NOT_AUTHORIZED"});
      if (!inside(plan.root, entry.absolute)) throw new Error("entry escaped root");
      fs.rmSync(entry.absolute, { force: true });
      evicted.push({ path: entry.relative, bytes: entry.size, episode: entry.episode });
    } catch (error) { failures.push({ path: entry.relative, bytes: entry.size, error: error.message }); }
  }
  const afterProbe = dryRun ? null : probeFreeSpace(plan.root, plan.freeSpaceProbe);
  const freedBytes = evicted.reduce((sum, entry) => sum + entry.bytes, 0);
  return { dryRun, evicted, failures, freedBytes, afterProbe, ok: failures.length === 0 && (dryRun ? plan.canMeetFloor : Boolean(afterProbe.ok && afterProbe.availableBytes >= plan.targetBytes)) };
}

/** Consume-then-evict hook used by stage producers. It is deliberately separate from the
 * pressure planner: a successful consumer is the authority for lifetime expiry, while the
 * planner remains a reserve/floor safety net. */
export function evictLifetime({ root = process.cwd(), config = loadDiskBudgetConfig(root), lifetime, stage = null, episode = null, dryRun = false, recipeByPath = null, retainDeliverable = true } = {}) {
  const clearCache=new Map();
  if (episode && !episodeIsClearAuthorized(root,String(episode).toUpperCase(),clearCache))
    return {root: rootPath(root), dryRun, candidates: [], evicted: [], failures: [], freedBytes: 0, ok: false, code: "NOT_AUTHORIZED", reason: "episode clear confirmation is missing or stale"};
  const measurement = measureDiskBudget({ root, config, closedEpisodes: episode ? [episode] : null });
  const requested = new Set(Array.isArray(lifetime) ? lifetime : [lifetime]);
  const candidates = measurement.entries.filter(entry => {
    const klass = entry.lifetime || classifyLifetime(entry.absolute, { root, config }).class;
    const recipe = typeof recipeByPath === "function" ? recipeByPath(entry.relative, entry) : null;
    if (!requested.has(klass) || !entry.size || (entry.liveJournalBound && !recipe) || isProtectedControlPath(entry.relative) || isFinalThumbnailPath(root,entry.relative) || (!entry.episode&&isAmbiguousEpisodeCache(entry.relative))) return false;
    if (entry.episode && !episodeIsClearAuthorized(root,entry.episode,clearCache)) return false;
    if (klass === "deliverable" && retainDeliverable) return false;
    if (episode && entry.episode !== String(episode).toUpperCase()) return false;
    return true;
  });
  const evicted = [], failures = [];
  if (!dryRun) for (const entry of candidates) {
    try {
      const current = classifyLifetime(entry.absolute, { root, config });
      if (!requested.has(current.class) || !inside(root, entry.absolute) || isProtectedControlPath(entry.relative) || isFinalThumbnailPath(root,entry.relative) || (!current.episode&&isAmbiguousEpisodeCache(entry.relative))) throw new Error("entry no longer matches an evictable lifetime");
      if (current.episode && !episodeIsClearAuthorized(root,current.episode,clearCache)) throw Object.assign(new Error("episode clear is NOT_AUTHORIZED"), {code: "NOT_AUTHORIZED"});
      fs.rmSync(entry.absolute, { force: true });
      const recipe = typeof recipeByPath === "function" ? recipeByPath(entry.relative, entry) : null;
      evicted.push({ path: entry.relative, bytes: entry.size, lifetime: current.class, stage, episode: entry.episode, retentionState: recipe ? "evicted-with-recipe" : "evicted", ...(recipe ? { refetchRecipe: recipe } : {}) });
    } catch (error) { failures.push({ path: entry.relative, bytes: entry.size, lifetime: entry.lifetime, error: error.message }); }
  }
  return { root: measurement.root, dryRun, candidates, evicted, failures, freedBytes: evicted.reduce((sum, item) => sum + item.bytes, 0), ok: failures.length === 0 };
}

export function consumeThenEvict(options = {}) {
  const result = evictLifetime(options);
  if (!options.dryRun && (result.evicted.length || result.failures.length || result.code)) {
    recordDiskBudgetLedger(options.root || process.cwd(), {
      operation: "consume-then-evict",
      stage: options.stage || null,
      episode: options.episode || null,
      lifetime: Array.isArray(options.lifetime) ? options.lifetime : [options.lifetime],
      status: result.ok ? "completed" : "blocked",
      code: result.code || null,
      reason: result.reason || null,
      freedBytes: result.freedBytes,
      evicted: result.evicted,
      failures: result.failures,
    }, options.config || loadDiskBudgetConfig(options.root || process.cwd()));
  }
  return result;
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
    classification: plan.probe.ok && availableAfterEviction >= plan.targetBytes ? null : plan.classification || "disk_budget_insufficient",
    detail: {
      classification: plan.probe.ok && availableAfterEviction >= plan.targetBytes ? null : plan.classification || "disk_budget_insufficient",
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

export function recordDiskBudgetLedger(root, entry, config = loadDiskBudgetConfig(root)) {
  const relative = normalizeRel(config.ledgerPath || "build/disk_budget_ledger.jsonl");
  const file = path.resolve(rootPath(root), relative);
  if (!inside(root, file)) throw new Error("disk budget ledger must stay inside root");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ schemaVersion: 2, kind: "disk-budget-eviction", recordedAt: new Date().toISOString(), ...entry })}\n`);
  return { path: relative, sha256: cryptoHashFile(file) };
}

function cryptoHashFile(file) {
  return crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function formatDiskBudgetReport(result) {
  return {
    schemaVersion: 2,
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
