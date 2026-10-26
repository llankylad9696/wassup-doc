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
import {loadCoverageFeedback, loadOptionCoverageFeedback, sourceSpansHash} from "./coverage_feedback.mjs";

export const VISUAL_PLAN_TASK = "p03-visual-plan";
// v2 (W572): the prompt and cache identity carry only deterministic inputs. v1 chained the previous beat's MODEL OUTPUT
// (previousState), so one re-asked beat changed every later beat's identity in its chapter (EP001 2026-10-14: one
// "modern day" -> "modern" wording change re-asked the rest of the chain) and forced each chapter to plan sequentially.
export const VISUAL_PLAN_VERSION = "visual-plan-v3";
export const VISUAL_REPLAN_VERSION = "visual-replan-v3";
const LEGACY_VISUAL_PLAN_VERSION = "visual-plan-v1", LEGACY_VISUAL_REPLAN_VERSION = "visual-replan-v1";
export const VISUAL_ROLES = Object.freeze(["evidence", "establishing", "location", "process", "person", "object", "archival", "document", "map", "data", "metaphor", "texture"]);
export const EDITORIAL_INTENTS = Object.freeze(["prove", "quote", "locate", "quantify", "compare", "process", "reveal", "establish", "rest", "transition"]);
export const TREATMENT_INTENTS = Object.freeze(["document-highlight", "quote-text-match", "quote-card", "map-locate", "chart-quantify", "before-after", "process-3d", "detail-spotlight", "footage-establish", "footage-action", "footage-proof", "document-proof", "person-portrait", "object-detail", "scene-texture", "rest-image", "transition"]);
// W619 claim levels (user 2026-10-16 archive-first sourcing): what a shot asserts to the viewer, derived from the planner's visual role so
// cached plans are reused (no re-plan). literal = the viewer is shown THE named place, object, record or moment (no GENERIC stand-in);
// representative = the beat's subject type in a consistent region and era (GENERIC only through W613 corroboration); abstract = numbers
// and geography, served first by a data or map treatment. An unknown role or missing plan is literal (fail closed).
export const CLAIM_LEVELS = Object.freeze(["literal", "representative", "abstract"]);
export const CLAIM_LEVEL_BY_ROLE = Object.freeze({evidence: "literal", establishing: "literal", location: "literal", archival: "literal", document: "literal",
  process: "representative", person: "representative", object: "representative", metaphor: "representative", texture: "representative", data: "abstract", map: "abstract"});
export const claimLevelForPlan = plan => CLAIM_LEVEL_BY_ROLE[plan?.visualRole] || "literal";
export const claimLevelOf = requirement => CLAIM_LEVELS.includes(requirement?.claimLevel) ? requirement.claimLevel : "literal";
const QUERY_KEYS = ["literal", "location", "action", "era", "generic"];
const sha = value => crypto.createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}
const text = (value, max) => typeof value === "string" && value.trim() ? value.normalize("NFKC").replace(/\s+/gu, " ").trim().slice(0, max) : null;
const list = (value, max, size) => Array.isArray(value) ? [...new Set(value.map(item => text(item, size)).filter(Boolean))].slice(0, max) : [];

const normalizeEra = value => {
  const from = Number(value?.fromYear), to = Number(value?.toYear ?? value?.fromYear), label = text(value?.label, 40);
  return label && Number.isInteger(from) && Number.isInteger(to) && from <= to ? {label, fromYear: from, toYear: to} : null;
};
const normalizeQueries = value => Object.fromEntries(QUERY_KEYS.map(key => [key, text(value?.[key], 80)]));
const normalizeSourceNeed = (value, fallback) => {
  const need = value && typeof value === "object" ? value : {};
  const searchSet = normalizeQueries(need.searchSet || need.queries || fallback?.queries);
  if (!Object.values(searchSet).some(Boolean)) return null;
  const role = VISUAL_ROLES.includes(need.role) ? need.role : fallback?.visualRole;
  if (!role) return null;
  return {role, subject: text(need.subject, 80) || fallback?.subject || null, era: normalizeEra(need.era) || fallback?.era || null, searchSet};
};

/** Normalize a VisualPlanV1 or V2 model/cache row and bind its hash. V1 remains readable for retained evidence. */
export function finalizeVisualPlan(row, {requireV2 = false} = {}) {
  if (!row || typeof row !== "object") return null;
  const role = VISUAL_ROLES.includes(row.visualRole) ? row.visualRole : null, idealShot = text(row.idealShot, 200);
  if (!role || !idealShot) return null;
  const era = normalizeEra(row.era), queries = normalizeQueries(row.queries);
  if (!Object.values(queries).some(Boolean)) return null;
  const base = {visualRole: role, idealShot, subject: text(row.subject, 80), place: text(row.place, 80), era, mustShow: list(row.mustShow, 5, 80), mustAvoid: list(row.mustAvoid, 5, 80), queries};
  const validOptions = Array.isArray(row.options) && row.options.length >= 2 && row.options.length <= 3 && EDITORIAL_INTENTS.includes(row.intent);
  if (!validOptions) {
    if (requireV2) return null;
    const plan = {schemaVersion: "VisualPlanV1", ...base};
    return {...plan, planHash: `sha256:${sha(plan)}`};
  }
  const options = row.options.map((option, index) => {
    const rank = Number(option?.rank);
    const sourceNeed = normalizeSourceNeed(option?.sourceNeed, {...base, visualRole: role});
    const treatmentIntent = TREATMENT_INTENTS.includes(option?.treatmentIntent) ? option.treatmentIntent : null;
    const whyBest = text(option?.whyBest, 240);
    if (rank !== index + 1 || !sourceNeed || !treatmentIntent || !whyBest) return null;
    return {rank, sourceNeed, treatmentIntent, whyBest};
  });
  if (options.some(option => !option)) return null;
  const plan = {schemaVersion: "VisualPlanV2", ...base, intent: row.intent, options};
  return {...plan, planHash: `sha256:${sha(plan)}`};
}

export function validateVisualPlan(plan) {
  const errors = [];
  if (!plan || !["VisualPlanV1", "VisualPlanV2"].includes(plan.schemaVersion)) errors.push("schemaVersion must be VisualPlanV1 or VisualPlanV2");
  else {
    if (!VISUAL_ROLES.includes(plan.visualRole)) errors.push("visualRole is not a known role");
    if (!text(plan.idealShot, 200)) errors.push("idealShot is required");
    if (plan.schemaVersion === "VisualPlanV2") {
      if (!EDITORIAL_INTENTS.includes(plan.intent)) errors.push("intent is not a known editorial intent");
      if (!Array.isArray(plan.options) || plan.options.length < 2 || plan.options.length > 3) errors.push("V2 requires two or three ranked options");
      else for (const [index, option] of plan.options.entries()) {
        if (option?.rank !== index + 1 || !TREATMENT_INTENTS.includes(option?.treatmentIntent) || !text(option?.whyBest, 240)) errors.push(`options[${index}] is malformed`);
        if (!option?.sourceNeed || !VISUAL_ROLES.includes(option.sourceNeed.role) || !Object.values(normalizeQueries(option.sourceNeed.searchSet)).some(Boolean)) errors.push(`options[${index}].sourceNeed is malformed`);
      }
    }
    const {planHash, ...body} = plan;
    if (planHash !== `sha256:${sha(body)}`) errors.push("planHash does not bind the plan");
  }
  return {ok: errors.length === 0, errors};
}

const systemText = carry => [
  "You are the visual planner for a documentary. For each narrated shot, decide what the viewer should SEE, using the shot's own words, its neighbours and the beat's sourced claims.",
  "Return strict JSON {\"shots\":[{\"shotId\",\"visualRole\",\"idealShot\",\"subject\",\"place\",\"era\":{\"label\",\"fromYear\",\"toYear\"}|null,\"mustShow\":[],\"mustAvoid\":[],\"queries\":{\"literal\",\"location\",\"action\",\"era\",\"generic\"},\"intent\",\"options\":[{\"rank\":1,\"sourceNeed\":{\"role\",\"subject\",\"era\",\"searchSet\":{\"literal\",\"location\",\"action\",\"era\",\"generic\"}},\"treatmentIntent\",\"whyBest\"}]}]} with exactly one row per supplied shotId and two or three options in rank order.",
  `intent is one of: ${EDITORIAL_INTENTS.join(", ")}. treatmentIntent is one of: ${TREATMENT_INTENTS.join(", ")}.`,
  "Rank by the strongest way to serve the narration's editorial intent. A quote or claim whose words come from a sourced document must rank a document-highlight or quote-text-match option first; give that option document as its sourceNeed.role and use exact quoted words as search phrases only when present in supplied claims.",
  "Search every ranked option. sourceNeed.searchSet uses short provider query phrases; do not put a treatment name in a source query. Keep distinct source needs when footage, documents, maps or data answer the line differently.",
  `visualRole is one of: ${VISUAL_ROLES.join(", ")}. Use establishing/location when the narration names a place the viewer should see (a region, city, river, landscape) even if it is not the main subject.`,
  `era is the period the shot SHOWS: a shot about a modern drought is modern even if the beat also mentions 1932. ${carry}`,
  "mustAvoid lists concrete visual traps that would mislead the viewer for this shot (e.g. 'office workers' when the narration means dam construction crews; 'modern machinery' for a 1930s scene; 'a different dam').",
  "queries are short search phrases (2-6 words, no years in literal/location/action/generic; put the period only in era): literal = the specific subject; location = an establishing view of the place (e.g. 'Black Canyon aerial'); action = the activity shown; era = archival phrasing for the period (e.g. 'Hoover Dam construction 1933'); generic = a stock-footage phrase that would still fit if nothing specific exists (e.g. 'concrete pouring construction'). Use null when a kind does not apply.",
  "Never invent facts beyond the narration and claims. Numbers in narration are written as words.",
].join("\n");
const SYSTEM_TEXT = systemText("Carry subject, place and era forward from previousBeat (the narration and sourced context just before this beat) and earlier shots unless the narration changes them.");
// The actual VisualPlanV1 prompt and payload shape stay fixed for cache identity migration.
const legacySystemText = carry => [
  "You are the visual planner for a documentary. For each narrated shot, decide what the viewer should SEE, using the shot's own words, its neighbours and the beat's sourced claims.",
  "Return strict JSON {\"shots\":[{\"shotId\",\"visualRole\",\"idealShot\",\"subject\",\"place\",\"era\":{\"label\",\"fromYear\",\"toYear\"}|null,\"mustShow\":[],\"mustAvoid\":[],\"queries\":{\"literal\",\"location\",\"action\",\"era\",\"generic\"}}]} with exactly one row per supplied shotId.",
  `visualRole is one of: ${VISUAL_ROLES.join(", ")}. Use establishing/location when the narration names a place the viewer should see (a region, city, river, landscape) even if it is not the main subject.`,
  `era is the period the shot SHOWS: a shot about a modern drought is modern even if the beat also mentions 1932. ${carry}`,
  "mustAvoid lists concrete visual traps that would mislead the viewer for this shot (e.g. 'office workers' when the narration means dam construction crews; 'modern machinery' for a 1930s scene; 'a different dam').",
  "queries are short search phrases (2-6 words, no years in literal/location/action/generic; put the period only in era): literal = the specific subject; location = an establishing view of the place (e.g. 'Black Canyon aerial'); action = the activity shown; era = archival phrasing for the period (e.g. 'Hoover Dam construction 1933'); generic = a stock-footage phrase that would still fit if nothing specific exists (e.g. 'concrete pouring construction'). Use null when a kind does not apply.",
  "Never invent facts beyond the narration and claims. Numbers in narration are written as words.",
].join("\n");
const LEGACY_SYSTEM_TEXT = legacySystemText("Carry subject, place and era forward from previousState and earlier shots unless the narration changes them.");

// W512: used only for shots whose chapter fell below the coverage threshold (CoverageFeedbackV1). Beats without weak shots keep
// the base prompt byte-for-byte, so their cached plans stay valid.
const replanSystemText = base => [
  base,
  "RE-PLAN MODE. Searches for some shots found no usable footage. The payload lists them under replan: each has the plan that failed (tried) and the material that WAS found for neighbouring shots (availableMaterial, with the treatments it supports).",
  "When sourceCoverage is supplied, it reports whether each ranked source option was found, searched empty, deferred, or not routed. Keep the original factual intent, but rank an option with genuinely found reviewed-source potential ahead of one that the search proved empty.",
  "Return strict JSON {\"shots\":[...]} with exactly one row per replan shotId and NO other rows. The narration, subject and every fact stay exactly as they are; change only what the viewer sees.",
  "Broaden the visual storytelling, not the facts: prefer a related visual that available material can support (an establishing view of the place, the era's archival texture, the setting or process in general stock terms, a map or data treatment) and write queries that differ from the failed ones. Never imply anything the narration does not say.",
].join("\n");
const legacyReplanSystemText = base => [
  base,
  "RE-PLAN MODE. Searches for some shots found no usable footage. The payload lists them under replan: each has the plan that failed (tried) and the material that WAS found for neighbouring shots (availableMaterial, with the treatments it supports).",
  "Return strict JSON {\"shots\":[...]} with exactly one row per replan shotId and NO other rows. The narration, subject and every fact stay exactly as they are; change only what the viewer sees.",
  "Broaden the visual storytelling, not the facts: prefer a related visual that available material can support (an establishing view of the place, the era's archival texture, the setting or process in general stock terms, a map or data treatment) and write queries that differ from the failed ones. Never imply anything the narration does not say.",
].join("\n");
const REPLAN_SYSTEM_TEXT = replanSystemText(SYSTEM_TEXT), LEGACY_REPLAN_SYSTEM_TEXT = legacyReplanSystemText(LEGACY_SYSTEM_TEXT);
const briefPlan = plan => plan ? {schemaVersion: plan.schemaVersion, visualRole: plan.visualRole, idealShot: plan.idealShot, subject: plan.subject, place: plan.place, era: plan.era?.label || null, queries: plan.queries, ...(plan.intent ? {intent: plan.intent, options: plan.options} : {})} : null;
const legacyBriefPlan = plan => plan ? {visualRole: plan.visualRole, idealShot: plan.idealShot, subject: plan.subject, place: plan.place, era: plan.era?.label || null, queries: plan.queries} : null;
const availableMaterial = request => {
  const seen = new Set();
  return (request.foundInstead || []).flatMap(row => {
    const entry = {idealShot: row.idealShot, visualRole: row.visualRole, subject: row.subject, place: row.place, treatmentOptions: row.treatmentOptions};
    const key = JSON.stringify(entry);
    return seen.has(key) ? [] : (seen.add(key), [entry]);
  });
};

const shotWords = (requirement, words) => (requirement.sourceSpan?.wordIds || []).map(id => words.get(id)?.text ?? words.get(id)?.word ?? "").join(" ").replace(/\s+/g, " ").trim();
const sourceRows = context => [...(context?.sourceRefs || []), ...(context?.sources || [])];
const claimRows = context => (context?.claims || []).filter(row => row && typeof row === "object");
export function hasSourcedDocumentEvidence(requirement) {
  const context = requirement?.context || {}, sources = sourceRows(context), claims = claimRows(context);
  const documentSources = sources.filter(source => /document|newspaper|article|letter|report|record|archive|book|paper/i.test([source.type, source.kind, source.medium, source.title, source.label, source.sourceType].filter(Boolean).join(" ")));
  if (!documentSources.length) return false;
  const documentIds = new Set(documentSources.map(source => source.sourceRefId || source.sourceId || source.id).filter(Boolean));
  return claims.some(claim => (claim.sourceRefIds || claim.sourceIds || []).some(id => documentIds.has(id)));
}
const quotedClaimText = requirement => {
  const claims = claimRows(requirement?.context).map(row => String(row.text || ""));
  const quoted = claims.map(value => value.match(/[“"]([^”"]{3,120})[”"]/u)?.[1]).find(Boolean);
  return quoted || null;
};
export function enforceSourcedQuoteOption(plan, requirement) {
  if (plan?.schemaVersion !== "VisualPlanV2" || !hasSourcedDocumentEvidence(requirement) || plan.intent !== "quote") return plan;
  const existing = plan.options.find(option => ["document-highlight", "quote-text-match"].includes(option.treatmentIntent) && option.sourceNeed.role === "document");
  if (existing?.rank === 1) return plan;
  const sourceNeed = {role: "document", subject: plan.subject || requirement.context?.entities?.[0]?.name || "sourced document", era: plan.era, searchSet: {
    literal: quotedClaimText(requirement) || plan.queries.literal || plan.queries.generic,
    location: plan.queries.location, action: null, era: plan.queries.era, generic: null,
  }};
  const best = existing ? {...existing, rank: 1} : {rank: 1, sourceNeed, treatmentIntent: "document-highlight", whyBest: "Shows the exact sourced words as evidence while the narration quotes them."};
  const options = [best, ...plan.options.filter(option => option !== existing).map((option, index) => ({...option, rank: index + 2}))].slice(0, 3);
  const {planHash: _planHash, ...body} = plan;
  const next = {...body, options};
  return {...next, planHash: `sha256:${sha(next)}`};
}
const contextSummary = context => ({
  entities: (context?.entities || []).map(row => row.name), places: (context?.places || []).map(row => row.label),
  eras: (context?.eras || []).map(row => row.label), actions: (context?.actions || []).map(row => row.label),
  claims: (context?.claims || []).map(row => typeof row === "string" ? row.slice(0, 300) : ({text: String(row?.text || "").slice(0, 300), sourceRefIds: [...(row?.sourceRefIds || row?.sourceIds || [])]})),
  sourceRefs: sourceRows(context).map(row => ({sourceRefId: row.sourceRefId || row.sourceId || row.id || null, type: row.type || row.kind || row.sourceType || null, title: String(row.title || row.label || "").slice(0, 160)})),
});

/** v1 cache identity of a base plan (payload {purpose, beatContext, previousState, shots}); used only for the one-time v1 adoption. */
export function legacyVisualPlanIdentity(payload, {model = null, provider = null} = {}) {
  return sha({version: LEGACY_VISUAL_PLAN_VERSION, system: LEGACY_SYSTEM_TEXT, payload, model, provider});
}

/** Cache identity and file name of one beat's base plan or re-plan (the single definition; offline tools answering a request use it too). */
export function visualPlanCacheEntry({replan, payload, route = {model: null, provider: null}}) {
  const identity = sha({version: replan ? VISUAL_REPLAN_VERSION : VISUAL_PLAN_VERSION, system: replan ? REPLAN_SYSTEM_TEXT : SYSTEM_TEXT, payload, model: route.model ?? null, provider: route.provider ?? null});
  return {identity, name: `${replan ? "replan-" : ""}${identity}.json`, schemaVersion: replan ? "VisualReplanBeatCacheV1" : "VisualPlanBeatCacheV1"};
}
/** Which request a system text belongs to (null = not a visual-plan request). */
export const visualPlanRequestKind = systemText => systemText === SYSTEM_TEXT ? "base" : systemText === REPLAN_SYSTEM_TEXT ? "replan" : null;

/** Attach visualPlan to every requirement; one cached editorial call per beat, all beats in parallel (bounded). */
// Beats plan independently and the Opus route files bridge requests that are answered in batches, so every beat is filed
// at once: EP001 2026-10-22 at 16-wide took five answer waves (~25 min) for 67 beats; one wave takes ~2 min.
export async function attachVisualPlans({context, requirements, alignment, client, concurrency = 128, cacheDir = null}) {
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
  // W512: re-plan only the shots a prior run reported as weak (same narration identity), toward available material.
  const feedback = loadCoverageFeedback({root: context.root, episodeId: context.episode, sourceSpansHash: sourceSpansHash(requirements)});
  const optionFeedback = loadOptionCoverageFeedback({root: context.root, episodeId: context.episode, sourceSpansHash: sourceSpansHash(requirements)});
  const requests = new Map((feedback?.replanRequests || []).map(row => [row.opportunityId, row]));
  const optionCoverageByOpportunity = new Map();
  for (const row of optionFeedback?.rows || []) { if (!optionCoverageByOpportunity.has(row.requirementId)) optionCoverageByOpportunity.set(row.requirementId, []); optionCoverageByOpportunity.get(row.requirementId).push(row); }
  const requestBySpan = new Map();
  if (requests.size) for (const row of requirements) {
    const request = requests.get(row.opportunityId);
    if (request) requestBySpan.set(`${row.beatId}\0${(row.sourceSpan?.wordIds || []).join(",")}`, request);
  }
  let replanned = 0, cached = 0, adoptedLegacy = 0, modelCalls = 0;
  const route = {model: spec?.model || null, provider: spec?.provider || null};
  const readRows = file => { try { const rows = JSON.parse(fs.readFileSync(file, "utf8")).shots; return Array.isArray(rows) ? rows : null; } catch { return null; } };
  const writeRows = (file, body) => { const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(temp, JSON.stringify(body)); fs.renameSync(temp, file); };
  const rowsOf = result => { const parsed = parsePModelJson(result, {root: context.root, taskName: VISUAL_PLAN_TASK}); return Array.isArray(parsed?.value?.shots) ? parsed.value.shots : Array.isArray(parsed?.shots) ? parsed.shots : null; };
  const baseShots = beat => beat.spans.map((span, index) => ({shotId: `s${index + 1}`, narration: span.narration}));
  const beatFrame = beat => ({purpose: beat.spans[0].first.purpose, beatContext: contextSummary(beat.spans[0].first.context)});
  const legacyContextSummary = context => ({entities:(context?.entities||[]).map(row=>row.name),places:(context?.places||[]).map(row=>row.label),eras:(context?.eras||[]).map(row=>row.label),actions:(context?.actions||[]).map(row=>row.label),claims:(context?.claims||[]).map(row=>String(row?.text||"").slice(0,300))});
  const legacyBeatFrame = beat => ({purpose:beat.spans[0].first.purpose,beatContext:legacyContextSummary(beat.spans[0].first.context)});
  const replanBody = (beat, finalPlans, weak) => ({
    shots: beat.spans.map((span, index) => ({shotId: `s${index + 1}`, narration: span.narration, currentPlan: briefPlan(finalPlans[index])})),
    replan: weak.map(({index, request}) => ({shotId: `s${index + 1}`, tried: briefPlan(finalPlans[index]), availableMaterial: availableMaterial(request), sourceCoverage: beat.spans[index].first.opportunityId ? optionCoverageByOpportunity.get(beat.spans[index].first.opportunityId) || [] : []})),
  });
  const legacyReplanBody = (beat, finalPlans, weak) => ({shots:beat.spans.map((span,index)=>({shotId:`s${index+1}`,narration:span.narration,currentPlan:legacyBriefPlan(finalPlans[index])})),replan:weak.map(({index,request})=>({shotId:`s${index+1}`,tried:legacyBriefPlan(finalPlans[index]),availableMaterial:availableMaterial(request)}))});
  const weakOf = beat => beat.spans.map((span, index) => ({index, request: requestBySpan.get(span.spanKey)})).filter(item => item.request);
  const finalize = (beat, rows) => beat.spans.map((span, index) => {
    const plan = finalizeVisualPlan((rows || []).find(row => row?.shotId === `s${index + 1}`));
    return enforceSourcedQuoteOption(plan, span.first);
  });
  const applyReplan = (beat, finalPlans, weak, replanRows, record) => {
    for (const {index} of weak) {
      const plan = finalizeVisualPlan((replanRows || []).find(row => row?.shotId === `s${index + 1}`));
      if (plan) { if (record && (!finalPlans[index] || plan.planHash !== finalPlans[index].planHash)) replanned++; finalPlans[index] = plan; }
      else if (record) failedBeats.push({beatId: beat.beatId, reason: `re-plan of shot s${index + 1} returned no valid plan; the original plan is kept`});
    }
  };
  // previousBeat: the beat narrated just before this one, from deterministic inputs only (its purpose, last shot's narration and
  // sourced context), so a beat's identity never depends on another beat's model answer and every beat can be planned at once.
  const ordered = [...beats.values()];
  const previousBeatOf = new Map(ordered.map((beat, index) => {
    const prev = ordered[index - 1];
    if (!prev) return [beat.beatId, null];
    const {places, eras, entities} = contextSummary(prev.spans[0].first.context);
    return [beat.beatId, {purpose: prev.spans[0].first.purpose ?? null, narration: prev.spans.at(-1).narration.slice(-400), places, eras, entities}];
  }));
  // One-time v1 -> v2 adoption (declared, counted, cache reads only - never a model call): v1 identities are recomputed by
  // walking each chapter's v1 chain exactly as v1 did; every beat whose v1 plan is cached keeps that plan under its v2
  // identity, so shipping v2 does not re-ask beats an earlier run already planned. The walk stops at the first v1 miss.
  const legacy = new Map();
  for (const chapter of chapters.values()) {
    let state = null;
    for (const beat of chapter) {
      const payload = {...legacyBeatFrame(beat), previousState: state, shots: baseShots(beat)};
      const base = readRows(path.join(dir, `${legacyVisualPlanIdentity(payload, route)}.json`));
      if (!base) break;
      const finalPlans = finalize(beat, base), weak = weakOf(beat);
      let replan = null;
      if (weak.length) {
        const replanPayload = {...legacyBeatFrame(beat), previousState: state, ...legacyReplanBody(beat, finalPlans, weak)};
        replan = readRows(path.join(dir, `replan-${sha({version: LEGACY_VISUAL_REPLAN_VERSION, system: LEGACY_REPLAN_SYSTEM_TEXT, payload: replanPayload, ...route})}.json`));
        legacy.set(beat.beatId, {base, replan});
        if (!replan) break;
        applyReplan(beat, finalPlans, weak, replan, false);
      } else legacy.set(beat.beatId, {base, replan});
      finalPlans.forEach(plan => { if (plan) state = {subject: plan.subject, place: plan.place, era: plan.era?.label || null}; });
    }
  }
  const replanBeat = async (beat, finalPlans, weak, legacyRows) => {
    const payload = {...beatFrame(beat), previousBeat: previousBeatOf.get(beat.beatId), ...replanBody(beat, finalPlans, weak)};
    const {identity, name} = visualPlanCacheEntry({replan: true, payload, route});
    const file = path.join(dir, name);
    const hit = readRows(file);
    if (hit) return hit;
    if (legacyRows) { writeRows(file, {schemaVersion: "VisualReplanBeatCacheV1", identity, shots: legacyRows, adoptedFrom: LEGACY_VISUAL_REPLAN_VERSION}); return legacyRows; }
    modelCalls++;
    const rows = rowsOf(await client.call(VISUAL_PLAN_TASK, {systemText: REPLAN_SYSTEM_TEXT, userText: JSON.stringify(payload), jsonMode: true, requestedOutputTokens: 4000}));
    if (rows) writeRows(file, {schemaVersion: "VisualReplanBeatCacheV1", identity, shots: rows});
    return rows;
  };
  const planBeat = async beat => {
    const payload = {...beatFrame(beat), previousBeat: previousBeatOf.get(beat.beatId), shots: baseShots(beat)};
    const {identity, name} = visualPlanCacheEntry({replan: false, payload, route});
    const file = path.join(dir, name);
    let rows = readRows(file), adopted = false;
    if (rows) cached++;
    else if (legacy.get(beat.beatId)?.base?.every(row => row?.schemaVersion === "VisualPlanV2" && row.intent && Array.isArray(row.options))) {
      rows = legacy.get(beat.beatId).base; adopted = true; adoptedLegacy++;
      writeRows(file, {schemaVersion: "VisualPlanBeatCacheV1", identity, shots: rows, adoptedFrom: LEGACY_VISUAL_PLAN_VERSION});
    } else {
      try {
        modelCalls++;
        rows = rowsOf(await client.call(VISUAL_PLAN_TASK, {systemText: SYSTEM_TEXT, userText: JSON.stringify(payload), jsonMode: true, requestedOutputTokens: 6000}));
        if (rows) writeRows(file, {schemaVersion: "VisualPlanBeatCacheV1", identity, shots: rows});
      } catch (error) { failedBeats.push({beatId: beat.beatId, reason: String(error?.message || error).slice(0, 200), code: error?.code || null, nextEligibleAt: error?.nextEligibleAt || null}); return; }
    }
    const finalPlans = finalize(beat, rows), weak = weakOf(beat);
    if (weak.length) {
      // A v1 re-plan answered the same tried plans only when the base plans are the adopted v1 ones.
      try { applyReplan(beat, finalPlans, weak, await replanBeat(beat, finalPlans, weak, adopted ? legacy.get(beat.beatId).replan : null), true); }
      catch (error) { failedBeats.push({beatId: beat.beatId, reason: `re-plan failed, original plans kept: ${String(error?.message || error).slice(0, 160)}`}); }
    }
    beat.spans.forEach((span, index) => { if (finalPlans[index]) plans.set(span.spanKey, finalPlans[index]); });
    if (!beat.spans.every(span => plans.has(span.spanKey))) failedBeats.push({beatId: beat.beatId, reason: "one or more shots returned no valid plan"});
  };
  const queue = [...ordered];
  const worker = async () => { for (let beat = queue.shift(); beat; beat = queue.shift()) await planBeat(beat); };
  await Promise.all(Array.from({length: Math.max(1, Math.min(concurrency, queue.length))}, worker));
  console.error(`P03_VISUAL_PLAN beats=${ordered.length} cached=${cached} adoptedLegacy=${adoptedLegacy} modelCalls=${modelCalls} failedBeats=${failedBeats.length}`);
  const planned = requirements.map(row => {
    const plan = plans.get(`${row.beatId}\0${(row.sourceSpan?.wordIds || []).join(",")}`);
    return plan ? {...row, visualPlan: plan} : row;
  });
  return {requirements: planned, planned: planned.filter(row => row.visualPlan).length, failedBeats, replanned, cached, adoptedLegacy, modelCalls};
}

// A beat that failed only because every editorial option is out of capacity (or unauthenticated) is not a planning failure:
// completing P03 without its plans would silently lower quality for the rest of the episode (EP001 2026-10-12: 9 of 50 beats
// lost their plans when the shared Opus quota ran out). Such a run pauses until capacity returns; the per-beat cache keeps every
// finished plan, so the resumed run calls the model only for the missing beats.
export const VISUAL_PLAN_CAPACITY_CODES = Object.freeze(["QUOTA_EXHAUSTED", "AUTH_UNAVAILABLE"]);
export function assertVisualPlanCapacity(failedBeats = []) {
  const blocked = failedBeats.filter(row => VISUAL_PLAN_CAPACITY_CODES.includes(row?.code));
  if (!blocked.length) return;
  const nextEligibleAt = blocked.map(row => row.nextEligibleAt).filter(value => Number.isFinite(Date.parse(value))).sort()[0] || null;
  throw Object.assign(new Error(`P03 visual plan paused: ${blocked.length} beat(s) have no editorial capacity (${[...new Set(blocked.map(row => row.code))].join(", ")}: ${[...new Set(blocked.map(row => row.reason))].slice(0, 2).join(" | ")}); finished plans are cached`),
    {code: blocked[0].code, errorClass: blocked[0].code, action: "PAUSE_CHECKPOINT", nextEligibleAt, beatIds: blocked.map(row => row.beatId)});
}
