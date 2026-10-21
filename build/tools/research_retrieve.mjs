#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {assessClaimSources} from "./lib/claim_sources.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {htmlToResearchText, MAX_SOURCE_BYTES, MAX_RESEARCH_QUERIES, ResearchTransportError} from "./lib/research_evidence.mjs";
import {
  authorQueries,
  buildDelta,
  classifyResearchSource,
  discoverSources,
  extractClaims,
  ledgerSeedUrls,
  pageMentionsAnchor,
  researchAnchor,
  fetchCachedText,
  readCachedResearchText,
  selectCandidatePageUrls,
} from "./lib/research_retrieval.mjs";
import {runLlmTask} from "./lib/llm_client.mjs";
import {loadEnv} from "./lib/env.mjs";
import {authoringCallCeiling} from "./lib/authoring_call_ceilings.mjs";
import {mergeResearchEpisode} from "./merge_research_evidence.mjs";
import {readChannelProfile, resolveResearchPlaceholder} from "./lib/channel_research.mjs";

const ROOT = process.cwd();
const MIN_HOST_INTERVAL_MS = 1000;
const SOURCE_TIMEOUT_MS = 15_000;
const MAX_QUERY_CALLS = 3;
const MAX_EXTRACT_CALLS = 400;
export const STRUCTURED_REPLY_ATTEMPTS = 2;
const STRUCTURED_REPLY_RETRY_CLASSES = new Set(["invalid-structured-completion", "truncated-completion"]);

function argument(argv, name, fallback = null) {
  const index = argv.indexOf(name);
  return index < 0 ? fallback : (argv[index + 1] ?? fallback);
}

function parseJsonArgument(value, label) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`missing ${label}`);
  if (value.trim().startsWith("{") || value.trim().startsWith("[")) {
    try { return JSON.parse(value); }
    catch (error) { throw new Error(`${label} is invalid JSON: ${error.message}`); }
  }
  const file = path.resolve(value);
  if (!fs.existsSync(file)) throw new Error(`${label} file is missing`);
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} file is invalid JSON: ${error.message}`); }
}

function readJson(file, label) {
  try { return JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "")); }
  catch (error) { throw new Error(`${label} is missing or invalid JSON: ${error.message}`); }
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  fs.renameSync(temporary, file);
}

function isPublicUrl(value) {
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test")) return false;
  const family = net.isIP(host);
  if (family === 4) {
    const [a, b] = host.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224);
  }
  if (family === 6) return !(host === "::1" || host === "::" || /^fe[89ab]/i.test(host) || /^f[cd]/i.test(host) || host.startsWith("::ffff:127."));
  return true;
}

// Unidentified clients get 10 requests/minute per Wikimedia host; pace them at one per 6.5 s so A02 never trips the limit.
export const WIKIMEDIA_UNIDENTIFIED_INTERVAL_MS = 6_500;
const WIKIMEDIA_HOST = /(?:^|\.)(?:wikipedia|wikimedia|wikidata|wikisource|wiktionary)\.org$/iu;
export function hostIntervalMs(host, userAgent = DEFAULT_RESEARCH_USER_AGENT) {
  return WIKIMEDIA_HOST.test(host) && userAgent === DEFAULT_RESEARCH_USER_AGENT ? WIKIMEDIA_UNIDENTIFIED_INTERVAL_MS : MIN_HOST_INTERVAL_MS;
}

export function createPoliteRequest(fetchImpl = globalThis.fetch, intervalFor = () => MIN_HOST_INTERVAL_MS) {
  const lastStartByHost = new Map();
  const tailsByHost = new Map();
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  return async function politeRequest(url, options) {
    const host = new URL(url).hostname.toLowerCase();
    const previous = tailsByHost.get(host) || Promise.resolve();
    let release;
    const current = new Promise(resolve => { release = resolve; });
    tailsByHost.set(host, previous.then(() => current));
    await previous;
    const wait = Math.max(0, intervalFor(host) - (Date.now() - (lastStartByHost.get(host) || 0)));
    if (wait) await delay(wait);
    lastStartByHost.set(host, Date.now());
    try { return await fetchImpl(url, options); }
    finally { release(); }
  };
}

function contentAsText(response, body) {
  const contentType = String(response.headers?.get?.("content-type") || "text/html").toLowerCase();
  if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) return htmlToResearchText(body);
  if (contentType.includes("text/plain")) return body.replace(/\s+/g, " ").trim();
  if (contentType.includes("application/json") || contentType.includes("text/json")) return body;
  return null;
}

// Transient source/endpoint failures (rate limits, gateway errors, dropped connections) are waited out before they can fail
// A02: one Wikimedia burst 429 aborted all of EP001 A02 (2026-10-21). Retry-After is honoured within bounds; the last result is
// returned unchanged, so a persistent failure still surfaces as the typed retryable stop.
export const TRANSIENT_FETCH_STATUSES = new Set([0, 408, 425, 429, 500, 502, 503, 504]);
export const TRANSIENT_FETCH_DELAYS_MS = Object.freeze([5_000, 15_000, 45_000]);
const MAX_RETRY_AFTER_MS = 120_000;

export function parseRetryAfterMs(value, now = Date.now()) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  if (/^\d+$/u.test(raw)) return Number(raw) * 1000;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

export function withTransientRetry(fetchText, {sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), delays = TRANSIENT_FETCH_DELAYS_MS} = {}) {
  return async function fetchTextWithRetry(url) {
    let result = await fetchText(url);
    for (const delay of delays) {
      if (result?.ok || !TRANSIENT_FETCH_STATUSES.has(Number(result?.status || 0))) return result;
      const hinted = Number.isFinite(result?.retryAfterMs) ? Math.min(MAX_RETRY_AFTER_MS, Math.max(delay, result.retryAfterMs)) : delay;
      await sleep(hinted);
      result = await fetchText(url);
    }
    return result;
  };
}

// Wikimedia limits clients without contact details in their User-Agent to 10 requests per minute (Wikimedia APIs/Rate_limits,
// 2026); a compliant agent (name/version plus a contact URL or email) gets 200. A02 makes ~100 Wikimedia calls, so the unidentified
// default hit 429 after eight searches (EP001 2026-10-21). The project's configured DOCUMENTARY_USER_AGENT (already required by
// the Wikimedia media provider) is used when it carries a contact; otherwise the bare default stays (and the retry waits it out).
export const DEFAULT_RESEARCH_USER_AGENT = "WassupDocResearchRetriever/1.0";
export function researchUserAgent(env = {}) {
  const configured = String(env.DOCUMENTARY_USER_AGENT || "").trim();
  return /^[^\s()]+\/[^\s()]+ \([^)]*(?:https?:\/\/|@)[^)]*\)/u.test(configured) && !/PENDING/iu.test(configured) ? configured : DEFAULT_RESEARCH_USER_AGENT;
}

function createTextFetcher(politeRequest, userAgent = DEFAULT_RESEARCH_USER_AGENT) {
  return async function fetchText(url) {
    let current;
    try {
      current = new URL(url);
      if (!isPublicUrl(current.href)) return {ok: false, status: 0, text: "", finalUrl: String(url)};
    } catch { return {ok: false, status: 0, text: "", finalUrl: String(url)}; }
    for (let hop = 0; hop <= 3; hop += 1) {
      let response;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(new Error("research fetch timed out")), SOURCE_TIMEOUT_MS);
      try {
        response = await politeRequest(current.href, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: {accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9", "user-agent": userAgent, "api-user-agent": userAgent},
        });
      } catch {
        return {ok: false, status: 0, text: "", finalUrl: current.href};
      } finally { clearTimeout(timer); }
      const status = Number(response?.status || 0);
      if (status >= 300 && status < 400) {
        const location = response.headers?.get?.("location");
        if (!location || hop === 3) return {ok: false, status, text: "", finalUrl: current.href};
        try {
          const redirected = new URL(location, current);
          if (!isPublicUrl(redirected.href)) return {ok: false, status, text: "", finalUrl: current.href};
          current = redirected;
          continue;
        } catch { return {ok: false, status, text: "", finalUrl: current.href}; }
      }
      if (status < 200 || status >= 300) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"));
        return {ok: false, status, text: "", finalUrl: current.href, ...(retryAfterMs == null ? {} : {retryAfterMs})};
      }
      const contentType = String(response.headers?.get?.("content-type") || "text/html").toLowerCase();
      if (!(contentType.includes("text/html") || contentType.includes("application/xhtml+xml") || contentType.includes("text/plain") || contentType.includes("application/json") || contentType.includes("text/json")))
        return {ok: false, status, text: "", finalUrl: current.href};
      let body;
      try {
        const bytes = Buffer.from(await response.arrayBuffer());
        if (bytes.byteLength > MAX_SOURCE_BYTES) return {ok: false, status, text: "", finalUrl: current.href};
        body = bytes.toString("utf8");
      } catch { return {ok: false, status, text: "", finalUrl: current.href}; }
      const normalized = contentAsText(response, body);
      if (normalized === null) return {ok: false, status, text: "", finalUrl: current.href};
      return {ok: true, status, text: normalized, finalUrl: current.href};
    }
    return {ok: false, status: 0, text: "", finalUrl: current.href};
  };
}

function readLedgerSources(root, episode) {
  try {
    const profile = readChannelProfile(root);
    const relative = resolveResearchPlaceholder(root, "{channelProfile.research.sourcesFile}", episode, profile);
    const file = relative ? path.join(root, ...relative.split("/")) : null;
    if (!file || !fs.existsSync(file)) return [];
    const document = JSON.parse(fs.readFileSync(file, "utf8"));
    return Array.isArray(document) ? document : Array.isArray(document?.sources) ? document.sources : [];
  } catch { return []; }
}

export function createModelCaller({root, episode, routing, supervisorPolicy, runTask = runLlmTask}) {
  const used = new Map();
  return async function callModel(task, {system, user, responseJsonSchema = null} = {}) {
    const route = routing.tasks?.[task];
    const maxCalls = authoringCallCeiling(supervisorPolicy, task);
    const expectedLimit = task === "research-queries" ? MAX_QUERY_CALLS : MAX_EXTRACT_CALLS;
    if (!route || !Number.isInteger(maxCalls) || maxCalls < 1 || maxCalls > expectedLimit) throw new Error(`${task} route or call ceiling is missing or invalid`);
    let result = null;
    // A malformed or truncated structured reply from a bulk (non-creative) route is retried once on the same route; each
    // attempt counts against the episode call ceiling. A second failure still fails closed.
    const attempts = route.provider === "claude-local" ? 1 : STRUCTURED_REPLY_ATTEMPTS;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const usedCount = used.get(task) || 0;
      if (usedCount >= maxCalls) throw new Error(`${task} exceeded its configured episode call ceiling`);
      used.set(task, usedCount + 1);
      result = await runTask(root, task, {
        systemText: system,
        userText: user,
        jsonMode: true,
        ...(responseJsonSchema ? {responseJsonSchema} : {}),
        episode,
        // Output capacity is the provider/model capability (llm_routing providerOutputLimits / geminiModelLimits), never the
        // task's own maxTokens: passing it here left no room for the 35% headroom and rejected every call (EP001 A02 2026-10-21).
        ...(route.provider === "claude-local" ? {creativeCallBudget: {taskName: task, maxCalls}} : {}),
      });
      if (!STRUCTURED_REPLY_RETRY_CLASSES.has(String(result?.errorClass || ""))) break;
    }
    if (!result || result.fallback || typeof result.text !== "string" || !result.text.trim()) {
      const failure = String(result?.errorClass || result?.code || "no completion").replace(/[^A-Za-z0-9_.-]/g, "_").slice(0, 80);
      throw new Error(`${task} failed on its configured route (${failure})`);
    }
    return result.text;
  };
}

function normalizeReusableQueries(plan) {
  if (!Array.isArray(plan?.items) || plan.items.length < 1 || plan.items.length > 60) throw new Error("existing evidence_queries.json must contain 1 to 60 items");
  const ids = new Set();
  return plan.items.map((row, index) => {
    const id = String(row?.id || "").trim();
    const query = String(row?.query || "").trim();
    if (!id || !query || ids.has(id)) throw new Error(`existing query row ${index + 1} is malformed or duplicated`);
    ids.add(id);
    return {
      id,
      query,
      subject: String(row.subject || query).trim(),
      evidenceIntent: String(row.evidenceIntent || query).trim(),
      preferredSourceTypes: Array.isArray(row.preferredSourceTypes) ? row.preferredSourceTypes.filter(value => typeof value === "string" && value.trim()).map(value => value.trim()) : [],
      sourceUrls: Array.isArray(row.sourceUrls) ? row.sourceUrls.filter(value => typeof value === "string" && value.trim()).map(value => value.trim()) : [],
    };
  });
}

async function mapLimit(rows, limit, worker) {
  const output = new Array(rows.length);
  let next = 0;
  let failure = null;
  await Promise.all(Array.from({length: Math.min(limit, rows.length)}, async () => {
    while (true) {
      if (failure) return;
      const index = next++;
      if (index >= rows.length) return;
      try { output[index] = await worker(rows[index], index); }
      catch (error) { failure ||= error; return; }
    }
  }));
  if (failure) throw failure;
  return output;
}

function writeResearchPlanWithExistingProducer(root, queryPlanRelative) {
  const script = path.join(root, "build", "tools", "research_evidence_generic.mjs");
  const result = spawnSync(process.execPath, [script, "--input", queryPlanRelative], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    timeout: 30_000,
  });
  if (result.error || result.status !== 0) throw new Error("deterministic research plan preflight failed");
}

function sourceCounts(delta) {
  const claims = delta.claims.filter(row => row.status === "verified").map(row => ({
    id: row.id,
    status: row.status,
    sourceIds: row.support.map(support => support.source_id),
  }));
  const nonTertiarySources = delta.sources.filter(source => classifyResearchSource(source.url) !== "tertiary");
  const {violations} = assessClaimSources({claims, sources: nonTertiarySources, beats: []});
  const insufficient = new Set(violations.filter(row => row.rule === "two-independent-sources").map(row => row.claimId));
  return {
    candidates: delta.claims.length,
    verifiedClaims: delta.claims.filter(row => row.status === "verified").length,
    independentlyVerifiedClaims: claims.filter(row => !insufficient.has(String(row.id))).length,
  };
}

export async function runResearchRetrieveCli(argv = process.argv.slice(2), {root = process.cwd(), fetchImpl = globalThis.fetch} = {}) {
  const episode = String(argument(argv, "--episode", "")).trim().toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("usage: node build/tools/research_retrieve.mjs --episode EP### --topic <json> [--outline <json>] [--max-queries N]");
  const episodeDir = path.join(root, "research", episode);
  const queryPlanRelative = `research/${episode}/evidence_queries.json`;
  const queryPlanFile = path.join(root, ...queryPlanRelative.split("/"));
  const deltaRelative = `research/${episode}/candidate_ledger_delta.json`;
  const maxArg = argument(argv, "--max-queries", String(MAX_RESEARCH_QUERIES));
  const requestedMax = Number(maxArg);
  if (!Number.isInteger(requestedMax) || requestedMax < 1) throw new Error("--max-queries must be a positive integer");
  const maxQueries = Math.min(requestedMax, MAX_RESEARCH_QUERIES);
  const existingPlan = fs.existsSync(queryPlanFile) ? readJson(queryPlanFile, "existing evidence query plan") : null;
  let queries;
  let topic = null;
  if (existingPlan) {
    if (String(existingPlan.episode || "").toUpperCase() !== episode) throw new Error("existing evidence query plan belongs to a different episode");
    queries = normalizeReusableQueries(existingPlan).slice(0, maxQueries);
  } else {
    const topicArgument = argument(argv, "--topic");
    if (!topicArgument) throw new Error("--topic is required when no existing evidence query plan is present");
    topic = parseJsonArgument(topicArgument, "--topic");
    const outlineArgument = argument(argv, "--outline");
    const outline = outlineArgument ? parseJsonArgument(outlineArgument, "--outline") : null;
    const routing = readJson(path.join(root, "build", "config", "llm_routing.json"), "LLM routing");
    const supervisorPolicy = readJson(path.join(root, "production", "SUPERVISOR_POLICY.json"), "supervisor policy");
    const callModel = createModelCaller({root, episode, routing, supervisorPolicy});
    queries = (await authorQueries({topic, outline, callModel})).slice(0, maxQueries);
  }
  if (!queries.length) throw new Error("the current query plan has no queries");
  fs.mkdirSync(episodeDir, {recursive: true});
  writeJsonAtomic(queryPlanFile, {schemaVersion: 1, episode, ...(existingPlan?.domainStrategy ? {domainStrategy: existingPlan.domainStrategy} : {}), items: queries});
  writeResearchPlanWithExistingProducer(root, queryPlanRelative);
  const currentPlan = readJson(queryPlanFile, "normalized evidence query plan");
  const planHash = sha256(fs.readFileSync(queryPlanFile));

  const routing = readJson(path.join(root, "build", "config", "llm_routing.json"), "LLM routing");
  const supervisorPolicy = readJson(path.join(root, "production", "SUPERVISOR_POLICY.json"), "supervisor policy");
  const callModel = createModelCaller({root, episode, routing, supervisorPolicy});
  const userAgent = researchUserAgent({...loadEnv(root), ...process.env});
  const politeRequest = createPoliteRequest(fetchImpl, host => hostIntervalMs(host, userAgent));
  const fetchText = withTransientRetry(createTextFetcher(politeRequest, userAgent));
  let pagesFetched = 0;
  let cacheHits = 0;
  // The topic anchor (topic_winner.json, A02's declared input) steers discovery and admits only pages that name the topic.
  const topicFile = path.join(episodeDir, "topic_winner.json");
  const anchor = researchAnchor(topic || (fs.existsSync(topicFile) ? readJson(topicFile, "topic winner") : null));
  let pagesOffTopic = 0;
  // Known primary sources from the episode's verified ledger seed each query, so extraction reaches official pages even when web
  // search is weak; discovery still adds new pages after them.
  const ledgerSources = readLedgerSources(root, episode);
  let seededQueries = 0;
  const perQueryResults = await mapLimit(currentPlan.items, 4, async query => {
    const seeds = ledgerSeedUrls(query, ledgerSources);
    if (seeds.length) seededQueries += 1;
    const seeded = {...query, sourceUrls: [...new Set([...(query.sourceUrls || []), ...seeds])]};
    const urls = selectCandidatePageUrls(await discoverSources({query: seeded, fetchText, anchor}));
    const pages = [];
    for (const url of urls) {
      const result = await fetchCachedText({root, url, fetchText, onCacheHit: () => { cacheHits += 1; }});
      const status = Number(result?.status || 0);
      if (!result?.ok && (status === 0 || [408, 425, 429].includes(status) || status >= 500))
        throw new ResearchTransportError(`research source page returned retryable HTTP ${status || "unknown"}`, {status: status || null, url});
      if (!result?.ok || typeof result.text !== "string" || !result.text) continue;
      pagesFetched += 1;
      if (!pageMentionsAnchor(result.text, anchor)) { pagesOffTopic += 1; continue; }
      const candidates = await extractClaims({query, page: {url, text: result.text}, callModel});
      pages.push({url, finalUrl: result.finalUrl, text: result.text, sourceTier: classifyResearchSource(url), candidates});
    }
    return {queryId: query.id, pages};
  });

  const delta = buildDelta({episode, queries: currentPlan.items, perQueryResults, queryPlanSha256: planHash});
  writeJsonAtomic(path.join(root, ...deltaRelative.split("/")), delta);
  const cacheAwareVerifierFetch = async (url, options = {}) => {
    const cached = readCachedResearchText(root, url);
    if (cached !== null) return new Response(cached, {status: 200, headers: {"content-type": "text/plain; charset=utf-8"}});
    const headers = {...Object.fromEntries(new Headers(options.headers || {})), "user-agent": userAgent, "api-user-agent": userAgent};
    return politeRequest(url, {...options, headers});
  };
  const merged = await mergeResearchEpisode({root, inputPath: deltaRelative, fetchImpl: cacheAwareVerifierFetch});
  const counts = sourceCounts(delta);
  console.log(`RESEARCH RETRIEVAL COMPLETE: queries=${currentPlan.items.length}, pages fetched=${pagesFetched}, off-topic skipped=${pagesOffTopic}, ledger-seeded queries=${seededQueries}, anchor=${JSON.stringify(anchor)}, cache reused=${cacheHits}, candidates=${counts.candidates}, verified claims=${counts.verifiedClaims}, claims with >=2 independent verified sources=${counts.independentlyVerifiedClaims}, merged verified ledger claims=${merged.statusCounts.verified}`);
  return {queries: currentPlan.items.length, pagesFetched, pagesOffTopic, anchor, cacheHits, ...counts, merge: merged};
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    verifyGateIntegrity("research_retrieve.mjs");
    await runResearchRetrieveCli(process.argv.slice(2), {root: ROOT});
  } catch (error) {
    const message = String(error?.message || "research retrieval failed").replace(/[\r\n]+/g, " ").slice(0, 500);
    if (error instanceof ResearchTransportError) {
      console.error("FAILURE_CLASSIFICATION=provider-retryable");
      console.error("PROVIDER=web-research-source-fetch");
      process.exitCode = 75;
    }
    console.error(`RESEARCH RETRIEVAL FAILED: ${message}`);
    if (!process.exitCode) process.exitCode = 1;
  }
}
