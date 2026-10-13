import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";

const sha256 = value => crypto.createHash("sha256").update(value, "utf8").digest("hex");
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const nonEmpty = value => typeof value === "string" && value.trim().length > 0;
const array = value => Array.isArray(value) ? value : [];
const idOf = (row, ...keys) => keys.map(key => row?.[key]).find(nonEmpty);
const ids = (rows, idKey, ...alternates) => array(rows).map(row => idOf(row, idKey, ...alternates)).filter(Boolean);
const fail = (code, path, message) => ({code, path, message});

function normalizeClaims(rows) {
  return array(rows).map(row => ({claimId: idOf(row, "claimId", "id"), text: row.text || row.claim, sourceRefIds: array(row.sourceRefIds || row.sourceIds)}));
}

function normalizeSourceRefs(rows) {
  return array(rows).map(row => ({sourceRefId: idOf(row, "sourceRefId", "id"), url: row.url, title: row.title, ...(row.accessedAt ? {accessedAt: row.accessedAt} : {})}));
}

function normalizePronunciations(rows) {
  return array(rows).map(row => ({term: row.term, pronunciation: row.pronunciation || row.ipaOrPhonetic, locale: row.locale || "en-GB", ...(row.entityId ? {entityId: row.entityId} : {})}));
}

function authoredBeatRows(beats) {
  if (Array.isArray(beats)) return {rows: beats, episodeId: null};
  if (isObject(beats) && Array.isArray(beats.beats)) return {rows: beats.beats, episodeId: beats.episodeId || beats.episode || null};
  return {rows: [], episodeId: null};
}

function chapterRows(beats, retainedChapters = null) {
  if(Array.isArray(retainedChapters))return retainedChapters.map(row=>({chapterId:row.chapterId,title:row.title,beatIds:[...row.beatIds]}));
  const chapters = [];
  let current = null;
  for (const beat of beats) {
    const starts = beat.sectionStart === true || beat.chapterStart === true || beat.isSectionStart === true || current === null;
    if (starts) {
      current = {chapterId: `chapter-${chapters.length + 1}`, title: beat.sectionTitle || beat.section || beat.sectionName || `Chapter ${chapters.length + 1}`, beatIds: []};
      chapters.push(current);
    }
    current.beatIds.push(beat.id);
  }
  return chapters;
}

/** Convert retained S06 prose and authored contextual records into a typed package. */
export function convertRetainedScript({scriptText, beats, claims, entities, aliases, dates, places, actions, sourceRefs, pronunciations, negativeContext, standards, chapters} = {}) {
  if (typeof scriptText !== "string") throw Object.assign(new Error("scriptText is required"), {code: "MISSING_FIELD"});
  const authored = authoredBeatRows(beats);
  const episodeId = authored.episodeId || beats?.episodeId || beats?.episode;
  if (!nonEmpty(episodeId)) throw Object.assign(new Error("beats must carry episode or episodeId"), {code: "MISSING_FIELD"});
  const convertedBeats = authored.rows.map(beat => ({
    beatId: beat.id,
    narration: beat.narration,
    claimIds: array(beat.claimIds),
    entityIds: array(beat.entityIds),
    dateIds: array(beat.dateIds),
    placeIds: array(beat.placeIds),
    actionIds: array(beat.actionIds),
    sourceRefIds: array(beat.sourceRefIds || beat.sourceIds),
    negativeContextIds: array(beat.negativeContextIds),
  }));
  const packageValue = {
    schemaVersion: "2.0.0", episodeId, scriptText, scriptHash: sha256(scriptText),
    chapters: chapterRows(authored.rows,chapters), beats: convertedBeats,
    claims: normalizeClaims(claims), entities: array(entities), aliases: array(aliases), dates: array(dates), places: array(places), actions: array(actions),
    sourceRefs: normalizeSourceRefs(sourceRefs), pronunciations: normalizePronunciations(pronunciations), negativeContext: array(negativeContext),
    standardsStatus: standards == null ? "BLOCKED" : (standards.status || standards.statusId || "PENDING"),
  };
  const validation = validateScriptPackage(packageValue);
  if (!validation.valid) throw Object.assign(new Error(`invalid ScriptPackageV2: ${validation.errors.map(error => error.code).join(", ")}`), {errors: validation.errors});
  return packageValue;
}

/** Validate required shape, ordered references, contextual closure, prose hash, and conflicts. */
export function validateScriptPackage(value, context = {}) {
  const errors = [];
  if (!isObject(value)) return {valid: false, errors: [fail("SCHEMA_MISMATCH", "$", "package must be an object")]};
  const required = ["schemaVersion", "episodeId", "scriptText", "scriptHash", "chapters", "beats", "claims", "entities", "aliases", "dates", "places", "actions", "sourceRefs", "pronunciations", "negativeContext", "standardsStatus"];
  for (const key of required) if (!(key in value)) errors.push(fail("MISSING_FIELD", `$.${key}`, `${key} is required`));
  if (value.schemaVersion !== "2.0.0") errors.push(fail("SCHEMA_MISMATCH", "$.schemaVersion", "schemaVersion must be 2.0.0"));
  if (!/^EP\d{3}$/.test(value.episodeId || "")) errors.push(fail("SCHEMA_MISMATCH", "$.episodeId", "episodeId must match EP###"));
  if (typeof value.scriptText !== "string" || !value.scriptText.trim()) errors.push(fail("MISSING_FIELD", "$.scriptText", "retained scriptText is required"));
  else if (value.scriptHash !== sha256(value.scriptText)) errors.push(fail("SCHEMA_MISMATCH", "$.scriptHash", "scriptHash does not match retained scriptText"));
  for (const key of ["chapters", "beats", "claims", "entities", "aliases", "dates", "places", "actions", "sourceRefs", "pronunciations", "negativeContext"])
    if (!Array.isArray(value[key])) errors.push(fail(Array.isArray(value[key]) ? "SCHEMA_MISMATCH" : "MISSING_FIELD", `$.${key}`, `${key} must be an array`));
  const records = ["chapters", "beats", "claims", "entities", "aliases", "dates", "places", "actions", "sourceRefs", "pronunciations", "negativeContext"];
  for (const key of records) if (Array.isArray(value[key])) for (const [index, row] of value[key].entries()) if (!isObject(row)) errors.push(fail("SCHEMA_MISMATCH", `$.${key}[${index}]`, "record must be an object"));
  const refMap = new Map([
    ["claimIds", new Set(ids(value.claims, "claimId", "id"))], ["entityIds", new Set(ids(value.entities, "entityId", "id"))],
    ["dateIds", new Set(ids(value.dates, "dateId", "id"))], ["placeIds", new Set(ids(value.places, "placeId", "id"))],
    ["actionIds", new Set(ids(value.actions, "actionId", "id"))], ["sourceRefIds", new Set(ids(value.sourceRefs, "sourceRefId", "id"))],
    ["negativeContextIds", new Set(ids(value.negativeContext, "negativeContextId", "id"))],
  ]);
  const allIds = new Map();
  for (const [collection, key, alt] of [["claims","claimId","id"],["entities","entityId","id"],["aliases","aliasId","id"],["dates","dateId","id"],["places","placeId","id"],["actions","actionId","id"],["sourceRefs","sourceRefId","id"],["negativeContext","negativeContextId","id"]]) {
    for (const [index, row] of array(value[collection]).entries()) {
      const id = idOf(row, key, alt);
      if (!id) errors.push(fail("MISSING_FIELD", `$.${collection}[${index}].${key}`, `${key} is required`));
      else if (allIds.has(id)) errors.push(fail("CONTEXT_CONFLICT", `$.${collection}[${index}].${key}`, `duplicate context id ${id}`));
      else allIds.set(id, `${collection}[${index}]`);
    }
  }
  const requiredText = {
    claims: [["text"]], entities: [["name"], ["type"]], aliases: [["entityId"], ["value"]], dates: [["label"], ["startYear"], ["endYear"]],
    places: [["label"]], actions: [["label"]], sourceRefs: [["url"], ["title"]], negativeContext: [["mustAvoid"]],
  };
  for (const [collection, fields] of Object.entries(requiredText)) for (const [index, row] of array(value[collection]).entries())
    for (const [field] of fields) if (!(field in row) || row[field] == null || row[field] === "") errors.push(fail("MISSING_FIELD", `$.${collection}[${index}].${field}`, `${field} is required`));
  for (const [index, beat] of array(value.beats).entries()) {
    for (const field of ["claimIds", "entityIds", "dateIds", "placeIds", "actionIds", "sourceRefIds", "negativeContextIds"]) {
      // Claims and citations are beat-specific. A package can contain supported claims
      // for some beats while a transition or question carries none of its own.
      const emptyAllowed=field==="claimIds"||field==="sourceRefIds";
      if (!Array.isArray(beat[field]) || !beat[field].length&&!emptyAllowed) errors.push(fail("KEYWORD_ONLY_CONTEXT", `$.beats[${index}].${field}`, `every beat requires nonempty ${field} when the retained package declares that context`));
      for (const id of array(beat[field])) if (!refMap.get(field)?.has(id)) errors.push(fail("MISSING_FIELD", `$.beats[${index}].${field}`, `unresolved ${field} reference ${id}`));
    }
    if (!nonEmpty(beat.beatId) || !nonEmpty(beat.narration)) errors.push(fail("MISSING_FIELD", `$.beats[${index}]`, "beatId and narration are required"));
  }
  for (const [index, chapter] of array(value.chapters).entries()) {
    if (!nonEmpty(chapter.chapterId) || !nonEmpty(chapter.title) || !Array.isArray(chapter.beatIds) || !chapter.beatIds.length) errors.push(fail("MISSING_FIELD", `$.chapters[${index}]`, "chapterId, title, and beatIds are required"));
  }
  const beatIds = array(value.beats).map(row => row.beatId);
  const chapterBeatIds = array(value.chapters).flatMap(row => array(row.beatIds));
  if (JSON.stringify(beatIds) !== JSON.stringify(chapterBeatIds)) errors.push(fail("CONTEXT_CONFLICT", "$.chapters", "chapter beat order must exactly match authored beat order"));
  const entityIds = new Set(ids(value.entities, "entityId", "id"));
  for (const [index, alias] of array(value.aliases).entries()) if (!entityIds.has(alias.entityId)) errors.push(fail("MISSING_FIELD", `$.aliases[${index}].entityId`, `alias references unknown entity ${alias.entityId}`));
  const claimIds = new Set(ids(value.claims, "claimId", "id"));
  if (context.requireStandards === true) for (const [index, claim] of array(value.claims).entries())
    if (!array(claim.sourceRefIds || claim.sourceIds).length) errors.push(fail("MISSING_FIELD", `$.claims[${index}].sourceRefIds`, "final script claim requires source evidence"));
  for (const [index, claim] of array(value.claims).entries()) for (const id of array(claim.sourceRefIds || claim.sourceIds)) if (!refMap.get("sourceRefIds").has(id)) errors.push(fail("MISSING_FIELD", `$.claims[${index}].sourceRefIds`, `claim references unknown source ${id}`));
  const contextRecords = [...array(value.entities), ...array(value.dates), ...array(value.places), ...array(value.actions), ...array(value.negativeContext)];
  const knownContext = new Set(contextRecords.map(row => idOf(row, "entityId", "dateId", "placeId", "actionId", "negativeContextId", "id")));
  for (const [index, beat] of array(value.beats).entries()) {
    const selected = [...beat.entityIds, ...beat.dateIds, ...beat.placeIds, ...beat.actionIds, ...beat.negativeContextIds];
    for (const row of contextRecords) {
      const rowId = idOf(row, "entityId", "dateId", "placeId", "actionId", "negativeContextId", "id");
      if (selected.includes(rowId) && array(row.conflictsWith).some(id => selected.includes(id))) errors.push(fail("CONTEXT_CONFLICT", `$.beats[${index}]`, `${rowId} conflicts with selected context`));
    }
  }
  for (const row of array(value.aliases)) if (!knownContext.has(row.entityId)) errors.push(fail("MISSING_FIELD", "$.aliases", `alias entity ${row.entityId} is unresolved`));
  for (const [index, pronunciation] of array(value.pronunciations).entries()) if (pronunciation.entityId && !entityIds.has(pronunciation.entityId)) errors.push(fail("MISSING_FIELD", `$.pronunciations[${index}].entityId`, `pronunciation references unknown entity ${pronunciation.entityId}`));
  if (!["PASS", "FAIL", "PENDING", "BLOCKED"].includes(value.standardsStatus)) errors.push(fail("SCHEMA_MISMATCH", "$.standardsStatus", "standardsStatus must be PASS, FAIL, PENDING, or BLOCKED"));
  if (value.standardsStatus !== "BLOCKED" && !nonEmpty(value.standardsStatus)) errors.push(fail("MISSING_FIELD", "$.standardsStatus", "standards status is required"));
  if (context.requireStandards === true && value.standardsStatus !== "PASS") errors.push(fail("MISSING_FIELD", "$.standardsStatus", "final script requires PASS channel standards evidence"));
  return {valid: errors.length === 0, errors};
}

/** Atomically persist a validated package beneath the checkout root. */
export function writeScriptPackageAtomic({root, episode, package: packageValue} = {}) {
  const validation = validateScriptPackage(packageValue);
  if (!validation.valid) throw Object.assign(new Error(`cannot write invalid ScriptPackageV2: ${validation.errors.map(error => error.code).join(", ")}`), {errors: validation.errors});
  if (!/^EP\d{3}$/.test(episode || "") || episode !== packageValue.episodeId) throw Object.assign(new Error("episode must match package episodeId"), {code: "MISSING_FIELD"});
  const output = path.resolve(root, "scripts", episode, "script_package.v2.json");
  fs.mkdirSync(path.dirname(output), {recursive: true});
  const temp = `${output}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(packageValue, null, 2)}\n`, {encoding: "utf8", flag: "wx"});
    renameWithRetry(temp, output);
  } finally { if (fs.existsSync(temp)) fs.rmSync(temp, {force: true}); }
  return output;
}
