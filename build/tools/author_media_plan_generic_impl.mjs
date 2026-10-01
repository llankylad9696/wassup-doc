#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {readJson as readSharedJson, writeJson} from "./lib/files.mjs";
import { loadWords } from "./lib/transcript_cue.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { applicableTiersFor, shortQuery, sourcingTierOrder } from "./lib/sourcing_policy.mjs";
import { evidenceCardEligibility, EVIDENCE_CARD_TIER } from "./lib/evidence_card.mjs";
import { loadEntities } from "./lib/entity_manifest.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
import { actionRequirementFor } from "./lib/action_intent.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { loadCreativeContract, resolveCurrentAdaptiveContract } from "./lib/creative_director.mjs";
import { buildSectionBoundaries, sectionAtTime } from "./lib/section_boundaries.mjs";
import {evidenceSourcesForBeat, loadEpisodeResearchLedger} from "./lib/media_plan_evidence.mjs";
import {buildProviderSpecificQueryJobs} from "./lib/sourcing_query_planner.mjs";
import {withWatermarkMustAvoid} from "./lib/media_enhance.mjs";
import {beatVisualRole} from "./lib/review.mjs";
import {evidenceMediaType} from "./lib/media_role_policy.mjs";

const ROOT = process.cwd();
const OUT = path.join(ROOT, "build", "media_plan.json");
const EPISODE = episodeFrom(ROOT, process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.EPISODE_ID || "");
if (!EPISODE) throw new Error("author_media_plan_generic: could not resolve active episode id");
const strategy = resolveDomainStrategy(ROOT);
if (strategy.mediaPlanMode !== "generic-v1") throw new Error(`author_media_plan_generic received non-generic strategy ${strategy.id}`);
const creativeContract = loadCreativeContract(ROOT);
const adaptiveContract = resolveCurrentAdaptiveContract(ROOT);
if (!adaptiveContract?.values?.sections) throw new Error("author_media_plan_generic: current adaptive creative contract is required");

const registry = readSharedJson(path.join(ROOT, "build", "config", "provider_registry.json"));
const registryOrder = sourcingTierOrder(registry);
const transcript = resolveTranscript(ROOT, EPISODE).path;
const { words, durationSec } = loadWords(transcript);
if (!(durationSec > 0)) throw new Error(`${EPISODE} transcript is incomplete`);
const topics = loadEntities({root:ROOT, episode:EPISODE, transcript});
if (!topics.length) throw new Error(`${EPISODE} has no canonical beat/entity projection`);
const styleProfile = creativeContract.profiles.dominant;
const planProfile = `domain:${strategy.id};style:${styleProfile}`;
const scriptBeats = (() => {
  const file = path.join(ROOT, "scripts", EPISODE, "beats.json");
  const doc = readSharedJson(file);
  return new Map((Array.isArray(doc) ? doc : doc.beats || []).map((beat) => [beat.id, beat]));
})();
const creativeIntents = (() => {
  const file = path.join(ROOT, "build", "media_plan_creative_intent.json");
  if (!fs.existsSync(file)) return new Map();
  const doc = readSharedJson(file);
  return new Map((doc.beats || []).map(row => [row.scriptBeatId, row]));
})();
const sourceRecords = (() => {
  const file = path.join(ROOT, "scripts", EPISODE, "sources.json");
  if (!fs.existsSync(file)) return new Map();
  const doc = readSharedJson(file);
  return new Map((doc.sources || []).map((source) => [source.id, source]));
})();
const researchLedger = loadEpisodeResearchLedger({root: ROOT, episode: EPISODE});
function evidenceSourcesFor(topic) {
  const beat = scriptBeats.get(topic.section) || {};
  return evidenceSourcesForBeat(beat, {ledger: researchLedger, scriptSources: sourceRecords});
}
function treatmentPlannerHints(beat = {}, intent = {}) {
  const configured = strategy.sourcing?.premiumEvidenceTreatments;
  const authored = intent.treatmentPlanner || beat.treatmentPlanner || {};
  const authoredAnchor = intent.anchorSchematic || beat.anchorSchematic || authored.anchorSchematic || {};
  if (!configured && !Object.keys(authored).length && !Object.keys(authoredAnchor).length) return null;
  const anchorTemplate = configured?.recurringDamAnchor?.anchorIdTemplate;
  const anchorId = anchorTemplate ? String(anchorTemplate).replaceAll("{episode}", EPISODE) : authoredAnchor.anchorId;
  const hints = {
    ...(configured || {}),
    ...(authored || {}),
    ...(configured?.recurringDamAnchor || Object.keys(authoredAnchor).length ? {
      anchorSchematic: {
        ...(configured?.recurringDamAnchor ? {variant:configured.recurringDamAnchor.variant} : {}),
        ...(authoredAnchor || {}),
        ...(anchorId ? {anchorId} : {}),
      },
    } : {}),
  };
  for (const key of ["dataSeries", "series", "numericSeries", "comparisonItems", "comparisonVariant", "anchorSchematic", "reviewGrounding", "grounding", "targetBox", "documentHighlightLabel"]) {
    const value = intent[key] ?? beat[key];
    if (value !== undefined && hints[key] === undefined) hints[key] = structuredClone(value);
  }
  return hints;
}

const round = value => Number(Number(value).toFixed(3));
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const midpoint = range => Array.isArray(range) && range.length >= 2 && range.every(Number.isFinite)
  ? (Number(range[0]) + Number(range[1])) / 2
  : null;
const wordsFor = (start, end) => words
  .filter(word => Number(word.end) > start && Number(word.start) < end)
  .map(word => word.text)
  .join(" ")
  .replace(/\s+([,.;:!?])/g, "$1")
  .trim();
const compact = value => String(value || "").trim().replace(/\s+/g, " ");
const safeId = value => compact(value).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "beat";
const unique = values => [...new Set(values.map(compact).filter(Boolean))];
const cueTerms = (cue, max = 5) => unique(String(cue || "").split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 4)).slice(0, max);

const sectionBoundaries = buildSectionBoundaries({ durationSec, sections: [...scriptBeats.values()] });
const cadence = Object.fromEntries(Object.entries(adaptiveContract.values.sections).map(([name, value]) => [name, {
  cutsPerMinute: value.visual.cutsPerMinute,
  minShotSec: value.visual.minShotSec,
  maxShotSec: value.visual.maxShotSec,
  patternInterruptIntervalSec: value.visual.patternInterruptIntervalSec,
}]));
for (const [name, row] of Object.entries(cadence)) {
  if (!Array.isArray(row.cutsPerMinute) || !(row.cutsPerMinute[0] > 0 && row.cutsPerMinute[1] >= row.cutsPerMinute[0]) || !(row.minShotSec > 0 && row.maxShotSec >= row.minShotSec)) throw new Error(`adaptive media-plan cadence is invalid for section ${name}`);
}

const starts = topics.map((topic, index) => index === 0 ? 0 : Number(topic.startSec));
if (starts.some(value => !Number.isFinite(value) || value < 0)) throw new Error("generic media planner requires finite transcript-aligned beat starts");
const ends = starts.map((start, index) => index + 1 < starts.length ? starts[index + 1] : durationSec);
for (let index = 0; index < starts.length; index += 1) if (!(ends[index] > starts[index])) throw new Error(`beat ${topics[index].section}: invalid transcript-aligned interval`);

function splitInterval(start, end) {
  const rows = [];
  let cursor = start;
  while (cursor < end - 0.05) {
    const sectionName = sectionAtTime(cursor, sectionBoundaries) || "body";
    const resolved = cadence[sectionName] || cadence.body;
    const measuredWindow = cursor < 30
      ? Math.min(30, durationSec)
      : cursor < 120
        ? Math.min(120, durationSec) - 30
        : cursor >= durationSec - 60
          ? Math.min(60, durationSec)
          : Math.max(120, durationSec - 60) - 120;
    const target = 60 / (midpoint(resolved.cutsPerMinute) + 60 / Math.max(1, measuredWindow));
    const remaining = end - cursor;
    let span = clamp(Math.min(target, remaining), Math.min(resolved.minShotSec, remaining), resolved.maxShotSec);
    if (remaining > span && remaining - span < resolved.minShotSec) span = remaining / 2;
    rows.push({start:round(cursor), end:round(Math.min(end, cursor + span)), sectionName});
    cursor += span;
  }
  if (!rows.length) rows.push({start:round(start), end:round(end)});
  rows.at(-1).end = round(end);
  return rows;
}

const shots = [];
for (let sectionIndex = 0; sectionIndex < topics.length; sectionIndex += 1) {
  const topic = topics[sectionIndex];
  for (const [localIndex, timing] of splitInterval(starts[sectionIndex], ends[sectionIndex]).entries()) {
    shots.push({...timing, sectionName:timing.sectionName || sectionAtTime(timing.start, sectionBoundaries) || "body", sectionIndex, localIndex, topic});
  }
}

function firstApplicableTier(mediaType, preferred) {
  const applicable = applicableTiersFor(mediaType, registry);
  for (const tier of preferred) if (applicable.includes(tier) || registryOrder.includes(tier)) return tier;
  return applicable.find(tier => tier !== "owned-library" && tier !== "generated-last") || preferred[0];
}

function classify(shot, cue) {
  const subject = compact(shot.topic.subject);
  const beat = scriptBeats.get(shot.topic.section) || {};
  const intent = creativeIntents.get(shot.topic.scriptBeatId || shot.topic.section) || {};
  const authoredRole = beatVisualRole({...beat, ...intent, narration: beat.narration, visualIntent: intent.visualIntent || beat.visualIntent, storyboardIntent: beat.visualIntent});
  if (authoredRole === "designed") return {
    mediaType:"image",
    productionClass:"designed-takeover",
    tier:"designed-scene",
    actionRequirement:actionRequirementFor("image", cue, subject),
  };
  const action = actionRequirementFor("video", cue, subject);
  if (authoredRole === "evidence") {
    const mediaType = evidenceMediaType({...beat, ...intent, storyboardIntent: beat.visualIntent});
    return {
      mediaType,
      productionClass:mediaType === "document" ? "source-document" : "source-visual-evidence",
      tier:firstApplicableTier(mediaType, ["historical-api", "open-media-api", "stock-api"]),
      actionRequirement:actionRequirementFor(mediaType, cue, subject),
    };
  }
  if (action.mode === "required") {
    return {
      mediaType:"video",
      productionClass:"context-action",
      tier:firstApplicableTier("video", ["stock-api", "open-media-api"]),
      actionRequirement:action,
    };
  }
  // Do not manufacture a video quota by rotating media types on shot index. A contextual beat with
  // no typed temporal action is safest as a sourced still; S21 may give that still a profile-approved
  // motion treatment. Richer video intent belongs in authored beat/media intent, not a modulo rule.
  return {
    mediaType:"image",
    productionClass:"contextual-media",
    tier:firstApplicableTier("image", ["open-media-api", "stock-api", "historical-api"]),
    actionRequirement:actionRequirementFor("image", cue, subject),
  };
}

function querySeed(topic, cue) {
  const subjectText = shortQuery(topic.subject);
  const genericSubject = /^(?:illustrate|show|animate|lock|hold|pull out|return to|split screen|overlay|use|explanatory|waterline falls|reduction bars remain separate|before|these|those|this|that)\b/i.test(String(topic.subject || "")) || /spoken explanation|source[ -]identified/i.test(String(topic.exact || ""));
  const beat = scriptBeats.get(topic.section) || {};
  const intent = creativeIntents.get(topic.scriptBeatId || topic.section) || {};
  const sourceTitle = (beat.sourceIds || []).map(id => sourceRecords.get(id)?.title || sourceRecords.get(id)?.name).find(Boolean);
  const namedText = String(cue || "") + " " + String(beat.visualIntent || "");
  const spokenNames = [...namedText.matchAll(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g)]
    .map(match => match[0].split(/\s+/).filter((word, index) => !(index === 0 && /^(?:a|an|in|at|the|but|and|this|that|so|how|what|when|as|today|now|show|use|hold|frame|cut)$/i.test(word))).join(" "))
    .filter(value => value.length >= 5);
  const subjectTerms = value => String(value || "").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= 4 && !["before", "famous", "answer", "illustrate", "spoken", "explanation", "visual", "source", "identified", "image", "editorial", "these", "those", "this", "that", "with", "from", "show", "animate", "lock", "hold", "pull", "return", "split", "screen", "overlay", "waterline", "falls", "beneath"].includes(term));
  const needsConcreteSubject = genericSubject || subjectTerms(subjectText).length < 2;
  const spokenSubject = spokenNames.slice(0, 2).join(" ");
  const contextTerm = String(cue || "").match(/\b(river|dam|canyon|reservoir|turbine|lake|bridge|tunnel|canal)\b/i)?.[0];
  const subjectWithContext = spokenSubject && subjectTerms(spokenSubject).length >= 2
    ? spokenSubject
    : spokenSubject && contextTerm
      ? spokenSubject + " " + contextTerm
      : "";
  const subject = needsConcreteSubject
    ? subjectWithContext || (subjectTerms(sourceTitle).length >= 2 ? shortQuery(sourceTitle) : "") || cueTerms(cue, 4).join(" ") || "documentary subject"
    : subjectText || shortQuery(topic.exact) || cueTerms(cue, 3).join(" ") || "documentary subject";
  const context = shortQuery(topic.context) || cueTerms(cue, 4).join(" ") || subject;
  const moment = cueTerms(cue, 4).join(" ");
  const intentTerms = shortQuery([...(intent.mustShow || []), intent.visualIntent].filter(Boolean).join(" "), 5);
  const literalSubject = shortQuery(String(subject) + " " + String(intentTerms), 9);
  return {subject:compact(subject), context:compact(context), moment:compact(moment), literalSubject:compact(literalSubject)};
}

function standardPasses(topic, cue, mediaType, q = querySeed(topic, cue)) {
  const suffix = mediaType === "video" ? "video footage" : "editorial image";
  return [
    {pass:1, role:"literal-subject", rationale:"Search the exact named or thematic subject first so the candidate is visibly tied to the current beat.", queries:unique([`${q.literalSubject || q.subject} ${suffix}`, `${q.literalSubject || q.subject} ${q.moment || q.context} ${suffix}`])},
    {pass:2, role:"visible-action", rationale:"Search the concrete action or inspectable moment expressed by this beat before broadening to generic context.", queries:unique([`${q.subject} ${q.moment || "action"} close up`, `${q.context} ${q.moment || "activity"} ${suffix}`])},
    {pass:3, role:"contextual-substitute", rationale:"Only after literal/action searches, allow truthful contextual media that communicates the same mechanism without impersonating the named subject.", queries:unique([`${q.context} documentary b roll`, `${q.subject} ${q.context} context`])},
  ].map(pass => ({...pass, queries: pass.queries.length >= 2 ? pass.queries.slice(0, 4) : [...pass.queries, `${q.subject} ${pass.role.replaceAll("-", " ")}`]}));
}

function documentaryPasses(topic, cue, q = querySeed(topic, cue), mediaType = "document") {
  const region = compact(strategy.profile.audience?.region || "relevant jurisdiction");
  const artifact = mediaType === "video" ? "archival public-domain footage" : mediaType === "image" ? "archival public-domain photograph" : "primary source document";
  return [
    {pass:1, role:"literal-subject", rationale:"Search the exact evidence subject before using any substitute.", queries:[`${q.literalSubject || q.subject} ${artifact}`, `${q.literalSubject || q.subject} official source`]},
    {pass:2, role:"named-entity", rationale:"Search the named entity or institution for attributable records.", queries:[`${q.subject} official`, `${q.subject} filing record`]},
    {pass:3, role:"date-era", rationale:"Prefer evidence whose date/era matches the narration rather than silently presenting stale material as current.", queries:[`${q.subject} dated ${artifact}`, `${q.subject} historical record ${q.moment}`]},
    {pass:4, role:"location", rationale:"Constrain evidence to the geography or jurisdiction relevant to the channel and beat when possible.", queries:[`${q.subject} ${region}`, `${q.context} ${region} archival source`]},
    {pass:5, role:"primary-source-artifact", rationale:"Prefer a legible primary artifact directly supporting the narrated statement.", queries:[`${q.subject} primary source`, `${q.subject} official ${artifact}`]},
    {pass:6, role:"archival-audiovisual", rationale:"Check attributable archival audiovisual/photographic records before generic context.", queries:[`${q.subject} archival photograph`, `${q.subject} archival footage`]},
    {pass:7, role:"contextual-substitute", rationale:"Only after evidence-first passes are exhausted, use a truthful artifact explaining the same mechanism without claiming it is the named event/entity.", queries:[`${q.context} explanatory source`, `${q.context} archival diagram`]},
  ];
}

function ladderFor(tier, mediaType) {
  const ladder = ["owned-library", tier];
  if (mediaType === "video" && registryOrder.includes("youtube-transformative") && !ladder.includes("youtube-transformative")) ladder.push("youtube-transformative");
  return unique(ladder);
}

const items = [];
for (const shot of shots) {
  if (!shot.topic.scriptBeatId) throw new Error(`generic media-plan lineage missing for ${shot.topic.section}`);
  const cue = wordsFor(shot.start, shot.end);
  const beat = scriptBeats.get(shot.topic.section) || {};
  const intent = creativeIntents.get(shot.topic.scriptBeatId || shot.topic.section) || {};
  const cls = classify(shot, cue);
  const firstSection = shot.sectionIndex === 0;
  const sectionStemRaw = safeId(shot.topic.section);
  const sectionStem = firstSection && !/^hook(?:_|$)/.test(sectionStemRaw) ? `hook_${sectionStemRaw}` : sectionStemRaw;
  const beatId = `${sectionStem}_shot${String(shot.localIndex + 1).padStart(3, "0")}`;
  const allocationId = `${beatId}-primary`;
  const query = querySeed(shot.topic, cue);
  const visualRole = beatVisualRole({...beat, ...intent, narration: beat.narration, visualIntent: intent.visualIntent || beat.visualIntent, storyboardIntent: beat.visualIntent}) || "narrative-broll";
  const searchPasses = cls.productionClass === "designed-takeover" ? [] : visualRole === "evidence" ? documentaryPasses(shot.topic, cue, query, cls.mediaType) : standardPasses(shot.topic, cue, cls.mediaType, query);
  const evidenceSources = evidenceSourcesFor(shot.topic);
  const treatmentHints = treatmentPlannerHints(beat, intent);
  const actionIsEvidence = scriptBeats.get(shot.topic.section)?.actionIsEvidence === true || shot.topic.actionIsEvidence === true;
  const evidenceCard = cls.productionClass === "designed-takeover" ? {eligible:false,reason:"designed-registry-role"} : evidenceCardEligibility({
    root: ROOT,
    evidenceClassVocabulary: strategy.evidenceClassVocabulary,
    mediaType: cls.mediaType,
    productionClass: cls.productionClass,
    evidenceBearing: visualRole === "evidence",
    actionRequirement: cls.actionRequirement,
    ...(treatmentHints ? {treatmentPlanner:treatmentHints} : {}),
    actionIsEvidence,
    evidenceSources,
  });
  const fallbackLadder = cls.productionClass === "designed-takeover" ? ["designed-scene"] : ladderFor(cls.tier, cls.mediaType);
  if (evidenceCard.eligible && !fallbackLadder.includes(EVIDENCE_CARD_TIER)) fallbackLadder.push(EVIDENCE_CARD_TIER);
  const alsoSearched = applicableTiersFor(cls.mediaType, registry);
  const excludedTierRationales = {};
  for (const tier of registryOrder.filter(value => !fallbackLadder.includes(value) && !alsoSearched.includes(value))) {
    excludedTierRationales[tier] = tier === EVIDENCE_CARD_TIER && evidenceCard.reason === "no-source-record"
      ? "This evidence-bearing beat has no cited S06 source record with non-empty claim text; S09 reports S09_EVIDENCE_SOURCE_MISSING before S15."
      : tier === EVIDENCE_CARD_TIER && evidenceCard.reason === "action-is-evidence"
        ? "The action itself is the evidence and requires a temporal proof window; a static evidence card would be misleading."
        : tier === "generated-last"
      ? "Generation is reserved for explicitly eligible residuals after applicable real-media routes are independently exhausted."
      : `${tier} is not the planned evidence class for this ${cls.productionClass} allocation; applicable compatible providers remain available through the shared sourcing pool.`;
  }
  const subject = compact(query.subject || shot.topic.context || shot.topic.section);
  const category = compact(strategy.profile.primary_niche || strategy.profile.format || "the episode subject");
  const framing = "clear editable 16:9 framing with no essential subject cropped";
  const mustShow = cls.mediaType === "document"
    ? [subject, "a genuine attributable evidence artifact relevant to the spoken claim", "legible evidence or unmistakable source identity"]
    : cls.productionClass === "designed-takeover"
      ? [intent.visualIntent || beat.visualIntent || `A registered designed visual built from current episode facts about ${subject}.`, ...evidenceSources.map(source => source.claimText).filter(Boolean).slice(0, 2)]
    : [`truthful ${category} context plausibly related to ${subject} and the narration's era and mood`, `contextual media that does not claim to depict a named person, place, event, or document`, framing];
  const treatmentId = evidenceCard.eligible ? "evidence-card" : cls.mediaType === "video" ? "video" : cls.productionClass === "designed-takeover" ? "designed-scene" : "still-motion";
  const treatmentAssetClass = treatmentId === "designed-scene" ? "designed-html" : cls.mediaType;
  const effectiveFallbackLadder = fallbackLadder;
  const base = {
    beatId,
    scriptBeatId: shot.topic.scriptBeatId,
    allocationId,
    lane: "visual-primary",
    productionClass: cls.productionClass,
    visualRole,
    visualRoleSource: "calibrated-s06",
    treatmentId,
    treatmentParams: Object.freeze({}),
    assetClass: treatmentAssetClass,
    rightsPolicyId: treatmentId === "evidence-card" ? "project-designed-sourced-claim" : treatmentId === "designed-scene" ? "project-designed" : treatmentId === "video" ? "reviewed-video" : "reviewed-media",
    qaProfileId: treatmentId === "evidence-card" ? "evidence-card-v1" : treatmentId === "designed-scene" ? "designed-scene-v1" : treatmentId === "video" ? "video-v1" : "still-motion-v1",
    treatmentRationale: `Resolved from production class ${cls.productionClass} and media type ${cls.mediaType} by the active treatment registry.`,
    sourcingProfile: visualRole === "evidence" ? "documentary-evidence-first" : "contextual-default",
    timelineStartSec: shot.start,
    timelineEndSec: shot.end,
    evidenceClaimIds: [...new Set((scriptBeats.get(shot.topic.section)?.claimIds || []).map(String))],
    fallbackLadder: effectiveFallbackLadder,
    excludedTierRationales,
    evidenceBearing: evidenceCard.eligible || visualRole === "evidence",
    evidenceSources,
    evidenceCardEligibility: { eligible: evidenceCard.eligible, reason: evidenceCard.reason, typedError: evidenceCard.typedError || null, actionIsEvidence },
    ...(evidenceCard.reason === "no-source-record" ? { planningError: { code: "S09_EVIDENCE_SOURCE_MISSING", beatId, message: "evidence-bearing beat has no cited source record with non-empty claim text" } } : {}),
    intendedUse: `A ${cls.productionClass} visual supporting this exact narration window: ${cue || subject}.`,
    narrativeContext: `At ${shot.start.toFixed(1)}-${shot.end.toFixed(1)} seconds the narrator says "${cue || subject}". The edit must advance the current episode claim with concrete, truthful media selected under domain strategy ${strategy.id}.`,
    visualIntent: intent.visualIntent || beat.visualIntent || (cls.productionClass === "designed-takeover"
      ? `Use a registry-built diagram or callout from the cited episode facts about ${subject}.`
      : visualRole === "evidence"
        ? `Show the exact requested source, person, event, or place as evidence for ${subject}.`
        : `Show concrete contextual media plausibly connected to ${subject} and this narration moment.`),
    mustShow,
    ...((intent.queryContext || beat.queryContext) ? {queryContext:structuredClone(intent.queryContext || beat.queryContext)} : {}),
    mustAvoid: withWatermarkMustAvoid([
      "an unrelated subject presented as if it were the named or thematic subject",
      "a different named entity, event, product, place, or era presented as the one discussed",
      "fabricated, hallucinated, or unreadable text presented as evidence",
      "misleading context that implies a fact, location, date, identity, or action the source does not establish"
    ]),
    mediaType: cls.mediaType,
    searchPasses,
    queryFamilies: searchPasses.flatMap(pass => pass.queries),
    youtubeQueries: unique([`${subject} footage`, `${subject} documentary`, `${subject} interview`]),
    actionRequirement: cls.actionRequirement,
    evidenceIntent: cls.mediaType === "document" ? {
      factToSupport: `The source artifact must directly support this narrated statement concerning ${subject}: ${cue || shot.topic.exact || shot.topic.context}.`,
      preferredSourceTypes: ["primary source or official record", "attributable report, filing, document, map, diagram, or archival artifact"],
      storyFunctions: [firstSection ? "hook" : "proof"]
    } : undefined,
  };
  const providerQueries = {};
  for (const providerId of ["youtube", "nara", "loc", "commons-agency", "internet-archive", "wikimedia", "pexels", "pixabay", "unsplash", "openverse"]) {
    providerQueries[providerId] = (buildProviderSpecificQueryJobs(providerId, base, searchPasses) || []).map(({query, queryRole, queryStage, searchMediaType}) => ({
      query, queryRole, queryStage, ...(searchMediaType ? {searchMediaType} : {}),
    }));
  }
  base.providerQueries = providerQueries;
  base.queryPlannerVersion = "per-provider-context-v1";
  base.youtubeQueries = (providerQueries.youtube || []).map(row => row.query);
  base.localSearchEvidenceFile = `assets/history/_review/library_miss_${beatId}_owned_miss.json`;
  if (cls.productionClass === "designed-takeover") {
    items.push({name:`${beatId}_designed`, ...base, rung:1, tier:"designed-scene", outcome:"designed-selected"});
    continue;
  }
  items.push({name:`${beatId}_owned_miss`, ...base, rung:1, tier:"owned-library", outcome:"documented-miss"});
  items.push({name:`${beatId}_${cls.tier.replace("-api", "")}`, ...base, rung:2, tier:cls.tier, outcome:"selected"});
}

function preserveStableGeneratedTerminals(planItems) {
  if (!fs.existsSync(OUT)) return 0;
  let prior;
  try { prior = readSharedJson(OUT); } catch { return 0; }
  if (String(prior?.episode || "").toUpperCase() !== EPISODE) return 0;
  const byName = new Map(planItems.map(item => [item.name, item]));
  const stableFields = ["beatId", "scriptBeatId", "allocationId", "mediaType", "productionClass", "timelineStartSec", "timelineEndSec", "intendedUse"];
  const inside = value => {
    const resolved = path.resolve(ROOT, String(value || ""));
    const rel = path.relative(ROOT, resolved);
    return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  let preserved = 0;
  for (const oldGenerated of (prior.items || []).filter(item => item?.outcome === "generated-selected" && /_generated$/.test(String(item.name || "")))) {
    const baseName = String(oldGenerated.name).slice(0, -"_generated".length);
    const oldBase = (prior.items || []).find(item => item?.name === baseName);
    const currentBase = byName.get(baseName);
    if (!oldBase || !currentBase || currentBase.outcome !== "selected" || oldGenerated.tier !== "generated-last" || Number(oldGenerated.rung) !== Number(oldBase.rung) + 1 || !oldGenerated.manifest || !oldGenerated.manifestName || !oldGenerated.file || stableFields.some(field => JSON.stringify(oldBase[field]) !== JSON.stringify(currentBase[field])) || !inside(oldGenerated.manifest) || !inside(oldGenerated.file)) continue;
    const manifestFile = path.resolve(ROOT, oldGenerated.manifest), assetFile = path.resolve(ROOT, oldGenerated.file);
    if (!fs.existsSync(manifestFile) || !fs.existsSync(assetFile)) continue;
    let manifest;
    try { manifest = readSharedJson(manifestFile); } catch { continue; }
    const entry = Array.isArray(manifest?.assets) && manifest.assets.find(row => row?.name === oldGenerated.manifestName && path.resolve(ROOT, String(row.file || "")) === assetFile);
    if (!entry || !/^[a-f0-9]{64}$/i.test(String(entry.fileSha256 || "")) || entry.fileSha256 !== sha256File(assetFile)) continue;
    const ladder = [...(currentBase.fallbackLadder || [])];
    if (!ladder.includes("generated-last")) ladder.push("generated-last");
    currentBase.outcome = "documented-miss";
    currentBase.fallbackLadder = ladder;
    planItems.push({...currentBase, name:oldGenerated.name, rung:Number(currentBase.rung)+1, tier:"generated-last", outcome:"generated-selected", manifest:oldGenerated.manifest, manifestName:oldGenerated.manifestName, file:oldGenerated.file});
    preserved += 1;
  }
  return preserved;
}
preserveStableGeneratedTerminals(items);

const plan = {
  schemaVersion:3,
  episode:EPISODE,
  profile:planProfile,
  durationSec:round(durationSec),
  styleProfile,
  domainStrategy:strategy.id,
  strategyProvenance:strategy.provenance,
  creativeContractSha256:creativeContract.contractSha256,
  domainStrategyPolicySha256:strategy.provenance.configSha256,
  adaptiveContractSha256:adaptiveContract.contractSha256,
  adaptiveContractProvenance:adaptiveContract.provenance,
  creativeContractProvenance:creativeContract.provenance,
  planningEvidence:{
    transcript:path.relative(ROOT, transcript).replaceAll("\\", "/"),
    cadence,
    cadenceSource:"resolved creative contract + optional domain-strategy overrides",
    method:"transcript-aligned canonical beats; source-first documents for evidence cues; action-required video only when the typed beat requirement demands it; contextual stills otherwise; no modulo media/provider rotation"
  },
  items,
};
writeJson(OUT, plan);
const terminalOutcomes = new Set(["selected", "generated-selected", "designed-selected", "owned-selected"]);
const terminals = items.filter(item => terminalOutcomes.has(item.outcome));
console.log(`GENERIC MEDIA PLAN AUTHORED: ${items.length} rungs across ${terminals.length} allocations, ${plan.durationSec}s, strategy=${strategy.id}, style=${styleProfile}`);
