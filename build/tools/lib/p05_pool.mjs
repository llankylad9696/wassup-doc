// W742 pool-first sourcing (user 2026-10-25: "gather all relevant media and THEN place into beats"). The way an archive producer and
// an editor work: the episode's whole bin (every candidate any search returned) is logged once per asset, an editor pass places
// logged assets onto beats from the whole bin, the existing P05 pair judge verifies only those placements, and only beats the bin
// cannot fill go back to search (pickups). EP001 P05 2026-10-25: 4,603 candidates, 1,643 ever judged, 114 of 379 beats never had a
// candidate checked, because each beat only saw its own search results (P04 shortlist: 8 per beat, 3 per provider).
// This module is pure: text, prefilter ranking and the log/placement request and answer contracts. p05_checks.mjs owns dispatch.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {requirementAnchorNames} from "./coverage_sections.mjs";

export const P05_ASSET_LOG_TASK = "p05-asset-log", P05_PLACEMENT_TASK = "p05-placement";
export const P05_ASSET_LOG_VERSION = "p05-asset-log-v1", P05_PLACEMENT_VERSION = "p05-placement-v1";
const sha = value => crypto.createHash("sha256").update(typeof value === "string" ? value : JSON.stringify(value)).digest("hex");
const idOf = row => row?.opportunityId || row?.requirementId || row?.id;
const STOP = new Set("the and for with from that this into over under onto its are was were has have had his her their they them then than but not all any can may one two three of in on at to by as an or a is be it new old view image photo photograph picture file jpg jpeg png tif tiff webm mp4 commons wikimedia".split(" "));

export function tokens(text) {
  return String(text || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter(word => word.length >= 3 && !STOP.has(word) && !/^\d{1,2}$/.test(word));
}

// The asset's own words: its file/record name (URL slug), catalogue title, what found it, and the asset log once it exists.
export function candidateText(candidate, {evidence = null, log = null} = {}) {
  let slug = "";
  try { const url = new URL(String(candidate?.sourceUrl || "")); slug = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "").replace(/^File:/i, "").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[_-]+/g, " "); } catch {}
  const parts = [slug, evidence?.title, ...(candidate?.relevance?.queryTerms || [])];
  if (log) parts.push(log.caption, ...(log.places || []), ...(log.entities || []), ...(log.objects || []), log.era?.look, log.era?.yearGuess ? String(log.era.yearGuess) : "");
  return parts.filter(Boolean).join(" ");
}

export function requirementText(requirement) {
  const plan = requirement?.visualPlan || {}, context = requirement?.context || {};
  return [plan.subject, plan.idealShot, plan.place, plan.era?.label, ...(plan.mustShow || []), ...[...requirementAnchorNames(requirement)],
    ...(context.places || []).map(row => row.label), ...(context.entities || []).map(row => row.name), ...(context.actions || []).map(row => row.label)].filter(Boolean).join(" ");
}

// Inverse document frequency over the bin: a word every asset carries ("hoover") ranks less than a distinguishing one ("spillway").
export function buildPoolIndex(entries) {
  const df = new Map(), docs = entries.map(entry => ({...entry, words: new Set(tokens(entry.text))}));
  for (const doc of docs) for (const word of doc.words) df.set(word, (df.get(word) || 0) + 1);
  const n = Math.max(1, docs.length), idf = new Map([...df].map(([word, count]) => [word, Math.log(1 + n / count)]));
  return {docs, idf};
}

// Prefilter only (cheap, recall-oriented): it decides which logged assets the editor pass sees for a beat, never what is accepted.
// An anchor name (entity/place) of the beat present in the asset text weighs double (never required: a visual caption rarely names
// the place; EP001 recall of accepted pairs at 40 fell from 0.52 to 0.48 with it required); a beat that needs footage ranks video first.
export function rankPool({requirement, index, exclude = new Set(), limit = 40, wantsFootage = false}) {
  const want = new Set(tokens(requirementText(requirement))), anchors = new Set([...requirementAnchorNames(requirement)].flatMap(name => tokens(name)));
  const rows = [];
  for (const doc of index.docs) {
    if (exclude.has(doc.candidateId)) continue;
    let score = 0;
    for (const word of want) if (doc.words.has(word)) { const weight = index.idf.get(word) || 0; score += anchors.has(word) ? 2 * weight : weight; }
    if (score <= 0) continue;
    rows.push({candidateId: doc.candidateId, score: score + (wantsFootage && /video/.test(String(doc.mediaType || "")) ? 1 : 0)});
  }
  return rows.sort((a, b) => b.score - a.score || a.candidateId.localeCompare(b.candidateId)).slice(0, limit);
}

// ---- asset log: one description per asset, cached per candidate + preview identity -------------------------------------------
export function assetLogKey(candidate, previewUrl) { return sha({version: P05_ASSET_LOG_VERSION, candidateId: candidate?.candidateId, providerItemId: candidate?.providerItemId || null, previewUrl: previewUrl || null}); }
export function createAssetLogStore({root, episode}) {
  const dir = path.join(root, "build", "runtime", "pipeline", episode, "checks_cache", "asset_log"), file = key => path.join(dir, `${key}.json`);
  return {
    read(key) { try { const row = JSON.parse(fs.readFileSync(file(key), "utf8")); return row?.key === key && validAssetLog(row.log) ? row : null; } catch { return null; } },
    write(key, row) { fs.mkdirSync(dir, {recursive: true}); const target = file(key), temp = `${target}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(temp, `${JSON.stringify({...row, key})}\n`, {flag: "wx"}); fs.renameSync(temp, target); },
  };
}
const LOOKS = ["historical-monochrome", "historical-colour", "modern-colour", "drawing-or-diagram", "map", "document-or-text", "satellite-or-aerial", "render-or-graphic", "unclear"];
const SHOTS = ["wide", "medium", "close", "aerial", "interior", "detail", "unclear"];
export const P05_ASSET_LOG_SCHEMA = Object.freeze({type: "object", properties: {assets: {type: "array", items: {type: "object", properties: {
  index: {type: "integer"}, caption: {type: "string"}, places: {type: "array", items: {type: "string"}}, entities: {type: "array", items: {type: "string"}},
  objects: {type: "array", items: {type: "string"}}, look: {type: "string", enum: LOOKS}, yearGuess: {type: "integer"}, shot: {type: "string", enum: SHOTS},
  usable: {type: "boolean"}}, required: ["index", "caption", "places", "entities", "objects", "look", "yearGuess", "shot", "usable"]}}}, required: ["assets"]});
export const P05_ASSET_LOG_SYSTEM = "You log archive and stock media for a documentary editor. Describe only what is visible in each image: never guess a place, " +
  "person or date that the image itself does not show (a caption, sign or landmark you can see counts). usable=false for a blank, broken, watermark-only or unreadable image.";
export function buildAssetLogRequest(items) {
  const media = items.map((item, i) => ({mimeType: item.mimeType, base64: item.base64, label: `Asset ${i + 1}`}));
  const userText = `Log each asset above, one entry per asset index 1..${items.length} in order. caption: one plain sentence of what is shown. places/entities/objects: ` +
    `only what is visible or legible. look: ${LOOKS.join("|")}. yearGuess: a year only when the image itself dates it (a legible date, or clearly 1930s construction), else 0. ` +
    `shot: ${SHOTS.join("|")}. Return only JSON {"assets":[...]}.`;
  return {systemText: P05_ASSET_LOG_SYSTEM, userText, media};
}
const words = value => Array.isArray(value) ? value.filter(item => typeof item === "string" && item.trim()).map(item => item.trim().slice(0, 80)).slice(0, 8) : [];
export function validAssetLog(log) { return Boolean(log && typeof log.caption === "string" && log.caption.trim() && LOOKS.includes(log.era?.look) && SHOTS.includes(log.shot) && typeof log.usable === "boolean"); }
export function parseAssetLogAnswer({text, count}) {
  let body; try { body = JSON.parse(String(text || "").replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return Array(count).fill(null); }
  const out = Array(count).fill(null);
  for (const row of Array.isArray(body?.assets) ? body.assets : []) {
    const i = Number(row?.index) - 1; if (!Number.isInteger(i) || i < 0 || i >= count || out[i]) continue;
    const log = {caption: String(row.caption || "").trim().slice(0, 300), places: words(row.places), entities: words(row.entities), objects: words(row.objects),
      era: {look: row.look, yearGuess: Number.isInteger(row.yearGuess) && row.yearGuess > 1800 && row.yearGuess < 2100 ? row.yearGuess : null}, shot: row.shot, usable: row.usable === true};
    out[i] = validAssetLog(log) ? log : null;
  }
  return out;
}
// A P05 pair verdict already describes its sheet (visualAssessment.caption); that caption seeds the asset's log for every other beat.
export function logFromJudgeCaption(caption) {
  const text = String(caption || "").trim(); if (!text) return null;
  return {caption: text.slice(0, 300), places: [], entities: [], objects: [], era: {look: "unclear", yearGuess: null}, shot: "unclear", usable: true, source: "judge-caption"};
}

// ---- placement: the editor pass over the bin for a batch of beats --------------------------------------------------------------
export const P05_PLACEMENT_SCHEMA = Object.freeze({type: "object", properties: {placements: {type: "array", items: {type: "object", properties: {
  beat: {type: "integer"}, assets: {type: "array", items: {type: "integer"}}}, required: ["beat", "assets"]}}}, required: ["placements"]});
// Recall, not precision: the pair judge verifies every pick (EP001 shadow run 2026-10-25: a strict editor prompt placed 2 of 8 open
// beats from 160 logged assets; this one placed all 8).
export const P05_PLACEMENT_SYSTEM = "You are a documentary editor placing logged archive and stock media onto narrated beats. A strict judge verifies every pick " +
  "against its beat, so your job is recall: for each beat pick every asset whose logged content could plausibly serve it (same subject, " +
  "place or era, or a fitting establishing, process or context shot), best match first, up to the limit. Skip assets whose log contradicts " +
  "the beat (wrong place, wrong era look, or something the beat must avoid) and never add unrelated assets to fill the list. Leave a beat " +
  "empty only when no asset could plausibly serve it.";
export function buildPlacementRequest({beats, assets, perBeat}) {
  const body = {
    beats: beats.map((row, i) => {const plan = row.requirement.visualPlan || {}; return {beat: i + 1, subject: plan.subject || null, idealShot: plan.idealShot || null, place: plan.place || null, era: plan.era?.label || null, mustShow: plan.mustShow || [], mustAvoid: plan.mustAvoid || [], needsFootage: Boolean(row.wantsFootage)};}),
    assets: assets.map((row, i) => ({asset: i + 1, media: row.mediaType || null, log: row.log ? {caption: row.log.caption, places: row.log.places, entities: row.log.entities, look: row.log.era?.look, year: row.log.era?.yearGuess, shot: row.log.shot} : null, name: row.name || null})),
  };
  const userText = `${JSON.stringify(body)}\nFor every beat return up to ${perBeat} asset numbers, best first. Return only JSON {"placements":[{"beat":1,"assets":[...]},...]} with one entry per beat 1..${beats.length}.`;
  return {systemText: P05_PLACEMENT_SYSTEM, userText};
}
export function parsePlacementAnswer({text, beats, assets, perBeat}) {
  const out = new Map(beats.map(row => [idOf(row.requirement), []]));
  let body; try { body = JSON.parse(String(text || "").replace(/^```(?:json)?\s*|\s*```$/g, "")); } catch { return {ok: false, placements: out}; }
  for (const row of Array.isArray(body?.placements) ? body.placements : []) {
    const beat = beats[Number(row?.beat) - 1]; if (!beat) continue;
    const list = out.get(idOf(beat.requirement));
    for (const value of Array.isArray(row.assets) ? row.assets : []) {
      const asset = assets[Number(value) - 1]; if (!asset || list.includes(asset.candidateId) || list.length >= perBeat) continue;
      list.push(asset.candidateId);
    }
  }
  return {ok: true, placements: out};
}
export function placementDigest() { return sha({version: P05_PLACEMENT_VERSION, system: P05_PLACEMENT_SYSTEM, schema: P05_PLACEMENT_SCHEMA, log: {version: P05_ASSET_LOG_VERSION, system: P05_ASSET_LOG_SYSTEM, schema: P05_ASSET_LOG_SCHEMA}}); }
export function createSemaphore(limit) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new TypeError("P05 pool concurrency must be a positive integer");
  let active = 0; const waiting = [];
  return async task => { if (active >= limit) await new Promise(resolve => waiting.push(resolve)); active++; try { return await task(); } finally { active--; waiting.shift()?.(); } };
}
// Bytes Gemini accepts as an image part; anything else is not logged from pixels (it stays text-matched).
export function imageMimeOf(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8) return "image/jpeg";
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buffer.length > 12 && buffer.subarray(0, 4).toString("latin1") === "RIFF" && buffer.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}
