import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import {sourceIndependenceKey} from "./claim_sources.mjs";
import {MAX_RESEARCH_QUERIES, ResearchTransportError} from "./research_evidence.mjs";

export const RESEARCH_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_CLOCK_SKEW_MS = 5_000;
export const MAX_DISCOVERED_URLS_PER_QUERY = 8;
const MAX_SEARCH_ROWS_PER_QUERY = 3;
const MAX_QUOTE_CHARS = 300;
const MAX_EXTRACTION_TEXT_CHARS = 120_000;
const NEWSPAPER_DOMAINS = Object.freeze([
  "nytimes.com", "washingtonpost.com", "wsj.com", "usatoday.com", "latimes.com",
  "reuters.com", "apnews.com", "bbc.com", "bbc.co.uk", "theguardian.com", "npr.org",
  "abcnews.go.com", "nbcnews.com", "cbsnews.com", "politico.com", "time.com",
]);

const text = value => typeof value === "string" ? value.trim() : "";
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const unique = values => [...new Set(values)];

function isPublicHostname(hostname) {
  const host = String(hostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || host.endsWith(".test")) return false;
  const family = net.isIP(host);
  if (family === 4) {
    const [a, b] = host.split(".").map(Number);
    return !(a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224);
  }
  if (family === 6) return !(host === "::1" || host === "::" || /^fe[89ab]/i.test(host) || /^f[cd]/i.test(host) || host.startsWith("::ffff:127."));
  return true;
}

function canonicalHttpsUrl(value) {
  let parsed;
  try { parsed = new URL(String(value || "")); } catch { return null; }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || !isPublicHostname(parsed.hostname)) return null;
  parsed.hash = "";
  return parsed.href;
}

function parseModelJson(value) {
  const source = text(value).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try { return JSON.parse(source); } catch { /* allow a short prose envelope around one JSON value */ }
  for (let start = 0; start < source.length; start += 1) {
    if (source[start] !== "{" && source[start] !== "[") continue;
    const stack = [];
    let quoted = false, escaped = false;
    for (let index = start; index < source.length; index += 1) {
      const ch = source[index];
      if (quoted) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') quoted = false;
        continue;
      }
      if (ch === '"') { quoted = true; continue; }
      if (ch === "{" || ch === "[") stack.push(ch);
      else if (ch === "}" || ch === "]") {
        const expected = ch === "}" ? "{" : "[";
        if (stack.pop() !== expected) break;
        if (!stack.length) return JSON.parse(source.slice(start, index + 1));
      }
    }
  }
  throw new Error("model response did not contain valid JSON");
}

function queryFacets(rows) {
  const joined = rows.map(row => `${row.query} ${row.subject} ${row.evidenceIntent}`).join(" ").toLowerCase();
  return {
    who: /\b(who|person|people|individual|official|agency|organization|builder|designer|engineer|leader|inventor)\b/.test(joined),
    what: /\b(what|which|describe|description|definition|event|structure|feature|purpose|composition)\b/.test(joined),
    when: /\b(when|date|year|timeline|period|decade|century|opened|built|completed|founded)\b/.test(joined),
    where: /\b(where|location|place|site|region|country|state|city|geography|located)\b/.test(joined),
    howMany: /\b(how many|how much|count|quantity|number of|length|height|depth|capacity|cost|measurement|percent|percentage|rate)\b/.test(joined),
    why: /\b(why|cause|reason|purpose|because|motivated|intended)\b/.test(joined),
  };
}

function normalizeQueryRows(value) {
  const rows = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : Array.isArray(value?.queries) ? value.queries : null;
  if (!rows || rows.length < 20 || rows.length > 60) throw new Error("research-queries must return between 20 and 60 query rows");
  const ids = new Set();
  const normalized = rows.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) throw new Error(`research query row ${index + 1} must be an object`);
    const id = text(row.id) || `rq${String(index + 1).padStart(3, "0")}`;
    const query = text(row.query);
    const subject = text(row.subject) || query;
    const evidenceIntent = text(row.evidenceIntent);
    const preferredSourceTypes = Array.isArray(row.preferredSourceTypes) ? unique(row.preferredSourceTypes.map(text).filter(Boolean)) : [];
    const sourceUrls = Array.isArray(row.sourceUrls) ? unique(row.sourceUrls.map(value => canonicalHttpsUrl(value)).filter(Boolean)) : [];
    if (!query || !subject || !evidenceIntent || ids.has(id)) throw new Error(`research query row ${index + 1} has a missing field or duplicate id`);
    ids.add(id);
    return {id, query, subject, evidenceIntent, preferredSourceTypes, sourceUrls};
  });
  const facets = queryFacets(normalized);
  const missing = Object.entries(facets).filter(([, covered]) => !covered).map(([facet]) => facet);
  if (missing.length) throw new Error(`research-queries did not cover required evidence facets: ${missing.join(", ")}`);
  return normalized;
}

function collectExplicitSourceUrls(value, output = new Set()) {
  if (Array.isArray(value)) {
    for (const item of value) collectExplicitSourceUrls(item, output);
    return output;
  }
  if (!value || typeof value !== "object") return output;
  for (const [key, child] of Object.entries(value)) {
    if (key === "sourceUrls" && Array.isArray(child)) {
      for (const url of child) {
        const canonical = canonicalHttpsUrl(url);
        if (canonical) output.add(canonical);
      }
    }
    collectExplicitSourceUrls(child, output);
  }
  return output;
}

/** Author a bounded source-finding plan. The model supplies questions, never evidence or answers. */
export async function authorQueries({topic, outline = null, callModel} = {}) {
  if (typeof callModel !== "function") throw new Error("authorQueries requires an injected callModel");
  if (!topic || (typeof topic !== "object" && typeof topic !== "string")) throw new Error("authorQueries requires a topic object or string");
  const system = [
    "You are a research query planner. Return strict JSON only, as {\"items\":[...]}.",
    "Produce 20 to 60 distinct, answerable evidence queries covering who, what, when, where, how many, and why for the topic.",
    "Do not answer the queries, invent facts, invent citations, or claim that a source exists.",
    "Copy source URLs only when they are explicitly present in the supplied topic or outline; otherwise sourceUrls must be an empty array.",
    "Each row must contain id, query, subject, evidenceIntent, preferredSourceTypes (array), and sourceUrls (array).",
  ].join(" ");
  const user = JSON.stringify({topic, outline: outline ?? null});
  const response = await callModel("research-queries", {system, user});
  const allowedSourceUrls = collectExplicitSourceUrls([topic, outline]);
  return normalizeQueryRows(parseModelJson(response)).map(row => ({
    ...row,
    sourceUrls: row.sourceUrls.filter(url => allowedSourceUrls.has(url)),
  }));
}

function hostMatches(hostname, domain) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  return host === domain || host.endsWith(`.${domain}`);
}

function isAllowedReferenceUrl(value) {
  const canonical = canonicalHttpsUrl(value);
  if (!canonical) return false;
  const host = new URL(canonical).hostname.toLowerCase();
  return host.endsWith(".gov") || host === "gov" || host.endsWith(".mil") || host === "mil"
    || host.endsWith(".edu") || host === "edu"
    || ["archive.org", "loc.gov", "nps.gov", "usbr.gov", "britannica.com", "smithsonianmag.com", ...NEWSPAPER_DOMAINS].some(domain => hostMatches(host, domain));
}

function parseApiResponse(response, url) {
  if (!response?.ok || typeof response.text !== "string") {
    const status = Number(response?.status || 0);
    if (status === 0 || [408, 425, 429].includes(status) || status >= 500)
      throw new ResearchTransportError(`research discovery endpoint returned retryable HTTP ${status || "unknown"}`, {status: status || null, url});
    return null;
  }
  try { return JSON.parse(response.text); }
  catch { throw new Error("research discovery endpoint returned malformed JSON"); }
}

/** Discover at most eight HTTPS page URLs. Network activity is supplied entirely by fetchText. */
// Discovery searches with the topic anchor plus the query's concise subject. Full question sentences ("Why did the United States
// federal government decide to build a large dam ...") matched unrelated Wikipedia articles, whose external links then filled A02
// with irrelevant pages (EP001 2026-10-21: 2 of 47 fetched pages yielded claims).
export function researchAnchor(topic) {
  const id = text(topic?.id || topic?.topicId);
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id)) return id.split("-").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ");
  return text(topic?.anchor || topic?.title);
}

/** True when the page names the topic: the anchor phrase, or every distinctive anchor word. No anchor admits every page. */
export function pageMentionsAnchor(pageText, anchor) {
  const phrase = text(anchor).toLowerCase();
  if (!phrase) return true;
  const body = String(pageText || "").toLowerCase();
  if (body.includes(phrase)) return true;
  const words = phrase.split(/[^a-z0-9]+/u).filter(word => word.length >= 3);
  return words.length > 0 && words.every(word => new RegExp(`\\b${word}\\b`, "u").test(body));
}

const SEED_STOPWORDS = new Set(["about", "after", "also", "been", "before", "between", "build", "built", "dam", "dams", "does", "during",
  "from", "have", "hoover", "into", "much", "over", "than", "that", "their", "them", "then", "there", "these", "they", "this", "were",
  "what", "when", "where", "which", "while", "with", "would", "first", "many", "used", "made", "project"]);
function seedTokens(value) {
  return new Set(String(value || "").toLowerCase().split(/[^a-z0-9]+/u).filter(word => word.length >= 4 && !SEED_STOPWORDS.has(word)));
}

/** Primary sources already in the episode's verified ledger that match a query (title/locator/type word overlap >= 2). */
export function ledgerSeedUrls(query, ledgerSources = [], {max = 2} = {}) {
  const wanted = seedTokens(`${text(query?.subject)} ${text(query?.query)}`);
  if (!wanted.size) return [];
  return ledgerSources.flatMap(source => {
    const url = canonicalHttpsUrl(source?.url);
    if (!url || sourceTier(url) !== "primary") return [];
    const have = seedTokens(`${text(source.title)} ${text(source.locator)} ${text(source.type)}`);
    const score = [...wanted].filter(word => have.has(word)).length;
    return score >= 2 ? [{url, score}] : [];
  }).sort((left, right) => right.score - left.score || left.url.localeCompare(right.url)).slice(0, max).map(row => row.url);
}

export function discoverySearchText(row, anchor = "") {
  const subject = text(row?.subject) || text(row?.query);
  const phrase = text(anchor);
  if (!phrase) return text(row?.query);
  return subject.toLowerCase().includes(phrase.toLowerCase()) ? subject : `"${phrase}" ${subject}`;
}

export async function discoverSources({query, fetchText: fetchTextInjected, anchor = ""} = {}) {
  if (typeof fetchTextInjected !== "function") throw new Error("discoverSources requires an injected fetchText");
  const row = typeof query === "string" ? {query, sourceUrls: []} : query;
  const queryText = text(row?.query);
  if (!queryText) throw new Error("discoverSources requires a non-empty query");
  const urls = [];
  const add = value => {
    const canonical = canonicalHttpsUrl(value);
    if (canonical && !urls.includes(canonical) && urls.length < MAX_DISCOVERED_URLS_PER_QUERY) urls.push(canonical);
  };
  for (const url of Array.isArray(row.sourceUrls) ? row.sourceUrls : []) add(url);

  const wikiSearch = new URL("https://en.wikipedia.org/w/api.php");
  wikiSearch.searchParams.set("action", "query");
  wikiSearch.searchParams.set("list", "search");
  const searchText = discoverySearchText(row, anchor);
  wikiSearch.searchParams.set("srsearch", searchText);
  wikiSearch.searchParams.set("format", "json");
  wikiSearch.searchParams.set("srlimit", "3");
  let topTitle = "";
  const wikiResult = parseApiResponse(await fetchTextInjected(wikiSearch.href), wikiSearch.href);
  const hits = Array.isArray(wikiResult?.query?.search) ? wikiResult.query.search.slice(0, 3) : [];
  for (const hit of hits) {
    const title = text(hit?.title);
    if (!title) continue;
    if (!topTitle) topTitle = title;
    add(`https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`);
  }

  if (topTitle) {
    const externals = new URL("https://en.wikipedia.org/w/api.php");
    externals.searchParams.set("action", "parse");
    externals.searchParams.set("prop", "externallinks");
    externals.searchParams.set("page", topTitle);
    externals.searchParams.set("format", "json");
    externals.searchParams.set("exlimit", "max");
    const response = parseApiResponse(await fetchTextInjected(externals.href), externals.href);
    const links = Array.isArray(response?.parse?.externallinks) ? response.parse.externallinks : [];
    for (const link of links) if (isAllowedReferenceUrl(link)) add(link);
  }

  const archiveSearch = new URL("https://archive.org/advancedsearch.php");
  archiveSearch.searchParams.set("q", `${searchText} AND mediatype:texts`);
  for (const field of ["identifier", "title", "year"]) archiveSearch.searchParams.append("fl[]", field);
  archiveSearch.searchParams.set("rows", "3");
  archiveSearch.searchParams.set("output", "json");
  const archiveResult = parseApiResponse(await fetchTextInjected(archiveSearch.href), archiveSearch.href);
  const docs = Array.isArray(archiveResult?.response?.docs) ? archiveResult.response.docs.slice(0, 3) : [];
  for (const doc of docs) if (text(doc?.identifier)) add(`https://archive.org/details/${encodeURIComponent(text(doc.identifier))}`);
  return urls.slice(0, MAX_DISCOVERED_URLS_PER_QUERY);
}

function confidenceLabel(value) {
  if (typeof value === "number" && Number.isFinite(value)) return value >= 0.8 ? "high" : value >= 0.5 ? "medium" : "low";
  const label = text(value).toLowerCase();
  return ["high", "medium", "low"].includes(label) ? label : "";
}

// The extraction reply contract, sent to the provider as its native response schema. Plain JSON mode let free-tier
// flash-lite answer with a bare array ([]), which the strict object check rejected and which aborted all of A02 (EP001 2026-10-21).
export const RESEARCH_EXTRACT_SCHEMA = Object.freeze({
  type: "object",
  required: ["claims"],
  properties: {
    claims: {
      type: "array",
      items: {
        type: "object",
        required: ["claim", "quoted_passage", "locator", "confidence"],
        properties: {
          claim: {type: "string"},
          quoted_passage: {type: "string"},
          locator: {type: "string"},
          confidence: {type: "string", enum: ["high", "medium", "low"]},
        },
      },
    },
  },
});

/** Extract candidates and retain only quotes that occur literally in the supplied page text. */
export async function extractClaims({query, page, callModel} = {}) {
  if (typeof callModel !== "function") throw new Error("extractClaims requires an injected callModel");
  if (!page || typeof page.text !== "string" || !text(page.url)) throw new Error("extractClaims requires page.url and page.text");
  const queryRow = typeof query === "string" ? {query, subject: query, evidenceIntent: query} : query || {};
  const pageText = page.text.slice(0, MAX_EXTRACTION_TEXT_CHARS);
  const system = [
    "Extract factual claim candidates directly supported by the supplied source text. Return strict JSON only as {\"claims\":[...]}.",
    "Every row must contain claim, quoted_passage, locator, and confidence.",
    "quoted_passage must be copied exactly, character for character, from the supplied page text and be no longer than 300 characters.",
    "Use a visible heading or a numbered paragraph as locator. Do not paraphrase the quote, infer missing context, or use outside knowledge.",
    "If no factual claim is directly supported, return {\"claims\":[]}.",
  ].join(" ");
  const user = JSON.stringify({query: queryRow, pageUrl: page.url, pageText});
  const response = await callModel("research-extract", {system, user, responseJsonSchema: RESEARCH_EXTRACT_SCHEMA});
  const parsed = parseModelJson(response);
  const candidates = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.claims) ? parsed.claims : null;
  if (!candidates) throw new Error("research-extract response requires claims[]");
  return candidates.flatMap(candidate => {
    const claim = text(candidate?.claim);
    const quotedPassage = typeof candidate?.quoted_passage === "string" ? candidate.quoted_passage : "";
    const locator = text(candidate?.locator);
    const confidence = confidenceLabel(candidate?.confidence);
    if (!claim || !quotedPassage || quotedPassage.length > MAX_QUOTE_CHARS || !locator || !confidence || !page.text.includes(quotedPassage)) return [];
    return [{claim, quoted_passage: quotedPassage, locator, confidence}];
  });
}

function cachePath(root, url) {
  const key = sha256(String(url));
  return path.join(path.resolve(root), "build", "runtime", "research_cache", `${key}.txt`);
}

/** Return fresh cached text, or null when the URL has no usable cache entry. */
export function readCachedResearchText(root, url, now = Date.now()) {
  const file = cachePath(root, url);
  if (!fs.existsSync(file)) return null;
  try {
    const stat = fs.statSync(file);
    const current = now instanceof Date ? now.getTime() : Number(now);
    const age = current - stat.mtimeMs;
    // Windows file timestamps can lead Date.now() by a few milliseconds right after a write; a just-written entry is fresh, not
    // "from the future" (that rejected fresh entries intermittently, the test_w690n flake). Larger leads still fail closed.
    if (!Number.isFinite(current) || age < -CACHE_CLOCK_SKEW_MS || age >= RESEARCH_CACHE_TTL_MS || !stat.isFile()) return null;
    return fs.readFileSync(file, "utf8");
  } catch { return null; }
}

/** Cache only text, keyed by the exact source URL. Network access remains injected. */
export async function fetchCachedText({root = process.cwd(), url, fetchText: fetchTextInjected, now = Date.now(), onCacheHit} = {}) {
  if (typeof fetchTextInjected !== "function") throw new Error("fetchCachedText requires an injected fetchText");
  const canonical = canonicalHttpsUrl(url);
  if (!canonical) throw new Error("research page URL must be a public HTTPS URL");
  const cached = readCachedResearchText(root, canonical, now);
  if (cached !== null) {
    if (typeof onCacheHit === "function") onCacheHit(canonical);
    return {ok: true, status: 200, text: cached, finalUrl: canonical};
  }
  const result = await fetchTextInjected(canonical);
  if (!result?.ok || typeof result.text !== "string") return result;
  const file = cachePath(root, canonical);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temporary, result.text, {flag: "wx"});
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.rmSync(temporary, {force: true}); } catch {}
    if (!fs.existsSync(file)) throw error;
  }
  return {ok: true, status: result.status || 200, text: result.text, finalUrl: result.finalUrl || canonical};
}

// A Wayback copy is classified by the page it archived: web.archive.org itself is not a primary source for whatever it holds.
function archivedOriginal(url) {
  const parsed = new URL(url);
  if (parsed.hostname.toLowerCase() !== "web.archive.org") return null;
  const match = parsed.pathname.match(/^\/web\/[0-9a-z_*]+\/(https?:\/\/.+)$/iu);
  if (!match) return null;
  try { return new URL(match[1] + parsed.search); } catch { return null; }
}

function sourceTier(url) {
  const original = archivedOriginal(url);
  const host = (original || new URL(url)).hostname.toLowerCase();
  if (host === "en.wikipedia.org" || host.endsWith(".wikipedia.org")) return "tertiary";
  if (host.endsWith(".gov") || host.endsWith(".mil") || hostMatches(host, "archive.org")) return "primary";
  return "secondary";
}

export function classifyResearchSource(url) {
  const canonical = canonicalHttpsUrl(url);
  if (!canonical) throw new Error("source URL must be public HTTPS");
  return sourceTier(canonical);
}

function registrableDomain(hostname) {
  const labels = String(hostname || "").toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (labels.length < 2) return labels[0] || "unknown publisher";
  const twoPartSuffixes = new Set(["co.uk", "gov.uk", "com.au"]);
  const suffix = labels.slice(-2).join(".");
  return labels.slice(twoPartSuffixes.has(suffix) ? -3 : -2).join(".");
}

function titleForPage(page, url) {
  const supplied = text(page?.title);
  if (supplied) return supplied;
  const parsed = new URL(url);
  const last = decodeURIComponent(parsed.pathname.split("/").filter(Boolean).at(-1) || "");
  return last ? last.replace(/[_-]+/g, " ") : parsed.hostname;
}

function publisherForPage(page, url) {
  const supplied = text(page?.publisher);
  if (supplied) return supplied;
  const title = text(page?.title);
  if (title) {
    const sitePart = title.split(/\s+(?:\||—|–|:)\s+/u).at(-1)?.trim();
    if (sitePart && sitePart.toLowerCase() !== title.toLowerCase()) return sitePart;
  }
  return registrableDomain(new URL(url).hostname);
}

function normalizeClaim(value) {
  return text(value).normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

function tierLabel(value) {
  return value === "primary" ? "Tier 1 (primary)" : value === "secondary" ? "Tier 2 (secondary)" : "Tier 3 (tertiary)";
}

function candidateId(queryId, normalizedClaim) {
  return `candidate-c-${sha256(`${queryId}\u0000${normalizedClaim}`).slice(0, 20)}`;
}

function sourceId(url) {
  return `candidate-s-${sha256(url).slice(0, 20)}`;
}

function selectedSearchPages(pages) {
  const normalized = pages.map(page => {
    const url = canonicalHttpsUrl(page?.url || page?.finalUrl);
    if (!url || typeof page?.text !== "string") return null;
    return {...page, url, sourceTier: classifyResearchSource(url)};
  }).filter(Boolean).filter((page, index, rows) => rows.findIndex(row => row.url === page.url) === index);
  const primary = normalized.filter(page => page.sourceTier === "primary");
  const tertiary = normalized.filter(page => page.sourceTier === "tertiary");
  const secondary = normalized.filter(page => page.sourceTier === "secondary");
  const order = [...primary, ...tertiary, ...secondary];
  const selected = order.slice(0, MAX_SEARCH_ROWS_PER_QUERY);
  return {normalized, selected};
}

/** Select the same bounded page set the unchanged verifier can represent per query. */
export function selectCandidatePageUrls(urls) {
  if (!Array.isArray(urls)) return [];
  const normalized = unique(urls.map(canonicalHttpsUrl).filter(Boolean));
  const priority = {primary: 0, tertiary: 1, secondary: 2};
  return normalized.sort((left, right) => priority[sourceTier(left)] - priority[sourceTier(right)]).slice(0, MAX_SEARCH_ROWS_PER_QUERY);
}

/** Build the exact candidate-delta shape accepted by verifyAndMergeResearchDelta. */
export function buildDelta({episode, queries, perQueryResults, queryPlanSha256} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new Error("buildDelta episode must match EP###");
  if (!Array.isArray(queries) || queries.length < 1 || queries.length > MAX_RESEARCH_QUERIES) throw new Error(`buildDelta requires between 1 and ${MAX_RESEARCH_QUERIES} verifier-compatible queries`);
  if (!/^[a-f0-9]{64}$/.test(String(queryPlanSha256 || ""))) throw new Error("buildDelta requires the exact evidence query-plan SHA256");
  if (!Array.isArray(perQueryResults)) throw new Error("buildDelta requires perQueryResults[]");
  const resultsById = new Map(perQueryResults.map(row => [String(row?.queryId || row?.id || ""), row]));
  const delta = {schemaVersion: 1, episode: normalizedEpisode, queryPlanSha256, searchResults: [], queryResults: [], claims: [], sources: []};
  const sourceByUrl = new Map();

  for (const query of queries) {
    const queryId = text(query?.id);
    if (!queryId || !text(query?.query)) throw new Error("buildDelta query requires id and query");
    const result = resultsById.get(queryId) || {};
    const {selected} = selectedSearchPages(Array.isArray(result.pages) ? result.pages : []);
    const pageByUrl = new Map(selected.map(page => [page.url, page]));
    delta.searchResults.push({queryId, results: selected.map(page => {
      const tier = tierLabel(page.sourceTier);
      const publisher = publisherForPage(page, page.url);
      return {title: titleForPage(page, page.url), url: page.url, publisher, tier, type: `${page.sourceTier} source`, primaryOfficial: page.sourceTier === "primary"};
    })});

    const groups = new Map();
    for (const page of selected) {
      if (page.sourceTier !== "primary") continue;
      for (const candidate of Array.isArray(page.candidates) ? page.candidates : []) {
        const claim = text(candidate?.claim);
        const quotedPassage = typeof candidate?.quoted_passage === "string" ? candidate.quoted_passage : "";
        const locator = text(candidate?.locator);
        const confidence = confidenceLabel(candidate?.confidence);
        const normalized = normalizeClaim(claim);
        if (!normalized || !quotedPassage || quotedPassage.length > MAX_QUOTE_CHARS || !page.text.includes(quotedPassage) || !locator || !confidence) continue;
        if (!groups.has(normalized)) groups.set(normalized, {claim, normalized, evidence: []});
        const group = groups.get(normalized);
        if (!group.evidence.some(row => row.url === page.url)) group.evidence.push({url: page.url, quotedPassage, locator, confidence});
      }
    }

    if (!groups.size) {
      // The gap record names the unanswered question itself (evidenceIntent can be a bare category such as "why").
      const claim = text(query.query) || text(query.evidenceIntent);
      const normalized = normalizeClaim(claim);
      const id = candidateId(queryId, normalized || queryId);
      const reason = "No directly quoted primary source passage was extracted for this evidence query.";
      delta.claims.push({id, query_id: queryId, status: "unverifiable", claim, safe_wording: claim, support: [], reason});
      delta.queryResults.push({queryId, status: "unverifiable", claimIds: [id], reason});
      continue;
    }

    const queryClaimIds = [];
    let queryVerified = true;
    for (const group of groups.values()) {
      const id = candidateId(queryId, group.normalized);
      queryClaimIds.push(id);
      const support = [];
      const independentKeys = new Set();
      for (const evidence of group.evidence) {
        const page = pageByUrl.get(evidence.url);
        if (!page) continue;
        const tier = tierLabel(page.sourceTier);
        const publisher = publisherForPage(page, page.url);
        const source = {
          id: sourceId(page.url),
          title: titleForPage(page, page.url),
          url: page.url,
          publisher,
          tier,
          type: "primary source",
          locator: evidence.locator,
          accessed: new Date().toISOString().slice(0, 10),
          supports: [],
        };
        try { independentKeys.add(sourceIndependenceKey(source)); } catch { /* Invalid publisher data cannot verify a claim. */ }
        support.push({
          source_id: source.id,
          source_url: page.url,
          quoted_passage: evidence.quotedPassage,
          locator: evidence.locator,
          source_tier: tier,
          confidence: evidence.confidence,
          access_date: source.accessed,
        });
        if (!sourceByUrl.has(page.url)) sourceByUrl.set(page.url, source);
        const sourceRecord = sourceByUrl.get(page.url);
        if (!sourceRecord.supports.includes(id)) sourceRecord.supports.push(id);
      }
      const verified = independentKeys.size >= 2;
      const reason = verified ? null : "Fewer than two independent primary sources supplied exact quoted support.";
      if (!verified) queryVerified = false;
      delta.claims.push({
        id,
        query_id: queryId,
        status: verified ? "verified" : "unverifiable",
        claim: group.claim,
        safe_wording: group.claim,
        support,
        ...(reason ? {reason} : {}),
      });
    }
    delta.queryResults.push({
      queryId,
      status: queryVerified ? "verified" : "unverifiable",
      claimIds: queryClaimIds,
      ...(!queryVerified ? {reason: "One or more extracted claims lack two independent primary sources with exact quotes."} : {}),
    });
  }
  delta.sources = [...sourceByUrl.values()];
  return delta;
}
