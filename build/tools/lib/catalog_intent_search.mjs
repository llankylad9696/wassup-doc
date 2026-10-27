import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {reuseValueHash} from "./reuse_identity.mjs";

// UPSTREAM-DOCS: https://hyperframes.heygen.com/developers/catalog-search and https://hyperframes.heygen.com/packages/cli — selection uses the pinned `catalog --query --type --json` envelope and records its answered tier.

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const searchable = value => String(value ?? "")
  .replace(/[\u2018\u201c][^\u2019\u201d]*[\u2019\u201d]/g, " ")
  .replace(/"[^\"]*"|'[^']*'|“[^”]*”|‘[^’]*’|`[^`]*`/g, " ")
  .replace(/[0-9]+(?:[.,:/-][0-9]+)*/g, " ")
  .replace(/[^A-Za-z\s]/g, " ")
  .replace(/\s+/g, " ").trim();

export function catalogQueryForUnit(unit = {}) {
  const values = [unit.visual_intent, unit.visualIntent, unit.cue, unit.assetClass, unit.asset_class];
  return searchable(values.flatMap(value => Array.isArray(value) ? value : [value]).filter(value => typeof value === "string").join(" "));
}

function searchPolicy(root) {
  const value = readJson(path.join(root, "build/config/catalog_search_policy.json"));
  if (value?.schemaVersion !== 1 || typeof value.onDevice !== "boolean" || typeof value.sendSearchMissReports !== "boolean" ||
      !Number.isInteger(value.maxResultsPerQuery) || value.maxResultsPerQuery < 1 || value.maxResultsPerQuery > 24) {
    throw new Error("catalog-search-policy-invalid");
  }
  return value;
}

function cliIdentity(root) {
  const packageFile = path.join(root, "node_modules/hyperframes/package.json");
  const packageDoc = readJson(packageFile);
  const version = String(packageDoc.version || "");
  const bin = typeof packageDoc.bin === "string" ? packageDoc.bin : packageDoc.bin?.hyperframes || "bin/hyperframes.mjs";
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error("catalog-cli-version-unavailable");
  const manifestFile = path.join(root, "build/config/hyperframes_registry_hashes.json");
  if (!fs.existsSync(manifestFile)) throw new Error("catalog-registry-manifest-unavailable");
  return {version, cli: path.resolve(root, "node_modules/hyperframes", bin), registryManifestHash: sha256(fs.readFileSync(manifestFile))};
}

function cacheFile(root, identity) {
  return path.join(root, "build/cache/catalog_search", `${reuseValueHash(identity)}.json`);
}

function readCached(root, baseIdentity, allowedTiers) {
  for (const tier of allowedTiers) {
    const file = cacheFile(root, {...baseIdentity, tier});
    if (!fs.existsSync(file)) continue;
    try {
      const record = readJson(file);
      if (record?.identity?.tier === tier && record?.evidence?.tier === tier) {
        return {...record.evidence, cacheHit: true};
      }
    } catch { /* A corrupt disposable cache entry is replaced by a fresh CLI response. */ }
  }
  return null;
}

function normalizeEnvelope(envelope, {query, type, maxResults}) {
  if (!envelope || !["words", "on-device"].includes(envelope.tier) || !Array.isArray(envelope.results)) throw new Error("catalog-cli-envelope-invalid");
  const results = envelope.results.slice(0, maxResults).map((row, index) => {
    const name = String(row?.name || row?.id || "").trim();
    const rowType = String(row?.type || row?.kind || type).trim().toLowerCase();
    if (!name || !["block", "component"].includes(rowType)) throw new Error("catalog-cli-result-invalid");
    return {name, type: rowType, rank: index + 1};
  });
  return {
    query, type, tier: envelope.tier, tier_detail: envelope.tier_detail ?? null,
    dropped: Number.isFinite(Number(envelope.dropped)) ? Number(envelope.dropped) : 0,
    unindexed: Number.isFinite(Number(envelope.unindexed)) ? Number(envelope.unindexed) : 0,
    shown: Number.isFinite(Number(envelope.shown)) ? Number(envelope.shown) : envelope.results.length,
    total: Number.isFinite(Number(envelope.total)) ? Number(envelope.total) : null,
    report_gap: typeof envelope.report_gap === "string" ? envelope.report_gap : null,
    warnings: Array.isArray(envelope.warnings) ? envelope.warnings.map(String) : [],
    ...(Number.isFinite(Number(envelope.top_score)) ? {top_score: Number(envelope.top_score)} : {}),
    results,
  };
}

function writeCache(file, identity, evidence) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify({identity, evidence}, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temp, file);
}

/** Search the official pinned CLI. Search-miss feedback is returned as evidence and is never executed here. */
export function searchCatalog({root = process.cwd(), query = "", type, unit = null, run = spawnSync, useCache = true} = {}) {
  let policy, cli;
  try { policy = searchPolicy(root); cli = cliIdentity(root); }
  catch (error) { return {tier: "unavailable", error: String(error?.message || "catalog-search-configuration-unavailable")}; }
  const normalizedQuery = searchable(query || catalogQueryForUnit(unit || {}));
  if (!['block', 'component'].includes(type)) return {tier: "unavailable", error: "catalog-search-type-invalid"};
  if (!normalizedQuery) return {query: "", type, tier: "skipped", reason: "no-searchable-words", tier_detail: "not-run", dropped: 0, unindexed: 0, shown: 0, total: 0, report_gap: null, warnings: [], results: []};
  const baseIdentity = {query: normalizedQuery, type, cliVersion: cli.version, registryManifestHash: cli.registryManifestHash};
  const allowedTiers = policy.onDevice ? ["on-device", "words"] : ["words"];
  if (useCache) {
    const cached = readCached(root, baseIdentity, allowedTiers);
    if (cached) return cached;
  }
  const args = [cli.cli, "catalog", "--query", normalizedQuery, "--type", type, "--json"];
  if (policy.onDevice) args.push("--on-device", "-y");
  let result;
  try { result = run(process.execPath, args, {cwd: root, encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024, shell: false, windowsHide: true, env: {...process.env, npm_config_ignore_scripts: "true"}}); }
  catch { return {query: normalizedQuery, type, tier: "unavailable", error: "catalog-cli-start-failed"}; }
  if (result?.error || result?.status !== 0) return {query: normalizedQuery, type, tier: "unavailable", error: result?.error ? "catalog-cli-start-failed" : `catalog-cli-exit-${Number.isInteger(result?.status) ? result.status : "unknown"}`};
  let envelope;
  try { envelope = JSON.parse(result.stdout || ""); }
  catch { return {query: normalizedQuery, type, tier: "unavailable", error: "catalog-cli-json-invalid"}; }
  let evidence;
  try { evidence = normalizeEnvelope(envelope, {query: normalizedQuery, type, maxResults: policy.maxResultsPerQuery}); }
  catch (error) { return {query: normalizedQuery, type, tier: "unavailable", error: String(error?.message || "catalog-cli-envelope-invalid")}; }
  if (useCache) {
    try { writeCache(cacheFile(root, {...baseIdentity, tier: evidence.tier}), {...baseIdentity, tier: evidence.tier}, evidence); }
    catch { return {query: normalizedQuery, type, tier: "unavailable", error: "catalog-search-cache-write-failed"}; }
  }
  return {...evidence, cacheHit: false};
}
