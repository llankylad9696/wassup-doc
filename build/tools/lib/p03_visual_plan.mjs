// P03 per-shot visual planner (W496 VisualPlanV1, user decision 2026-10-12 "Intelligent media selection before EP001").
// Before this, every shot of a beat cloned the beat's whole context: EP001's 463 shots carried 43 contexts, 21 shots about
// modern events were tagged 1932, and P04 searched ~39 distinct queries. One editorial call per beat now plans each shot:
// its visual role, the ideal frame, the shot's own subject/place/era (story state carried forward), hard exclusions, and a
// search set (literal / location-establishing / action / era-archival / generic stock). Plans are cached by content
// identity across runs and ships; a failed beat keeps the deterministic beat context (consumers tolerate absence).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {parsePModelJson} from "./p_model_json.mjs";

export const VISUAL_PLAN_TASK = "p03-visual-plan";
export const VISUAL_PLAN_VERSION = "visual-plan-v1";
export const VISUAL_ROLES = Object.freeze(["evidence", "establishing", "location", "process", "person", "object", "archival", "document", "map", "data", "metaphor", "texture"]);
const QUERY_KEYS = ["literal", "location", "action", "era", "generic"];
const sha = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
const text = (value, max) => typeof value === "string" && value.trim() ? value.normalize("NFKC").replace(/\s+/gu, " ").trim().slice(0, max) : null;
const list = (value, max, size) => Array.isArray(value) ? [...new Set(value.map(item => text(item, size)).filter(Boolean))].slice(0, max) : [];

/** Normalize a model row into VisualPlanV1 (bounded strings, known role, integer era years) and bind its hash. */
export function finalizeVisualPlan(row) {
  if (!row || typeof row !== "object") return null;
  const role = VISUAL_ROLES.includes(row.visualRole) ? row.visualRole : null, idealShot = text(row.idealShot, 200);
  if (!role || !idealShot) return null;
  const from = Number(row.era?.fromYear), to = Number(row.era?.toYear ?? row.era?.fromYear);
  const era = text(row.era?.label, 40) && Number.isInteger(from) && Number.isInteger(to) && from <= to ? {label: text(row.era.label, 40), fromYear: from, toYear: to} : null;
  const queries = Object.fromEntries(QUERY_KEYS.map(key => [key, text(row.queries?.[key], 80)]));
  if (!Object.values(queries).some(Boolean)) return null;
  const plan = {schemaVersion: "VisualPlanV1", visualRole: role, idealShot, subject: text(row.subject, 80), place: text(row.place, 80), era, mustShow: list(row.mustShow, 5, 80), mustAvoid: list(row.mustAvoid, 5, 80), queries};
  return {...plan, planHash: `sha256:${sha(plan)}`};
}

export function validateVisualPlan(plan) {
  const errors = [];
  if (!plan || plan.schemaVersion !== "VisualPlanV1") errors.push("schemaVersion must be VisualPlanV1");
  else {
    if (!VISUAL_ROLES.includes(plan.visualRole)) errors.push("visualRole is not a known role");
    if (!text(plan.idealShot, 200)) errors.push("idealShot is required");
    const {planHash, ...body} = plan;
    if (planHash !== `sha256:${sha(body)}`) errors.push("planHash does not bind the plan");
  }
  return {ok: errors.length === 0, errors};
}

const SYSTEM_TEXT = [
  "You are the visual planner for a documentary. For each narrated shot, decide what the viewer should SEE, using the shot's own words, its neighbours and the beat's sourced claims.",
  "Return strict JSON {\"shots\":[{\"shotId\",\"visualRole\",\"idealShot\",\"subject\",\"place\",\"era\":{\"label\",\"fromYear\",\"toYear\"}|null,\"mustShow\":[],\"mustAvoid\":[],\"queries\":{\"literal\",\"location\",\"action\",\"era\",\"generic\"}}]} with exactly one row per supplied shotId.",
  `visualRole is one of: ${VISUAL_ROLES.join(", ")}. Use establishing/location when the narration names a place the viewer should see (a region, city, river, landscape) even if it is not the main subject.`,
  "era is the period the shot SHOWS: a shot about a modern drought is modern even if the beat also mentions 1932. Carry subject, place and era forward from previousState and earlier shots unless the narration changes them.",
  "mustAvoid lists concrete visual traps that would mislead the viewer for this shot (e.g. 'office workers' when the narration means dam construction crews; 'modern machinery' for a 1930s scene; 'a different dam').",
  "queries are short search phrases (2-6 words, no years in literal/location/action/generic; put the period only in era): literal = the specific subject; location = an establishing view of the place (e.g. 'Black Canyon aerial'); action = the activity shown; era = archival phrasing for the period (e.g. 'Hoover Dam construction 1933'); generic = a stock-footage phrase that would still fit if nothing specific exists (e.g. 'concrete pouring construction'). Use null when a kind does not apply.",
  "Never invent facts beyond the narration and claims. Numbers in narration are written as words.",
].join("\n");

const shotWords = (requirement, words) => (requirement.sourceSpan?.wordIds || []).map(id => words.get(id)?.text ?? words.get(id)?.word ?? "").join(" ").replace(/\s+/g, " ").trim();
const contextSummary = context => ({
  entities: (context?.entities || []).map(row => row.name), places: (context?.places || []).map(row => row.label),
  eras: (context?.eras || []).map(row => row.label), actions: (context?.actions || []).map(row => row.label),
  claims: (context?.claims || []).map(row => String(row.text || "").slice(0, 300)),
});

/** Attach visualPlan to every requirement; one cached editorial call per beat, chapters in parallel. */
export async function attachVisualPlans({context, requirements, alignment, client, concurrency = 4, cacheDir = null}) {
  if (!client || typeof client.call !== "function") return {requirements, planned: 0, failedBeats: []};
  const words = new Map((alignment?.words || []).map(word => [word.wordId, word]));
  const bySpan = new Map();
  for (const row of requirements) {
    const key = `${row.beatId}\0${(row.sourceSpan?.wordIds || []).join(",")}`;
    if (!bySpan.has(key)) bySpan.set(key, {spanKey: key, beatId: row.beatId, chapterId: row.chapterId, first: row, narration: shotWords(row, words)});
  }
  const spans = [...bySpan.values()].sort((a, b) => (a.first.sourceSpan?.startMs ?? 0) - (b.first.sourceSpan?.startMs ?? 0));
  const beats = new Map();
  for (const span of spans) { if (!beats.has(span.beatId)) beats.set(span.beatId, {beatId: span.beatId, chapterId: span.chapterId, spans: []}); beats.get(span.beatId).spans.push(span); }
  const chapters = new Map();
  for (const beat of beats.values()) { if (!chapters.has(beat.chapterId)) chapters.set(beat.chapterId, []); chapters.get(beat.chapterId).push(beat); }
  const spec = typeof client.getTaskSpec === "function" ? client.getTaskSpec(VISUAL_PLAN_TASK) : null;
  const dir = cacheDir || path.join(context.root, "build/runtime/pipeline", context.episode, "visual_plans");
  fs.mkdirSync(dir, {recursive: true});
  const plans = new Map(), failedBeats = [];
  const planBeat = async (beat, previousState) => {
    const shots = beat.spans.map((span, index) => ({shotId: `s${index + 1}`, narration: span.narration}));
    const payload = {purpose: beat.spans[0].first.purpose, beatContext: contextSummary(beat.spans[0].first.context), previousState, shots};
    const identity = sha({version: VISUAL_PLAN_VERSION, system: SYSTEM_TEXT, payload, model: spec?.model || null, provider: spec?.provider || null});
    const file = path.join(dir, `${identity}.json`);
    let rows = null;
    try { rows = JSON.parse(fs.readFileSync(file, "utf8")).shots; } catch { rows = null; }
    if (!rows) {
      try {
        const result = await client.call(VISUAL_PLAN_TASK, {systemText: SYSTEM_TEXT, userText: JSON.stringify(payload), jsonMode: true, requestedOutputTokens: 6000});
        const parsed = parsePModelJson(result, {root: context.root, taskName: VISUAL_PLAN_TASK});
        rows = Array.isArray(parsed?.value?.shots) ? parsed.value.shots : Array.isArray(parsed?.shots) ? parsed.shots : null;
        if (rows) { const temp = `${file}.${process.pid}.tmp`; fs.writeFileSync(temp, JSON.stringify({schemaVersion: "VisualPlanBeatCacheV1", identity, shots: rows})); fs.renameSync(temp, file); }
      } catch (error) { failedBeats.push({beatId: beat.beatId, reason: String(error?.message || error).slice(0, 200)}); return previousState; }
    }
    let state = previousState;
    beat.spans.forEach((span, index) => {
      const plan = finalizeVisualPlan((rows || []).find(row => row?.shotId === `s${index + 1}`));
      if (!plan) return;
      plans.set(span.spanKey, plan);
      state = {subject: plan.subject, place: plan.place, era: plan.era?.label || null};
    });
    if (!beat.spans.every(span => plans.has(span.spanKey))) failedBeats.push({beatId: beat.beatId, reason: "one or more shots returned no valid plan"});
    return state;
  };
  const queue = [...chapters.values()];
  const worker = async () => { for (let chapter = queue.shift(); chapter; chapter = queue.shift()) { let state = null; for (const beat of chapter) state = await planBeat(beat, state); } };
  await Promise.all(Array.from({length: Math.max(1, Math.min(concurrency, queue.length))}, worker));
  const planned = requirements.map(row => {
    const plan = plans.get(`${row.beatId}\0${(row.sourceSpan?.wordIds || []).join(",")}`);
    return plan ? {...row, visualPlan: plan} : row;
  });
  return {requirements: planned, planned: planned.filter(row => row.visualPlan).length, failedBeats};
}
