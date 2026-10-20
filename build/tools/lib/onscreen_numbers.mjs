const VISIBLE_KEYS = new Set([
  "title", "titles", "subtitle", "subtitles", "label", "labels", "caption", "captions",
  "value", "values", "unit", "units", "dataLabel", "dataLabels", "text", "name", "date",
  "year", "yearLabel", "startYear", "endYear", "from", "to", "origin", "destination",
  "amount", "count", "total", "percent", "percentage", "heading", "body", "description",
  "annotation", "step", "steps",
]);

const IGNORED_VISIBLE_KEYS = new Set([
  "sourceId", "sourceRefId", "sourceRefIds", "url", "sourceUrl", "recordUrl",
  "credit", "creditText", "creditLabel", "chapterIndex",
]);

const CLAIM_ID_KEYS = new Set([
  "claimId", "id", "beatId", "chapterId", "sourceId", "sourceIds", "sourceRefId", "sourceRefIds",
  "sourceUrl", "recordUrl", "url", "sources", "sourceRefs", "chapterIndex",
]);

const CLAIM_VALUE_KEYS = new Set([
  "value", "values", "year", "startYear", "endYear", "amount", "count", "total", "percent",
  "percentage", "number",
]);

const CLAIM_TEXT_KEYS = new Set(["text", "claim", "statement", "description", "date", "label", "name"]);

const NUMBER_TOKEN = /(?<![\p{L}\p{N}_])(-?\d+(?:[,.]\d+)*)(?:\s*(?:%|[a-zA-Z]+(?:[-/][a-zA-Z]+)*))?(?![\p{L}\p{N}_])/gu;

function normalizeNumber(value) {
  const normalized = String(value).replace(/,/g, "");
  const number = Number(normalized);
  return Number.isFinite(number) ? String(number) : null;
}

function numericTokens(value) {
  const text = String(value ?? "");
  const tokens = [];
  for (const match of text.matchAll(NUMBER_TOKEN)) {
    const raw = match[1];
    const normalized = normalizeNumber(raw);
    if (normalized !== null) tokens.push({raw, normalized});
  }
  return tokens;
}

function visibleStrings(parameters) {
  const output = [];
  const seen = new Set();
  const add = value => {
    const text = String(value);
    if (!text.trim()) return;
    const key = text;
    if (!seen.has(key)) {
      seen.add(key);
      output.push(text);
    }
  };
  const visit = (value, key = "", visibleContext = false) => {
    if (IGNORED_VISIBLE_KEYS.has(key)) return;
    const visible = visibleContext || VISIBLE_KEYS.has(key);
    if (typeof value === "string" || typeof value === "number") {
      if (visible) add(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item === null || typeof item !== "object") visit(item, "", visible);
        else visit(item);
      }
      return;
    }
    if (value && typeof value === "object") {
      for (const [childKey, childValue] of Object.entries(value)) visit(childValue, childKey);
    }
  };
  visit(parameters);
  return output;
}

function addClaimNumbers(value, numbers, key = "", textContext = false) {
  if (CLAIM_ID_KEYS.has(key)) return;
  if (typeof value === "number" && Number.isFinite(value)) {
    if (CLAIM_VALUE_KEYS.has(key)) {
      const normalized = normalizeNumber(value);
      if (normalized !== null) numbers.add(normalized);
    }
    return;
  }
  if (typeof value === "string") {
    if (textContext || CLAIM_TEXT_KEYS.has(key) || CLAIM_VALUE_KEYS.has(key)) {
      for (const token of numericTokens(value)) numbers.add(token.normalized);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) addClaimNumbers(item, numbers, key, textContext);
    return;
  }
  if (value && typeof value === "object") {
    for (const [childKey, childValue] of Object.entries(value)) {
      if (childKey === "source" || childKey === "sourceRef" || childKey === "sourceRefs") continue;
      addClaimNumbers(childValue, numbers, childKey, textContext);
    }
  }
}

function claimRowsAndBeats(claims) {
  if (Array.isArray(claims)) return {rows: claims, beats: []};
  if (!claims || typeof claims !== "object") return {rows: [], beats: []};
  return {
    rows: Array.isArray(claims.claims) ? claims.claims : [],
    beats: Array.isArray(claims.beats) ? claims.beats : [],
  };
}

function claimIdentity(row) {
  const value = row?.claimId ?? row?.id;
  return typeof value === "string" ? value : null;
}

function numberSetsForClaims(claims) {
  const {rows, beats} = claimRowsAndBeats(claims);
  const rowsById = new Map();
  const episodeNumbers = new Set();
  const numbersByBeat = new Map();
  const addToBeat = (beatId, numbers) => {
    if (typeof beatId !== "string" || !beatId) return;
    let target = numbersByBeat.get(beatId);
    if (!target) numbersByBeat.set(beatId, target = new Set());
    for (const number of numbers) target.add(number);
  };

  for (const row of rows) {
    const numbers = new Set();
    addClaimNumbers(row, numbers);
    for (const number of numbers) episodeNumbers.add(number);
    const id = claimIdentity(row);
    if (id) rowsById.set(id, numbers);
    addToBeat(row?.beatId, numbers);
  }

  for (const beat of beats) {
    const beatId = beat?.beatId ?? beat?.id;
    const local = new Set();
    for (const claimId of Array.isArray(beat?.claimIds) ? beat.claimIds : []) {
      for (const number of rowsById.get(claimId) || []) local.add(number);
    }
    if (beat?.claims !== undefined) addClaimNumbers(beat.claims, local);
    addToBeat(beatId, local);
    for (const number of local) episodeNumbers.add(number);
  }
  return {episodeNumbers, numbersByBeat};
}

/** Check every visible numeric token in visual render nodes against current P01 claims. */
export function validateOnScreenNumbers({renderGraph, claims} = {}) {
  const {episodeNumbers, numbersByBeat} = numberSetsForClaims(claims);
  const findings = [];
  const nodes = Array.isArray(renderGraph?.nodes) ? renderGraph.nodes : [];
  for (const node of nodes) {
    if (node?.kind !== "visual") continue;
    const localNumbers = numbersByBeat.get(node.beatId) || new Set();
    for (const text of visibleStrings(node.treatmentParameters)) {
      for (const token of numericTokens(text)) {
        if (localNumbers.has(token.normalized) || episodeNumbers.has(token.normalized)) continue;
        findings.push({nodeId: node.nodeId ?? null, beatId: node.beatId ?? null, text, number: token.raw});
      }
    }
  }
  return {ok: findings.length === 0, findings};
}
