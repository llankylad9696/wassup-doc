// Web discovery (user 2026-10-16, DECISIONS "Web discovery provider"): find institutional pages about a shot, then take the
// publisher's own copy of an image from that page. Pages come from the free core (Wikipedia references for the subject, filtered
// to curated institutional domains) and from keyword search (Parallel primary, Tavily second pool; both optional free tiers).
// v1 admits only items whose page states an open licence or public-domain status, or an agency credit on that agency's own
// .gov site. Stock-agency and social domains are refused. Every page fetch honours robots.txt and a per-domain pause; a bot
// challenge or login wall is a typed refusal, never bypassed. Candidates then go through the same P05 pair checks as any provider.
import fs from "node:fs";
import {asUrl, request as httpRequest, requestJson as httpRequestJson} from "../http.mjs";
import {ProviderAdapterError, normalizeArchivalCandidate, normalizeArchivalRights} from "./archival_sources.mjs";

const challengePage = html => /just a moment...|cf-chl-|checking your browser|verify you are human|captcha|access denied|sign in to continue/i.test(String(html).slice(0, 20000));

export const WEB_DISCOVERY_PROVIDER_ID = "web-discovery";
const DOMAINS = JSON.parse(fs.readFileSync(new URL("../../../config/web_discovery_domains.json", import.meta.url), "utf8"));
const USER_AGENT = "TQP-hyper-media-pipeline/1.0 (documentary research; read-only; honours robots.txt)";
const IMAGE_EXT = /\.(?:jpe?g|png|tiff?|webp)(?:[?#].*)?$/i;

const text = value => String(value ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const hostOf = url => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ""); } catch { return ""; } };
/** Host of the page as published: an Internet Archive Wayback copy reports the original site's host. */
export const originalHostOf = url => { const wayback = String(url).match(/^https?:\/\/web\.archive\.org\/web\/[^/]+\/(https?:\/\/.+)$/i); return hostOf(wayback ? wayback[1] : url); };
/** Tavily key pool: TAVILY_KEY, TAVILY_KEY2..n (also TAVILY_API_KEY), tried in order until one has quota. */
export const tavilyKeys = env => Object.keys(env).filter(name => /^TAVILY_(?:API_)?KEY\d*$/.test(name) && String(env[name] || "").trim()).sort((a, b) => a.localeCompare(b, "en", {numeric: true})).map(name => env[name].trim());
/** Parallel key pool: PARALLEL_API_KEY, PARALLEL_API_KEY2..n, tried in order until one has quota. */
export const parallelKeys = env => Object.keys(env).filter(name => /^PARALLEL_API_KEY\d*$/.test(name) && String(env[name] || "").trim()).sort((a, b) => a.localeCompare(b, "en", {numeric: true})).map(name => env[name].trim());
const matches = (host, patterns) => patterns.some(pattern => pattern.startsWith("*.") ? host === pattern.slice(2) || host.endsWith(pattern.slice(1)) : host === pattern || host.endsWith(`.${pattern}`));

/** Domain class for a URL: "institutional" (allowed), "refused" (stock/social), or "other" (not used in v1). */
export function webDomainClass(url) {
  const host = hostOf(url);
  if (!host) return "other";
  if (matches(host, DOMAINS.refused)) return "refused";
  if (matches(host, DOMAINS.institutional)) return "institutional";
  return "other";
}

/** Federal agency named in a credit line when the page is on that agency's own domain (17 U.S.C. 105 government work). */
export function agencyCreditOnOwnDomain(url, credit) {
  const host = originalHostOf(url);
  return DOMAINS.federalAgencies.find(row => matches(host, row.domains) && row.creditPatterns.some(pattern => new RegExp(pattern, "i").test(credit))) || null;
}

function attr(tag, name) { return tag.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1] || ""; }
function absolute(value, base) {
  let url; try { url = new URL(value.replaceAll("&amp;", "&"), base).toString(); } catch { return ""; }
  // Wayback image captures: request the raw bytes form (<timestamp>im_/) so no redirect page sits in front of the file.
  return url.replace(/^(https:\/\/web\.archive\.org\/web\/\d+)(\/https?:\/\/.+\.(?:jpe?g|png|tiff?|webp)(?:[?#].*)?)$/i, "$1im_$2");
}

/** Page-level evidence: title, licence statements, credit line, and image URLs (largest first). */
export function extractWebPageEvidence(html, pageUrl) {
  const title = text(html.match(/<meta[^>]+property=["']og:title["'][^>]*>/i)?.[0]?.match(/content=["']([^"']*)/i)?.[1] || html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
  const description = text(html.match(/<meta[^>]+(?:name|property)=["'](?:og:)?description["'][^>]*>/i)?.[0]?.match(/content=["']([^"']*)/i)?.[1] || "");
  const licenseLinks = [...html.matchAll(/<(?:a|link)\b[^>]*rel=["'][^"']*license[^"']*["'][^>]*>/gi)].map(match => absolute(attr(match[0], "href"), pageUrl)).filter(Boolean);
  const schemaLicenses = [...html.matchAll(/"license"\s*:\s*"([^"]+)"/gi)].map(match => match[1]);
  const body = text(html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " "));
  const statements = [...body.matchAll(/(public domain|no known (?:copyright )?restrictions?|not in copyright|u\.?s\.? government work|creative commons[^.]{0,60}|cc0|cc by(?:-sa)?[ \d.]*)/gi)].map(match => match[0]);
  const restricted = /©|\(c\)\s*\d{4}|all rights reserved|copyright\s+(?:\d|by|©)|used with permission|not in the public domain/i.test(body);
  // A credit line is "Photo: X", "Photo credit: X", "Credit: X", "Courtesy of X" or "Photograph by X" (a label, then a capitalised name).
  const credit = (body.match(/\b(?:[Pp]hoto(?:graph)?(?: [Cc]redit)?\s*[:\-–]|[Pp]hoto(?:graph)? by|[Cc]redit\s*[:\-–]|[Cc]ourtesy(?: of)?)\s*([A-Z][^.|\n]{2,80})/)?.[0] || "").trim();
  const images = [];
  const push = (url, width = 0, alt = "") => { const absoluteUrl = absolute(url, pageUrl); if (absoluteUrl && !images.some(row => row.url === absoluteUrl)) images.push({url: absoluteUrl, width, alt: text(alt)}); };
  const ogImage = html.match(/<meta[^>]+property=["']og:image(?::url)?["'][^>]*>/i)?.[0]?.match(/content=["']([^"']*)/i)?.[1];
  for (const match of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>/gi)) if (IMAGE_EXT.test(match[1])) push(match[1], 4000, "");
  for (const match of html.matchAll(/<img\b[^>]*>/gi)) {
    const tag = match[0], srcset = attr(tag, "srcset");
    const best = srcset ? srcset.split(",").map(part => part.trim().split(/\s+/)).map(([url, size]) => ({url, width: Number(String(size || "").replace(/\D/g, "")) || 0})).sort((a, b) => b.width - a.width)[0] : null;
    const width = Number(attr(tag, "width")) || best?.width || 0;
    push(best?.url || attr(tag, "data-src") || attr(tag, "src"), width, attr(tag, "alt"));
  }
  if (ogImage) push(ogImage, 1200, title);
  images.sort((a, b) => b.width - a.width);
  return {title, description, licenseLinks, schemaLicenses, statements, credit, restricted, images};
}

/** Rights for one page's images: an explicit open/PD statement, or an agency credit on the agency's own domain; else unusable. */
export function webPageRights(pageUrl, evidence) {
  const raw = [...evidence.licenseLinks, ...evidence.schemaLicenses, ...evidence.statements].join(" | ");
  const stated = normalizeArchivalRights(WEB_DISCOVERY_PROVIDER_ID, raw);
  if (stated.usable) return {...stated, reason: "page-licence-statement"};
  const agency = agencyCreditOnOwnDomain(pageUrl, evidence.credit);
  // Agency site policy (NPS disclaimer; Reclamation gallery notices): staff-created material is public domain unless otherwise
  // indicated; anything with a copyright mark or credited to another party is not. Accept only a page with neither.
  const siteAgency = DOMAINS.federalAgencies.find(row => matches(originalHostOf(pageUrl), row.domains));
  const thirdPartyCredit = Boolean(evidence.credit) && !(siteAgency && siteAgency.creditPatterns.some(pattern => new RegExp(pattern, "i").test(evidence.credit)));
  if (evidence.restricted) return {...stated, usable: false, reason: "copyright-mark-on-page"};
  if (siteAgency && !agency && !thirdPartyCredit) return {...normalizeArchivalRights(WEB_DISCOVERY_PROVIDER_ID, "public domain (U.S. government work)"), rawRights: `${siteAgency.creditLine} (agency site policy: ${siteAgency.sitePolicy}; no copyright mark or third-party credit on ${originalHostOf(pageUrl)})`, reason: "agency-site-policy", agency: siteAgency.name, creditLine: siteAgency.creditLine};
  if (agency) return {...normalizeArchivalRights(WEB_DISCOVERY_PROVIDER_ID, "public domain (U.S. government work)"), rawRights: `${evidence.credit} (${agency.name}; ${hostOf(pageUrl)})`, reason: "agency-credit-on-own-domain", agency: agency.name};
  return stated;
}

const robotsCache = new Map(), lastFetch = new Map();
/** robots.txt Disallow check for our user agent group or "*" (fail closed when robots.txt cannot be read). */
export function robotsAllows(robotsText, pathName) {
  let applies = false; const rules = [];
  for (const raw of String(robotsText || "").split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim(); const [key, ...rest] = line.split(":"); const value = rest.join(":").trim();
    if (/^user-agent$/i.test(key)) applies = value === "*" || /tqp-hyper/i.test(value);
    else if (applies && /^(dis)?allow$/i.test(key)) rules.push({allow: /^allow$/i.test(key), path: value});
  }
  const hit = rules.filter(rule => rule.path && pathName.startsWith(rule.path)).sort((a, b) => b.path.length - a.path.length)[0];
  return !hit || hit.allow;
}

export async function politeHtml(url, {requestHtml, now = Date.now, sleep = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
  if (requestHtml) return requestHtml(url);
  const origin = new URL(url).origin;
  if (!robotsCache.has(origin)) {
    try { const response = await httpRequest(`${origin}/robots.txt`, {headers: {"user-agent": USER_AGENT}}, 15000, globalThis.fetch, [404]); robotsCache.set(origin, response.status === 404 ? "" : await response.text()); }
    catch { robotsCache.set(origin, null); }
  }
  const robots = robotsCache.get(origin);
  if (robots === null || !robotsAllows(robots, new URL(url).pathname)) throw new ProviderAdapterError(WEB_DISCOVERY_PROVIDER_ID, "robots-disallowed", "robots.txt does not allow this page", {url});
  const wait = (lastFetch.get(origin) || 0) + DOMAINS.perDomainPauseMs - now();
  if (wait > 0) await sleep(wait);
  lastFetch.set(origin, now());
  const response = await httpRequest(url, {headers: {accept: "text/html", "user-agent": USER_AGENT}}, 30000);
  return response.text();
}

/** Wikipedia references for the subject, filtered to institutional domains (free core). */
async function wikipediaReferencePages(query, {requestJson, limit}) {
  // The article must be the subject itself: every word of its title appears in the query ("Hoover Dam" for "Hoover Dam
  // construction 1930s"). Shorter leading phrases are tried until such an article is found (at most 3 lookups).
  const words = String(query).split(/\s+/).filter(Boolean), queryWords = new Set(String(query).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean));
  let title = null;
  for (let length = words.length, tries = 0; length >= 2 && tries < 3 && !title; length = Math.min(length - 1, 3), tries++) {
    const search = await requestJson(asUrl("https://en.wikipedia.org/w/api.php", {action: "query", list: "search", srsearch: words.slice(0, length).join(" "), srlimit: 5, format: "json"}), {headers: {"user-agent": USER_AGENT}});
    title = (search?.query?.search || []).map(row => row.title).find(candidate => candidate.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).every(word => queryWords.has(word))) || null;
  }
  if (!title) return [];
  const parsed = await requestJson(asUrl("https://en.wikipedia.org/w/api.php", {action: "parse", page: title, prop: "externallinks", format: "json"}), {headers: {"user-agent": USER_AGENT}});
  return (parsed?.parse?.externallinks || []).map(url => url.startsWith("//") ? `https:${url}` : url).filter(url => webDomainClass(url) === "institutional").slice(0, limit).map(url => ({url, title: "", source: "wikipedia-reference", articleTitle: title}));
}

async function keywordPages(query, {env, requestJson, limit}) {
  const include = DOMAINS.searchIncludeDomains, rows = [];
  for (const key of parallelKeys(env)) {
    try {
      const data = await requestJson("https://api.parallel.ai/v1/search", {method: "POST", headers: {"content-type": "application/json", "x-api-key": key}, body: JSON.stringify({objective: `Official archive, museum, university or government web pages that host photographs or footage of: ${query}`, search_queries: [query, `${query} historical photograph archive`], mode: "fast"})});
      for (const row of data?.results || []) rows.push({url: row.url, title: row.title || "", source: "parallel"});
      break;
    } catch (error) { if (["RATE_LIMIT", "AUTH_UNAVAILABLE"].includes(error?.code) || /429|401|402|403/.test(String(error?.status || error?.message))) continue; if (!["RATE_LIMIT", "AUTH_UNAVAILABLE"].includes(error?.code) && !/429|401|403/.test(String(error?.status || error?.message))) throw error; }
  }
  for (const key of rows.length ? [] : tavilyKeys(env)) {
    let data;
    try { data = await requestJson("https://api.tavily.com/search", {method: "POST", headers: {"content-type": "application/json", authorization: `Bearer ${key}`}, body: JSON.stringify({query, search_depth: "basic", max_results: Math.min(20, limit * 2), include_domains: include, include_domains_mode: "prefer", exclude_domains: DOMAINS.refused.map(pattern => pattern.replace(/^\*\./, ""))})}); }
    catch (error) { if (/429|432|433|401|403/.test(String(error?.status || error?.message))) continue; throw error; }
    for (const row of data?.results || []) rows.push({url: row.url, title: row.title || "", source: "tavily"});
    break;
  }
  return rows.filter(row => webDomainClass(row.url) === "institutional").slice(0, limit);
}

/** Search entry point (provider_clients adapter signature). */
export async function searchWebDiscovery(query, {limit = 10, mediaType = "image", env = {}, requestJson = null, requestHtml = null, maxPages = DOMAINS.maxPagesPerQuery, imagesPerPage = DOMAINS.maxImagesPerPage, pageHosts = null, qualificationProbe = false, requestHead = null} = {}) {
  // pageHosts (qualification canary only): restrict page fetches to these hosts so the probe stays inside its declared endpoints.
  if (mediaType !== "image") return {candidates: [], totalAvailable: 0, next: null, responseShape: "web discovery v1: images only"};
  const json = requestJson || ((url, options) => httpRequestJson(url, options, 30000));
  const pages = [], seen = new Set(), diagnostics = {pages: 0, refused: {}, sources: {}};
  const discoveryLimit = Array.isArray(pageHosts) ? 200 : maxPages;
  // The qualification canary (pageHosts set) stays keyless inside its declared endpoints: the free Wikipedia core only.
  const wiki = await wikipediaReferencePages(query, {requestJson: json, limit: discoveryLimit}), keyword = Array.isArray(pageHosts) ? [] : await keywordPages(query, {env, requestJson: json, limit: discoveryLimit});
  // Split the page budget between the free core and keyword search so neither crowds the other out.
  const interleaved = []; for (let n = 0; n < Math.max(wiki.length, keyword.length); n++) { if (wiki[n]) interleaved.push(wiki[n]); if (keyword[n]) interleaved.push(keyword[n]); }
  for (const row of interleaved) {
    if (seen.has(row.url) || pages.length >= maxPages * 2 || (Array.isArray(pageHosts) && !pageHosts.includes(new URL(row.url).hostname))) continue; seen.add(row.url); pages.push(row); diagnostics.sources[row.source] = (diagnostics.sources[row.source] || 0) + 1;
  }
  const output = [];
  for (const page of pages) {
    if (output.length >= limit || diagnostics.pages >= maxPages) break;
    let html;
    try { html = await politeHtml(page.url, {requestHtml}); }
    catch (error) { const code = error?.code || "fetch-failed"; diagnostics.refused[code] = (diagnostics.refused[code] || 0) + 1; continue; }
    if (challengePage(html)) { diagnostics.refused["bot-challenge"] = (diagnostics.refused["bot-challenge"] || 0) + 1; continue; }
    diagnostics.pages++;
    const evidence = extractWebPageEvidence(html, page.url), rights = webPageRights(page.url, evidence);
    if (!rights.usable) { diagnostics.refused["rights-not-stated"] = (diagnostics.refused["rights-not-stated"] || 0) + 1; continue; }
    for (const image of evidence.images.filter(row => webDomainClass(row.url) !== "refused" && !/logo|icon|sprite|banner|placeholder|loading|flag|spacer|avatar|button|thumb/i.test(row.url) && !/\.gif(?:[?#]|$)/i.test(row.url) && !/web-static\.archive\.org|\/_static\//i.test(row.url) && (row.width >= DOMAINS.minImageWidth || row.width === 0 && IMAGE_EXT.test(row.url))).slice(0, imagesPerPage)) {
      // Per-image credit: a caption/alt crediting anyone other than the site's agency, or carrying a copyright mark, refuses
      // that image even when the page as a whole is agency material.
      const agencyRow = rights.agency ? DOMAINS.federalAgencies.find(row => row.name === rights.agency) : null;
      if (/©|copyright|courtesy|collection of|used with permission/i.test(image.alt) && !(agencyRow && agencyRow.creditPatterns.some(pattern => new RegExp(pattern, "i").test(image.alt)))) { diagnostics.refused["third-party-image-credit"] = (diagnostics.refused["third-party-image-credit"] || 0) + 1; continue; }
      try {
        output.push(normalizeArchivalCandidate(WEB_DISCOVERY_PROVIDER_ID, query, {
          providerId: image.url, title: image.alt || evidence.title || page.title, description: evidence.description, mediaType: "image",
          previewUrl: image.url, downloadUrl: image.url, fullResolutionUrl: image.url, fullResolutionRequired: true, fullResolutionResolved: image.width >= DOMAINS.minImageWidth,
          resolutionStatus: image.width >= DOMAINS.minImageWidth ? "resolved" : "unverified", mediaResolutionSource: "web-page-image",
          recordUrl: page.url, creator: rights.creditLine || evidence.credit || originalHostOf(page.url), rawRights: rights.rawRights, rawRightsVerbatim: rights.rawRights, rights,
          attribution: [rights.creditLine || evidence.credit, originalHostOf(page.url), page.url].filter(Boolean).join("; "),
          providerMetadata: {discoverySource: page.source, publisher: hostOf(page.url), articleTitle: page.articleTitle || null},
        }));
      } catch (error) { if (!(error instanceof ProviderAdapterError)) throw error; diagnostics.refused[error.code] = (diagnostics.refused[error.code] || 0) + 1; }
      if (output.length >= limit) break;
    }
  }
  // Page HTML carries no file facts; the qualification probe measures the top image (HEAD: MIME type and bytes), like Europeana.
  if (qualificationProbe && output.length) {
    const top = output[0];
    const head = requestHead ? await requestHead(top.downloadUrl) : await httpRequest(top.downloadUrl, {method: "HEAD", headers: {accept: "image/*", "user-agent": USER_AGENT}}, 30000);
    const mimeType = head.headers.get("content-type"), bytes = Number(head.headers.get("content-length")) || null;
    if (/^image\//i.test(String(mimeType || ""))) { top.mimeType = top.mime = mimeType; top.sizeBytes = bytes; top.technicalEvidence = {...top.technicalEvidence, mimeType, bytes}; }
  }
  return {candidates: output, totalAvailable: output.length, next: null, responseShape: "institutional web pages -> page image + page-stated rights", diagnostics};
}
