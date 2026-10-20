import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {disambiguateWikidataCandidates} from "./geodata_adapters.mjs";
import {readResearchResults} from "./topic_select.mjs";

const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const canonicalJson = value => Array.isArray(value) ? `[${value.map(canonicalJson).join(",")}]`
  : value && typeof value === "object" ? `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`
    : JSON.stringify(value);
const normalized = value => String(value ?? "").trim().toLocaleLowerCase("en");
const stripMarkdown = value => String(value ?? "").replace(/\*\*/g, "").trim();

function safeRootPath(root, relative, label) {
  const base = path.resolve(root), absolute = path.resolve(base, relative);
  const rel = path.relative(base, absolute);
  if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) throw new Error(`${label} must stay inside the worktree`);
  let current = base;
  for (const segment of rel.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new Error(`${label} path contains a symbolic link`);
  }
  return absolute;
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {flag: "w"});
  fs.renameSync(temporary, file);
}

function slug(value) {
  const valueSlug = String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase("en").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return valueSlug || "topic";
}

function uniqueId(title, used) {
  const base = slug(title);
  let id = base, suffix = 2;
  while (used.has(id)) id = `${base}-${suffix++}`;
  used.add(id);
  return id;
}

/** Parse numbered Working title rows from the channel's markdown slate table. */
export function parseSlate(markdown) {
  if (typeof markdown !== "string") throw new TypeError("slate markdown must be text");
  const rows = [];
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("|")) continue;
    const cells = trimmed.replace(/^\|/, "").replace(/\|$/, "").split("|").map(cell => cell.trim());
    if (cells.length < 3) continue;
    const first = stripMarkdown(cells[0]);
    if (!/^\d+$/.test(first)) continue;
    const title = stripMarkdown(cells[1]);
    const format = stripMarkdown(cells[2]);
    if (!title || !format) continue;
    rows.push({rank: Number(first), title, format});
  }
  return rows;
}

function keywordKeyMap(research) {
  const keywords = research?.keywords;
  const entries = keywords instanceof Map ? [...keywords.keys()].map(key => [key, key])
    : keywords && typeof keywords === "object" && !Array.isArray(keywords) ? Object.keys(keywords).map(key => [key, key]) : [];
  return new Map(entries.map(([key, value]) => [normalized(key), String(value)]));
}

function topOutliers(research) {
  return (Array.isArray(research?.outliers) ? research.outliers : [])
    .filter(row => row && typeof row.videoId === "string" && row.videoId.trim())
    .slice()
    .sort((a, b) => (Number(b.breakoutScore) || 0) - (Number(a.breakoutScore) || 0) ||
      (Number(b.views) || 0) - (Number(a.views) || 0) || String(a.videoId).localeCompare(String(b.videoId)))
    .slice(0, 60)
    .map(row => ({videoId: row.videoId, title: row.title ?? null, views: row.views ?? null,
      breakoutScore: row.breakoutScore ?? null, keyword: row.keyword ?? null}));
}

function modelPayload(value) {
  const raw = typeof value === "string" ? value : typeof value?.text === "string" ? value.text : null;
  const parsed = raw === null ? value : JSON.parse(raw.trim());
  const rows = Array.isArray(parsed) ? parsed : parsed?.candidates;
  if (!Array.isArray(rows)) throw new Error("topic-candidates model response must contain a candidates array");
  return rows;
}

function producedSet(produced) {
  if (!Array.isArray(produced)) throw new TypeError("produced must be an array of titles");
  return new Set(produced.map(value => normalized(typeof value === "string" ? value : value?.title)).filter(Boolean));
}

/** Propose grounded candidates and preserve every not-yet-produced slate row. */
export async function proposeCandidates({research, slate, produced = [], callModel, maxCandidates = 8} = {}) {
  if (!research || !(research.keywords instanceof Map) || !Array.isArray(research.outliers)) {
    throw new TypeError("research must be readResearchResults output");
  }
  if (typeof callModel !== "function") throw new TypeError("callModel must be injected");
  if (!Array.isArray(slate)) throw new TypeError("slate must be parsed slate rows");
  const cap = Number(maxCandidates);
  if (!Number.isSafeInteger(cap) || cap < 0) throw new TypeError("maxCandidates must be a nonnegative integer");
  const made = producedSet(produced), knownKeywords = keywordKeyMap(research);
  const outlierById = new Map(research.outliers.filter(row => typeof row?.videoId === "string").map(row => [row.videoId, row]));
  const outlierKeywordMap = new Map(research.outliers.filter(row => typeof row?.keyword === "string")
    .map(row => [normalized(row.keyword), row.keyword]));
  const keywordSeeds = [...knownKeywords.keys()].sort().map(key => {
    const row = research.keywords.get(key);
    return {keyword: knownKeywords.get(key), seed: row?.seedKeyword ?? null};
  });
  const slateRows = slate.map(row => ({rank: row.rank, title: row.title, format: row.format}));
  const outliers = topOutliers(research);
  const system = [
    "You propose documentary episode topics from the supplied slate and measured research.",
    "Return strict JSON only as {\"candidates\":[...]}. Do not use markdown fences.",
    "Each candidate has title, subject, keywords, outlierKeywords, policyText, evidenceVideoIds, and slateRank.",
    "subject is the actual structure or event name. Evidence IDs and keywords must be copied exactly from the supplied data.",
    "Use slateRank as the numeric slate rank for a planned candidate, otherwise null. Do not claim evidence that is not supplied.",
  ].join("\n");
  const user = JSON.stringify({maxCandidates: cap, slate: slateRows, keywordSeeds, outliers}, null, 2);
  const proposed = modelPayload(await callModel("topic-candidates", {system, user}));
  const usedIds = new Set(), candidates = [];
  for (const row of proposed) {
    if (candidates.length >= cap || !row || typeof row !== "object" || Array.isArray(row)) continue;
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const subject = typeof row.subject === "string" ? row.subject.trim() : "";
    if (!title || !subject || made.has(normalized(subject))) continue;
    const evidence = row.evidenceVideoIds === undefined ? [] : row.evidenceVideoIds;
    if (!Array.isArray(evidence) || evidence.some(id => typeof id !== "string" || !outlierById.has(id))) continue;
    const rawKeywords = row.keywords === undefined ? [] : row.keywords;
    if (!Array.isArray(rawKeywords)) continue;
    const keywordValues = rawKeywords.map(value => typeof value === "string" ? knownKeywords.get(normalized(value)) : undefined);
    if (keywordValues.some(value => value === undefined)) continue;
    const outlierValues = row.outlierKeywords === undefined ? [] : row.outlierKeywords;
    if (!Array.isArray(outlierValues)) continue;
    const rank = Number.isInteger(row.slateRank) && slate.some(item => item.rank === row.slateRank) ? row.slateRank : null;
    candidates.push({id: uniqueId(title, usedIds), title, subject,
      keywords: [...new Set(keywordValues)],
      outlierKeywords: [...new Set(outlierValues.filter(value => typeof value === "string")
        .map(value => outlierKeywordMap.get(normalized(value))).filter(Boolean))],
      policyText: typeof row.policyText === "string" ? row.policyText : "",
      evidenceVideoIds: [...new Set(evidence)], slateRank: rank});
  }

  for (const row of slate) {
    if (made.has(normalized(row.title))) continue;
    let candidate = candidates.find(item => item.slateRank === row.rank || normalized(item.title) === normalized(row.title));
    if (candidate) {
      candidate.slateRank = row.rank;
      continue;
    }
    const keyword = knownKeywords.get(normalized(row.title));
    candidates.push({id: uniqueId(row.title, usedIds), title: row.title, subject: row.title,
      keywords: keyword ? [keyword] : [], outlierKeywords: [], policyText: "", evidenceVideoIds: [], slateRank: row.rank});
  }
  return candidates;
}

function claimRows(entity, property) {
  const claims = entity?.claims?.[property] ?? entity?.claims?.[property.toLocaleLowerCase("en")];
  return Array.isArray(claims) ? claims : [];
}

function claimValue(statement) {
  return statement?.mainsnak?.datavalue?.value ?? statement?.datavalue?.value ?? statement?.value ?? null;
}

function yearFromClaims(entity, properties) {
  for (const property of properties) {
    for (const statement of claimRows(entity, property)) {
      const value = claimValue(statement);
      const raw = typeof value === "string" ? value : value?.time;
      const match = typeof raw === "string" ? raw.match(/[+-]?(\d{4})/) : null;
      if (match) {
        const year = String(Number(match[1]));
        if (Number(year) >= 1 && Number(year) <= 9999) return year;
      }
    }
  }
  return null;
}

function entityId(statement) {
  const value = claimValue(statement);
  const id = typeof value === "string" ? value : value?.id;
  return typeof id === "string" && /^Q\d+$/i.test(id) ? id.toUpperCase() : null;
}

function entityLabel(entity, fallback = "") {
  const value = entity?.labels?.en?.value ?? entity?.labels?.en ?? entity?.label;
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function coordinateFromEntity(entity) {
  for (const statement of claimRows(entity, "P625")) {
    const value = claimValue(statement);
    if (value && Number.isFinite(Number(value.latitude)) && Number.isFinite(Number(value.longitude))) {
      return {lat: Number(value.latitude), lon: Number(value.longitude)};
    }
  }
  return null;
}

function hasInstanceOf(entity) {
  return claimRows(entity, "P31").some(statement => entityId(statement));
}

function apiUrl(parameters) {
  const url = new URL("https://www.wikidata.org/w/api.php");
  for (const [key, value] of Object.entries(parameters)) url.searchParams.set(key, String(value));
  return url.toString();
}

function noMatch(subject) {
  return {terms: [{term: String(subject).trim(), kind: "entity"}], notes: ["wikidata-no-match"]};
}

/** Resolve entity names, administrative/location terms and year bounds from Wikidata. */
export async function deriveArchiveTerms({subject, fetchJson} = {}) {
  const query = typeof subject === "string" ? subject.trim() : "";
  if (!query) throw new TypeError("subject is required");
  if (typeof fetchJson !== "function") throw new TypeError("fetchJson must be injected");
  const search = await fetchJson(apiUrl({action: "wbsearchentities", search: query, language: "en", uselang: "en", limit: 5, format: "json"}), {headers: {accept: "application/json"}});
  const searchRows = Array.isArray(search?.search) ? search.search : [];
  const ids = [...new Set(searchRows.map(row => String(row?.id ?? "").toUpperCase()).filter(id => /^Q\d+$/.test(id)))].slice(0, 5);
  if (!ids.length) return noMatch(query);
  const response = await fetchJson(apiUrl({action: "wbgetentities", ids: ids.join("|"), props: "claims|labels|aliases", languages: "en", format: "json"}), {headers: {accept: "application/json"}});
  const entities = response?.entities || {};
  const candidates = searchRows.filter(row => ids.includes(String(row?.id ?? "").toUpperCase())).map(row => {
    const id = String(row.id).toUpperCase(), entity = entities[id] || entities[row.id] || {};
    const coordinate = coordinateFromEntity(entity);
    return {id, entity, candidate: {qid: id, label: entityLabel(entity, row.label || id),
      description: row.description || entity?.descriptions?.en?.value || "",
      coordinate,
      placeType: Boolean(coordinate && hasInstanceOf(entity)),
      sourceUrl: `https://www.wikidata.org/entity/${id}`}};
  });
  if (!candidates.length || !candidates.some(row => entities[row.id] || entities[searchRows.find(item => String(item.id).toUpperCase() === row.id)?.id])) return noMatch(query);
  let selected = candidates[0];
  const exactPlace = candidates.filter(row => row.candidate.placeType && normalized(row.candidate.label) === normalized(query));
  if (exactPlace.length) {
    try {
      const match = disambiguateWikidataCandidates(query, candidates.map(row => row.candidate));
      selected = candidates.find(row => row.candidate.qid === match.qid) || selected;
    } catch { /* Non-unique or non-place matches retain Wikidata search order. */ }
  }
  const entity = selected.entity;
  const label = entityLabel(entity, selected.candidate.label);
  const aliases = (Array.isArray(entity?.aliases?.en) ? entity.aliases.en : [])
    .map(row => typeof row === "string" ? row : row?.value).filter(value => typeof value === "string" && value.trim())
    .map(value => value.trim()).filter((value, index, rows) => normalized(value) !== normalized(label) && rows.findIndex(item => normalized(item) === normalized(value)) === index)
    .slice(0, 3);
  const start = yearFromClaims(entity, ["P571", "P580"]);
  const end = yearFromClaims(entity, ["P582", "P1619"]);
  let from = start || end, to = end || start;
  if (from && to && Number(from) > Number(to)) to = from;
  const terms = [{term: label, kind: "entity", ...(from ? {from, to} : {})}, ...aliases.map(term => ({term, kind: "entity"}))];
  const locationIds = [...new Set(["P131", "P276"].flatMap(property => claimRows(entity, property).map(entityId).filter(Boolean)))];
  if (locationIds.length) {
    const locations = await fetchJson(apiUrl({action: "wbgetentities", ids: locationIds.join("|"), props: "labels", languages: "en", format: "json"}), {headers: {accept: "application/json"}});
    for (const id of locationIds) {
      const place = entityLabel(locations?.entities?.[id], "");
      if (place && !terms.some(term => normalized(term.term) === normalized(place))) terms.push({term: place, kind: "place"});
    }
  }
  if (from) terms.push({term: from === to ? from : `${from}-${to}`, kind: "period", from, to});
  return {terms};
}

function readPullTermsHash(file) {
  try {
    const pull = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(pull.terms)) {
      const actualHash = sha256(canonicalJson(pull.terms));
      if (pull.termsHash !== undefined && pull.termsHash !== actualHash) return null;
      return actualHash;
    }
  } catch { /* A malformed or incomplete pull is never reused. */ }
  return null;
}

/** Generate candidates and their per-topic archive pulls, reusing matching pull evidence. */
export async function buildCandidates({episode, research, slate, produced = [], callModel, fetchJson, probe = null, root = process.cwd(), maxCandidates = 8} = {}) {
  const episodeId = String(episode ?? "").toUpperCase();
  if (!/^EP\d{3}$/.test(episodeId)) throw new TypeError("episode must be EP###");
  if (typeof fetchJson !== "function") throw new TypeError("fetchJson must be injected");
  if (probe !== null && typeof probe !== "function") throw new TypeError("probe must be a function");
  const base = path.resolve(root);
  const candidates = await proposeCandidates({research, slate, produced, callModel, maxCandidates});
  if (!candidates.length) throw new Error("topic candidate generation produced no candidates");
  const outputRelative = `research/${episodeId}/topic_candidates.json`;
  const outputFile = safeRootPath(base, outputRelative, "topic candidates output");
  for (const candidate of candidates) {
    const termDoc = await deriveArchiveTerms({subject: candidate.subject, fetchJson});
    const termsRelative = `research/${episodeId}/terms/${candidate.id}.json`;
    const termsFile = safeRootPath(base, termsRelative, "topic terms output");
    writeJson(termsFile, termDoc);
    const outDirRelative = `build/runtime/evidence/${episodeId}/topics/${candidate.id}`;
    const outDir = safeRootPath(base, outDirRelative, "topic probe output");
    const pullFile = path.join(outDir, "archive_pull.json");
    const wantedHash = sha256(canonicalJson(termDoc.terms));
    const reuse = fs.existsSync(pullFile) && readPullTermsHash(pullFile) === wantedHash;
    if (!reuse && probe) await probe({id: candidate.id, termsFile, outDir});
    if (!reuse && probe && (!fs.existsSync(pullFile) || readPullTermsHash(pullFile) !== wantedHash)) {
      throw new Error(`archive probe for ${candidate.id} did not write a pull bound to its terms`);
    }
    candidate.pull = path.relative(base, pullFile).replaceAll("\\", "/");
  }
  writeJson(outputFile, candidates);
  return candidates;
}

export {readResearchResults};
