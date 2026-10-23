import fs from "node:fs";
import path from "node:path";
import {assessCandidateRelevance} from "./provider_clients.mjs";
import {candidateIdentitySha256} from "./candidate_identity.mjs";
import {TREATMENT_LADDER_VISUAL_CLASS} from "./treatment_ladder_vocabulary.mjs";
import crypto from "node:crypto";
import {isDesignedCandidateId, designedSourceRow} from "./designed_candidate.mjs";
import {assessFairUseAllocation} from "./fair_use_policy.mjs";
import {isFallbackRightsBasis} from "./rights_licenses.mjs";

const DESIGN_INTENT = /\b(?:motion graphic|animate\w*|designed (?:scene|card|treatment)|stat(?:istic)? callout|number callout|comparison(?: graphic| panel| split)?|split screen|side[- ]by[- ]side|before[- ]and[- ]after|cross[- ]section|timeline|elevation ruler|waterline ruler|diagram|chart|graph|data card|infographic|map and section|map (?:route|locator|choropleth)|trace (?:the )?(?:route|sections?))\b/i;
const EXACT_VISUAL = /\b(?:actual|exact|specific|identifiable|named|original|nps|nara|national archives|library of congress|bureau of reclamation)\b.{0,80}\b(?:person|portrait|document|record|photograph|photo|event|place|site|letter|film|footage|artifact|blueprint|subject)\b|\b(?:show|display|inspect|zoom in on|highlight)\s+(?:the\s+)?(?:actual|exact|specific|original|named|archival)\s+(?:person|portrait|document|record|photograph|photo|event|place|site|letter|film|footage|artifact|blueprint)\b|\bexact (?:site|location|person|event|document|record)\b|\bspecific event moment\b|\bproof of\b/i;
const SOFT_CONTEXT_EXCLUSION = /different named entity|different .*?(?:event|place|era|person|product)|(?:place|location|river|era|identity|date)[,;:]?\s.*?(?:one discussed|does not establish|geographically accurate)|wrong (?:river|canyon|place|era)|geographically accurate/i;
const PINNED_PERIOD = /\b(?:period[- ]specific|historically accurate|historical reconstruction|archival (?:photograph|footage|film)|(?:18|19|20)\d{2}s? (?:workers|construction|footage|photographs?|clothing)|(?:workers|construction|footage|photographs?).{0,50}\b(?:18|19|20)\d{2}\b|(?:nineteen|eighteen|twenty)[ -][a-z]+(?:[ -][a-z]+){0,2}.{0,50}(?:workers|construction|footage|photographs?|clothing)|(?:workers|construction|footage|photographs?).{0,50}(?:nineteen|eighteen|twenty)[ -][a-z]+(?:[ -][a-z]+){0,2})\b/i;
const ARCHIVE_ORDER = Object.freeze({
  hydrology: ["usgs", "nasa", "nasa-svs", "wikimedia", "internet-archive", "loc", "dpla", "europeana", "smithsonian", "nara", "commons-agency"],
  construction: ["nara", "loc", "wikimedia", "internet-archive", "commons-agency", "dpla", "europeana", "smithsonian", "usgs", "nasa", "nasa-svs"],
  general: ["nara", "loc", "wikimedia", "internet-archive", "commons-agency", "dpla", "europeana", "smithsonian", "usgs", "nasa", "nasa-svs"],
});
const GENERIC_ANCHORS = /^(?:dam|river|lake|reservoir|workers?|construction|water|water flowing|building|people|site|place|image|photo|photograph|record|document|history|historical|level|levels|drought|water use)$/i;

const clean = value => String(value ?? "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim();
const textOf = value => Array.isArray(value) ? value.map(textOf).join(" ") : value && typeof value === "object" ? Object.values(value).map(textOf).join(" ") : clean(value);

/** Classify from the authored visual request. Claims and source types alone do not turn context into proof. */
export function deriveVisualRole(requirements = {}) {
  const authored = String(requirements.storyboardRole || requirements.authoredVisualRole || "").trim().toLowerCase();
  if (["evidence", "narrative-broll", "designed"].includes(authored)) return authored;
  const intent = [requirements.storyboardIntent, requirements.visualIntent, requirements.treatmentHints, requirements.treatmentRationale]
    .map(textOf).filter(Boolean).join(" ");
  if (DESIGN_INTENT.test(intent)) return "designed";
  if (requirements.actionIsEvidence === true || requirements.actionRequirement?.actionIsEvidence === true || requirements.actionRequirement?.evidenceRole === "action") return "evidence";
  const narration = clean(requirements.narration || requirements.narrativeText || requirements.cue);
  const specificRequest = EXACT_VISUAL.test(intent) || requirements.exactVisualEvidence === true || requirements.visualProofRequired === true;
  const anchors = requirements.anchors || {};
  const exactAnchor = ["people", "places", "orgs", "objects", "dates"].some(key =>
    (Array.isArray(anchors[key]) ? anchors[key] : []).some(value => clean(value) && !GENERIC_ANCHORS.test(clean(value))));
  if (specificRequest && (exactAnchor || narration || requirements.evidenceSources?.length)) return "evidence";
  return "narrative-broll";
}

export function evidenceMediaType(requirements = {}) {
  const intent = `${clean(requirements.storyboardIntent)} ${clean(requirements.visualIntent)}`.toLowerCase();
  if (/\b(?:video|film|footage|moving image|clip|sequence)\b/.test(intent)) return "video";
  if (/\b(?:document|record|letter|report|filing|newspaper|manuscript|ledger|source artifact)\b/.test(intent)) return "document";
  if (/\b(?:photograph|photo|portrait|still|satellite image|archival image|picture)\b/.test(intent)) return "image";
  return "image";
}

/** Merge the current S06 beat into an older sealed candidate row and soften contextual exclusions. */
export function reviewRequirementsForBeat(record = {}, beat = {}) {
  const merged = {...record, ...beat};
  const role = deriveVisualRole(merged);
  const baseAvoid = Array.isArray(record.mustAvoid) ? record.mustAvoid : Array.isArray(beat.mustAvoid) ? beat.mustAvoid : [];
  const periodPinned = Boolean(PINNED_PERIOD.test(`${clean(beat.narration)} ${clean(beat.visualIntent)}`) && /\b(?:18|19|20)\d{2}\b/.test(`${clean(beat.narration)} ${clean(beat.anchors?.dates)}`));
  const softMustAvoid = role === "narrative-broll" ? baseAvoid.filter(value => SOFT_CONTEXT_EXCLUSION.test(String(value))) : [];
  const mustAvoid = role === "narrative-broll"
    ? baseAvoid.filter(value => !softMustAvoid.includes(value))
    : baseAvoid;
  if (role === "narrative-broll" && periodPinned) mustAvoid.push("obviously anachronistic period details that contradict the visually pinned narrated year, such as modern hi-vis safety clothing in a 1930s scene");
  return {
    ...merged,
    visualRole: role,
    visualRoleSource: "calibrated-s06",
    ...(beat.visualIntent ? {visualIntent: beat.visualIntent, storyboardIntent: beat.visualIntent} : {}),
    ...(Array.isArray(beat.treatmentHints) ? {treatmentHints: beat.treatmentHints} : {}),
    softMustAvoid: [...new Set(softMustAvoid.map(clean).filter(Boolean))],
    mustAvoid: [...new Set(mustAvoid.map(clean).filter(Boolean))],
  };
}

/** Evidence cards are a treatment for proof beats, never a generic fallback for context. */
export function evidenceCardRoleAllowed(record = {}, beat = {}) {
  return deriveVisualRole(reviewRequirementsForBeat(record, beat)) === "evidence";
}

export function loadScriptBeatIndex(root, episode) {
  const file = path.join(root, "scripts", String(episode || "").toUpperCase(), "beats.json");
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    return new Map((Array.isArray(doc?.beats) ? doc.beats : []).filter(row => row?.id).map(row => [String(row.id), row]));
  } catch { return new Map(); }
}

export function entityNames(beat = {}, record = {}) {
  const anchors = beat.anchors || {};
  const values = ["orgs", "people", "places", "objects"].flatMap(key => Array.isArray(anchors[key]) ? anchors[key] : [])
    .map(clean).filter(value => value.length >= 4 && !GENERIC_ANCHORS.test(value));
  const combined = `${clean(beat.narration)} ${clean(beat.visualIntent)} ${clean(record.mustShow?.[0])}`;
  for (const known of ["Bureau of Reclamation", "Lake Mead", "Hoover Dam", "Colorado River", "Black Canyon", "National Park Service", "NPS"]) {
    if (new RegExp(`\\b${known.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\b`, "i").test(combined)) values.push(known);
  }
  const seen = new Set();
  return values.filter(value => { const key = value.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; }).slice(0, 4);
}

function topicQueries(record = {}, beat = {}) {
  const rows = [
    ...entityNames(beat, record).map(query => ({query, specificity: "anchor"})),
    ...(Array.isArray(beat.anchors?.actions) ? beat.anchors.actions : []).map(query => ({query: clean(query), specificity: "anchor"})),
    ...(Array.isArray(record.mustShow) ? record.mustShow : []).map(query => ({query: clean(query), specificity: "intent"})),
    {query: clean(beat.visualIntent), specificity: "intent"},
    {query: clean(record.visualIntent), specificity: "intent"},
    {query: clean(record.narrativeContext), specificity: "intent"},
    {query: clean(beat.narration), specificity: "intent"},
  ];
  const seen = new Set();
  return rows.filter(row => row.query.length >= 4 && !GENERIC_ANCHORS.test(row.query) && !seen.has(row.query.toLowerCase()) && seen.add(row.query.toLowerCase()));
}

function topicMatchForCandidate(record, beat, candidate, minimumScore, root) {
  const values = [candidate.title, candidate.description, candidate.recordUrl, ...(Array.isArray(candidate.tags) ? candidate.tags : [])];
  const matches = topicQueries(record, beat).flatMap(row => {
    const score = assessCandidateRelevance(row.query, values, {root});
    const strong = score.relevanceWarning === false;
    return strong && score.relevanceScore >= minimumScore
      ? [{query: row.query, score: score.relevanceScore, matchedTerms: score.matchedTerms}]
      : [];
  }).sort((a, b) => b.score - a.score || a.query.localeCompare(b.query));
  return matches[0] || null;
}

function s06BeatForAllocation(record, beatIndex) {
  const allocationBeatId = String(record?.beatId || "");
  const direct = beatIndex instanceof Map ? beatIndex.get(allocationBeatId) : beatIndex?.[allocationBeatId];
  if (direct) return direct;
  // Media-plan allocations append hook/shot lineage to the S06 beat ID (for example,
  // hook_b_<stable-id>_shot001). Resolve only the exact stable parent token; never fuzzy-match
  // narration or a title, which could attach footage to the wrong authored beat.
  const parentBeatId = allocationBeatId.match(/(?:^|_)(b_[a-z0-9]+)(?:_shot\d+)?$/i)?.[1];
  return parentBeatId
    ? (beatIndex instanceof Map ? beatIndex.get(parentBeatId) : beatIndex?.[parentBeatId])
    : undefined;
}

const REVIEW_EVIDENCE_FIELDS = ["localPreview", "localStrip", "localReviewMedia", "localTurntableContactSheet", "reviewEvidence", "reviewSkipped", "faceCheckEvidence", "youtubePurpose", "actualReviewDuration"];

/** Rank a bounded slice of the episode's already-sourced clips for each narrative B-roll allocation.
 *  No source query is issued here. Alias rows retain candidate identity and are sealed by the S12
 *  batch hash; S14 and S15 still materialize and review the exact candidate/allocation pair. */
export function buildNarrativeVideoTopicPools({items = {}, beatIndex = new Map(), maxCandidatesPerAllocation = 3, minimumMatchScore = 25, isEligible = () => true, root = process.cwd()} = {}) {
  const names = Object.keys(items).sort((a, b) => a.localeCompare(b));
  const sourcePool = new Map();
  const priorAliases = new Map();
  const strippedByName = new Map();
  for (const name of names) {
    const record = items[name] || {};
    const sourceRows = [];
    for (const candidate of Array.isArray(record.candidates) ? record.candidates : []) {
      const marker = candidate?.topicPoolMatch;
      if (marker?.poolAlias === true) {
        priorAliases.set(`${name}\0${candidate.id}`, candidate);
        continue;
      }
      const {topicPoolMatch: _previousDerivedMatch, ...base} = candidate || {};
      sourceRows.push(base);
      if (base.mediaType !== "video" || !base.id) continue;
      const sourceAllocationId = marker?.sourceAllocationId || name;
      const existing = sourcePool.get(String(base.id));
      const quality = row => Number(Boolean(row.candidate.reviewEvidence?.artifactSha256))
        + Number(Boolean(row.candidate.previewUrl || row.candidate.localPreview))
        + Number(Boolean(row.candidate.downloadUrl))
        + Number(Number(row.candidate.duration) > 0);
      const next = {candidate: base, sourceAllocationId};
      if (!existing || quality(next) > quality(existing) || (quality(next) === quality(existing) && sourceAllocationId.localeCompare(existing.sourceAllocationId) < 0)) sourcePool.set(String(base.id), next);
    }
    strippedByName.set(name, sourceRows);
  }

  const maxRows = Math.max(1, Math.floor(Number(maxCandidatesPerAllocation) || 3));
  const minScore = Math.max(1, Number(minimumMatchScore) || 25);
  const candidates = [...sourcePool.values()].sort((a, b) => String(a.candidate.id).localeCompare(String(b.candidate.id)));
  const byName = {};
  const roles = {};
  const stats = {narrativeAllocations: 0, matchedAllocations: 0, addedAliases: 0, matchedVideoPairs: 0, durationRejected: 0, topicMisses: 0, ineligible: 0};

  for (const name of names) {
    const record = items[name] || {};
    const beat = s06BeatForAllocation(record, beatIndex);
    if (!beat) {
      byName[name] = strippedByName.get(name) || [];
      continue;
    }
    const requirements = reviewRequirementsForBeat(record, beat);
    roles[name] = requirements.visualRole;
    if (requirements.visualRole !== "narrative-broll") {
      byName[name] = strippedByName.get(name) || [];
      continue;
    }
    stats.narrativeAllocations += 1;
    const target = {...record, ...requirements, mediaType: "video", visualRole: "narrative-broll"};
    const ranked = [];
    for (const source of candidates) {
      const candidate = source.candidate;
      const duration = Number(candidate.duration);
      const required = Number(record.timelineEndSec) - Number(record.timelineStartSec);
      if (!Number.isFinite(duration) || duration <= 0 || !Number.isFinite(required) || required <= 0 || duration + 0.25 < required) {
        stats.durationRejected += 1;
        continue;
      }
      const match = topicMatchForCandidate(requirements, beat, candidate, minScore, root);
      if (!match) { stats.topicMisses += 1; continue; }
      const proposed = {...candidate, topicPoolMatch: {schemaVersion: 1, poolAlias: true, sourceAllocationId: source.sourceAllocationId,
        targetAllocationId: String(record.allocationId || name), targetBeatId: String(record.beatId || ""), targetVisualRole: "narrative-broll",
        score: match.score, query: match.query, matchedTerms: match.matchedTerms}};
      const reason = isEligible(target, proposed);
      if (reason) { stats.ineligible += 1; continue; }
      ranked.push({source, candidate, match});
    }
    ranked.sort((a, b) => b.match.score - a.match.score || String(a.candidate.id).localeCompare(String(b.candidate.id)) || a.source.sourceAllocationId.localeCompare(b.source.sourceAllocationId));
    if (ranked.length) stats.matchedAllocations += 1;
    stats.matchedVideoPairs += ranked.length;
    const selected = ranked.slice(0, maxRows);
    const currentRows = strippedByName.get(name) || [];
    const currentById = new Map(currentRows.filter(row => row?.mediaType === "video").map(row => [String(row.id), row]));
    const replacementById = new Map();
    ranked.forEach(({source, candidate, match}, index) => {
      const local = currentById.get(String(candidate.id));
      if (!local || replacementById.has(String(candidate.id))) return;
      replacementById.set(String(candidate.id), {...local, topicPoolMatch: {schemaVersion: 1, poolAlias: false,
        sourceAllocationId: source.sourceAllocationId, targetAllocationId: String(record.allocationId || name),
        targetBeatId: String(record.beatId || ""), targetVisualRole: "narrative-broll", score: match.score,
        query: match.query, matchedTerms: match.matchedTerms, rank: index + 1,
        reviewPriority: index < maxRows ? 0 : 2}});
    });
    selected.forEach(({source, candidate, match}, index) => {
      const id = String(candidate.id);
      const local = currentById.get(id);
      const previous = priorAliases.get(`${name}\0${id}`);
      const derived = {schemaVersion: 1, poolAlias: !local, sourceAllocationId: source.sourceAllocationId,
        targetAllocationId: String(record.allocationId || name), targetBeatId: String(record.beatId || ""), targetVisualRole: "narrative-broll",
        score: match.score, query: match.query, matchedTerms: match.matchedTerms, rank: index + 1,
        reviewPriority: index < maxRows ? 0 : 2};
      const base = local || candidate;
      const output = {...base, topicPoolMatch: derived};
      if (!local && previous && candidateIdentitySha256(previous) === candidateIdentitySha256(candidate)) {
        for (const field of REVIEW_EVIDENCE_FIELDS) if (Object.hasOwn(previous, field)) output[field] = previous[field];
      }
      replacementById.set(id, output);
      if (!local) stats.addedAliases += 1;
    });
    const merged = currentRows.map(row => replacementById.get(String(row?.id)) || row);
    for (const [id, row] of replacementById) if (!currentById.has(id)) merged.push(row);
    byName[name] = merged;
  }
  return {byName, roles, stats, poolCandidateCount: candidates.length, maxCandidatesPerAllocation: maxRows};
}

/** Order an initial legacy review reservoir by visual rung while leaving all verdicts to S15. */
export function rankNarrativeBrollCandidates(candidates = [], {topVideoCount = 3} = {}) {
  const rows = Array.isArray(candidates) ? candidates : [];
  const topN = Math.max(1, Math.floor(Number(topVideoCount) || 3));
  const topVideos = rows.filter(row => row?.mediaType === "video" && row.topicPoolMatch?.targetVisualRole === "narrative-broll" && Number(row.topicPoolMatch.rank) <= topN)
    .sort((a, b) => Number(a.topicPoolMatch.rank) - Number(b.topicPoolMatch.rank) || Number(b.topicPoolMatch.score) - Number(a.topicPoolMatch.score) || String(a.id).localeCompare(String(b.id)));
  const selectedIds = new Set(topVideos.map(row => String(row.id)));
  const remaining = rows.filter(row => !selectedIds.has(String(row?.id)));
  const fallbackStills = remaining.filter(row => row?.mediaType !== "video");
  const otherVideos = remaining.filter(row => row?.mediaType === "video");
  return [...topVideos, ...fallbackStills, ...otherVideos];
}

export function prioritizedNarrativeBrollTopicPoolVideos(candidates = [], {topVideoCount = 3, targetAllocationId = null} = {}) {
  return rankNarrativeBrollCandidates(candidates, {topVideoCount})
    .filter(row => row?.mediaType === "video"
      && row.topicPoolMatch?.targetVisualRole === "narrative-broll"
      && Number(row.topicPoolMatch.rank) <= Math.max(1, Math.floor(Number(topVideoCount) || 3))
      && (!targetAllocationId || String(row.topicPoolMatch.targetAllocationId || "") === String(targetAllocationId)));
}

/** Build entity-specific, archive-only requests for the bounded S15 widening frontier. */
export function buildArchivalWideningRows({name, record = {}, beat = {}, registry = {}, queryRole = "targeted-source-refresh", providerOffset = 0, providerLimit = 4} = {}) {
  const entities = entityNames(beat, record);
  if (!entities.length) return [];
  const subjectText = entities.join(" ");
  const joined = `${subjectText} ${clean(beat.narration)} ${clean(beat.visualIntent)}`.toLowerCase();
  const group = /lake mead|water level|reservoir|drought|water use|usgs|colorado river/.test(joined) ? "hydrology"
    : /hoover dam|bureau of reclamation|black canyon|construction|dam worker/.test(joined) ? "construction" : "general";
  const byId = new Map((Array.isArray(registry.providers) ? registry.providers : []).map(provider => [provider.id, provider]));
  const compatible = ARCHIVE_ORDER[group].filter(id => {
    const provider = byId.get(id);
    return provider?.enabled === true && (provider.capabilities || []).includes(record.mediaType);
  }).slice(Math.max(0, Number(providerOffset) || 0), Math.max(0, Number(providerOffset) || 0) + Math.max(1, Number(providerLimit) || 4));
  const period = (beat.anchors?.dates || []).map(clean).find(value => /^(?:18|19|20)\d{2}$/.test(value));
  const action = (beat.anchors?.actions || []).map(clean).find(value => value.length >= 6 && !GENERIC_ANCHORS.test(value));
  const medium = record.mediaType === "video" ? "archival public-domain footage" : "archival public-domain photograph";
  const query = clean(`${subjectText} ${action || "documentary history"} ${period || ""} ${medium}`).slice(0, 180);
  return compatible.map(provider => {
    const queryHash = crypto.createHash("sha256").update(JSON.stringify({provider, query, queryRole})).digest("hex");
    return {name, provider, query, queryPass: 6, queryRole, queryHash,
      priorCandidateIds: (record.candidates || []).map(candidate => candidate?.id).filter(Boolean)};
  });
}

export function resolveVisualMixTargets(policy = {}, profile = {}) {
  const defaults = policy.visualMixTargets?.defaults || {};
  const formatKey = clean(profile.formatId || profile.format_id || profile.format || profile.domain_strategy || profile.niche_id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const channelKey = clean(profile.channel_id || profile.channelId || profile.channel).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const format = policy.visualMixTargets?.byFormat?.[formatKey] || {};
  const channel = policy.visualMixTargets?.byChannel?.[channelKey] || {};
  const hasAdvanced = ["capabilityFloors", "variety", "maxEvidenceCardShare", "provenance"].some(key => Object.hasOwn(channel, key));
  if (hasAdvanced && (!["minimumRealVisualShare", "minimumMovingFootageShare", "maximumDesignedShare", "maximumGeneratedShare", "capabilityFloors", "variety", "maxEvidenceCardShare", "provenance"].every(key => Object.hasOwn(channel, key)) ||
      !["maps", "threeDimensional", "data", "annotationOverRealMedia"].every(key => Object.hasOwn(channel.capabilityFloors || {}, key)) ||
      !["maximumSingleTreatmentShare", "noConsecutiveSameMapMode", "maxConsecutiveHeavy", "noConsecutiveSameTreatment"].every(key => Object.hasOwn(channel.variety || {}, key))))
    throw new Error(`media review policy has partial advanced visual mix targets for ${channelKey}`);
  const values = {...defaults, ...format, ...channel,
    maxEvidenceCardShare: channel.maxEvidenceCardShare ?? policy.visualFillPriority?.maxEvidenceCardShare};
  const required = ["minimumRealVisualShare", "minimumMovingFootageShare", "maximumDesignedShare", "maximumGeneratedShare", "maxEvidenceCardShare"];
  for (const key of required) {
    if (typeof values[key] !== "number" || !Number.isFinite(values[key]) || values[key] < 0 || values[key] > 1) throw new Error(`media review policy is missing valid numeric visual mix target ${key}`);
    values[key] = Number(values[key]);
  }
  const provenance = Object.fromEntries(required.map(key => [key, {
    path: key === "maxEvidenceCardShare" && channel[key] === undefined ? "visualFillPriority.maxEvidenceCardShare"
      : channel[key] !== undefined ? `visualMixTargets.byChannel.${channelKey}.${key}`
        : format[key] !== undefined ? `visualMixTargets.byFormat.${formatKey}.${key}`
          : `visualMixTargets.defaults.${key}`,
    source: "build/config/media_review_policy.json",
    ...(channel[key] !== undefined && typeof channel.provenance === "string" ? {decision:channel.provenance} : {}),
  }]));
  if (hasAdvanced) {
    for (const value of Object.values(values.capabilityFloors)) if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) throw new Error(`media review policy has invalid capability floor for ${channelKey}`);
    const variety = values.variety;
    if (typeof variety.maximumSingleTreatmentShare !== "number" || variety.maximumSingleTreatmentShare <= 0 || variety.maximumSingleTreatmentShare > 1 ||
        variety.noConsecutiveSameMapMode !== true || variety.noConsecutiveSameTreatment !== true ||
        !Number.isInteger(variety.maxConsecutiveHeavy) || variety.maxConsecutiveHeavy < 1 ||
        variety.maxConsecutiveHeavy !== policy.visualFillPriority?.maxConsecutiveHeavy ||
        variety.noConsecutiveSameTreatment !== policy.visualFillPriority?.noConsecutiveSameTreatment)
      throw new Error(`media review policy has invalid visual variety for ${channelKey}`);
    // availabilityHeroes (user 2026-10-17): no share floor for an asset class that may not exist for a topic; every reviewed asset of
    // that class the inventory does hold must carry at least minShotsPerAsset hero shots in a treatment of that category.
    if (values.availabilityHeroes !== undefined && (!Array.isArray(values.availabilityHeroes) || values.availabilityHeroes.some(row => typeof row?.mediaType !== "string" || !row.mediaType ||
        !Object.hasOwn(values.capabilityFloors, row.category) || !Number.isInteger(row.minShotsPerAsset) || row.minShotsPerAsset < 1)))
      throw new Error(`media review policy has invalid availability heroes for ${channelKey}`);
    provenance.capabilityFloors = {path:`visualMixTargets.byChannel.${channelKey}.capabilityFloors`,source:"build/config/media_review_policy.json",decision:channel.provenance};
    provenance.variety = {path:`visualMixTargets.byChannel.${channelKey}.variety`,source:"build/config/media_review_policy.json",decision:channel.provenance};
  }
  return {...values, provenance};
}

export function assessVisualMix(rows = [], targets = {}, {pendingShotCount = 0} = {}) {
  const counts = {footage: 0, stillMotion: 0, designed: 0, designedTreatment: 0, generated: 0, held: 0, queuedForReview: 0, queuedForTerminalReview: 0, blocked: 0, photoBackedDesign: 0, evidenceCard: 0};
  const capabilityCounts = Object.fromEntries(Object.keys(targets.capabilityFloors || {}).map(key => [key, 0]));
  const treatmentCounts = new Map();
  let lastMapModes = [], lastTreatments = [], heavyRun = 0;
  const violations = [];
  for (const row of rows) {
    const visualClass = row.visualClass;
    if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.FOOTAGE) counts.footage += 1;
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.STILL_MOTION) counts.stillMotion += 1;
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.PHOTO_BACKED_DESIGN) { counts.stillMotion += 1; counts.photoBackedDesign += 1; counts.designedTreatment += 1; }
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.GENERATED) counts.generated += 1;
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.HELD) counts.held += 1;
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_REVIEW) counts.queuedForReview += 1;
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.QUEUED_FOR_TERMINAL_REVIEW) counts.queuedForTerminalReview += 1;
    else if (visualClass === TREATMENT_LADDER_VISUAL_CLASS.BLOCKED) counts.blocked += 1;
    else { counts.designed += 1; counts.designedTreatment += 1; }
    if (row.designedTreatment === true && [TREATMENT_LADDER_VISUAL_CLASS.FOOTAGE, TREATMENT_LADDER_VISUAL_CLASS.STILL_MOTION].includes(visualClass)) counts.designedTreatment += 1;
    if (row.evidenceCard === true || visualClass === "evidence-card") counts.evidenceCard += 1;
    for (const key of Object.keys(capabilityCounts)) if ((row.capabilityCategories || []).includes(key)) capabilityCounts[key] += 1;
    const treatmentIds = [...new Set(row.treatmentIds || (row.treatmentId ? [row.treatmentId] : []))];
    for (const id of treatmentIds) treatmentCounts.set(id, (treatmentCounts.get(id) || 0) + 1);
    if (targets.variety?.noConsecutiveSameTreatment) for (const id of treatmentIds) if (lastTreatments.includes(id)) violations.push({key:"noConsecutiveSameTreatment",actual:id,target:"different treatment on adjacent slots"});
    lastTreatments = treatmentIds;
    heavyRun = row.heavy === true ? heavyRun + 1 : 0;
    if (targets.variety?.maxConsecutiveHeavy && heavyRun > targets.variety.maxConsecutiveHeavy) violations.push({key:"maxConsecutiveHeavy",actual:heavyRun,target:targets.variety.maxConsecutiveHeavy});
    const mapModes = row.mapModes || [];
    for (const mode of mapModes) if (targets.variety?.noConsecutiveSameMapMode && lastMapModes.includes(mode)) violations.push({key:"noConsecutiveSameMapMode",actual:mode,target:"different map mode on adjacent slots"});
    lastMapModes = mapModes;
  }
  const total = rows.length;
  const shares = Object.fromEntries(Object.entries(counts).map(([key, count]) => [key, total ? count / total : 0]));
  shares.designed = total ? counts.designedTreatment / total : 0;
  shares.designedOnly = total ? counts.designed / total : 0;
  const warnings = [];
  // Ladder-pending shots (P07: base still being found, P08 fills them) are part of the finished cut: maximum shares are measured
  // against allocated + pending shots, minimum shares only against shots that are allocated. P12 re-checks the finished cut.
  const capTotal = total + (Number.isInteger(pendingShotCount) && pendingShotCount > 0 ? pendingShotCount : 0), capShare = count => capTotal ? count / capTotal : 0;
  const miss = (key, actual, target, relation) => { if (relation === "minimum" ? actual + 1e-9 < target : actual - 1e-9 > target) { violations.push({key, actual, target}); warnings.push(`${key} actual ${actual.toFixed(4)} target ${target.toFixed(4)}`); } };
  for (const key of ["minimumRealVisualShare", "minimumMovingFootageShare", "maximumDesignedShare", "maximumGeneratedShare"])
    if (!Number.isFinite(Number(targets[key]))) throw new Error(`resolved media review contract is missing ${key}`);
  miss("minimumRealVisualShare", shares.footage + shares.stillMotion, targets.minimumRealVisualShare, "minimum");
  miss("minimumMovingFootageShare", shares.footage, targets.minimumMovingFootageShare, "minimum");
  miss("maximumDesignedShare", capShare(counts.designedTreatment), targets.maximumDesignedShare, "maximum");
  miss("maximumGeneratedShare", capShare(counts.generated), targets.maximumGeneratedShare, "maximum");
  if (Number.isFinite(targets.maxEvidenceCardShare)) miss("maxEvidenceCardShare", capShare(counts.evidenceCard), targets.maxEvidenceCardShare, "maximum");
  for (const [key, floor] of Object.entries(targets.capabilityFloors || {})) miss(`capabilityFloors.${key}`, total ? capabilityCounts[key] / total : 0, floor, "minimum");
  if (targets.variety?.maximumSingleTreatmentShare !== undefined) for (const [id, count] of treatmentCounts) miss(`variety.maximumSingleTreatmentShare.${id}`, capShare(count), targets.variety.maximumSingleTreatmentShare, "maximum");
  const causes = [
    [counts.designedTreatment, "storyboard design treatments, including cards with a reviewed still"],
    [counts.generated, "generated residuals after current real-source coverage"],
    [counts.queuedForReview, "current topic-pool clips queued for independent review"],
    [counts.queuedForTerminalReview, "narrative residuals awaiting bounded terminal proof"],
    [counts.blocked, "role-floor gaps requiring real source evidence"],
    [counts.held, "current review or sourcing gaps held without a passing real visual"],
  ].sort((a, b) => b[0] - a[0]);
  return {total, counts, shares, capabilityCounts, treatmentCounts:Object.fromEntries(treatmentCounts), targets, violations, warnings, status: warnings.length || violations.length ? "warning" : "within-targets", dominantCause: causes[0]?.[0] ? causes[0][1] : "no dominant cause"};
}

/** Visual-mix categories live in build/config/treatment_categories.json, not in treatment_registry.json: adding fields to
 * registry rows changes every treatment's identity and voids its qualification receipts (W554 integration, 2026-10-13). */
export function loadTreatmentCategories(root = process.cwd()) {
  const file = path.join(root, "build/config/treatment_categories.json");
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw Object.assign(new Error(`treatment categories cannot be read: ${error.message}`), {code: "TREATMENT_CATEGORIES_INVALID"}); }
  if (doc?.schemaVersion !== 1 || !doc.treatments || typeof doc.treatments !== "object") throw Object.assign(new Error("treatment categories are malformed"), {code: "TREATMENT_CATEGORIES_INVALID"});
  return doc.treatments;
}

/** Project selected P07/P08 slots using declared treatment categories, then apply one gate at P07 and P12. */
export function assessAllocationVisualMix({allocation, candidates = [], overlays = [], registry, targets, categories = null, root = process.cwd(), pendingShotCount = 0} = {}) {
  if (!Array.isArray(allocation?.beats) || !allocation.beats.length || !Array.isArray(registry?.treatments)) throw new Error("visual mix requires a complete allocation and treatment registry");
  const declared = registry.treatments.every(row => typeof row.category === "string") ? {} : (categories || loadTreatmentCategories(root));
  const treatments = new Map(registry.treatments.map(row => [row.id, typeof row.category === "string" ? row : {...row, ...(declared[row.id] || {})}]));
  const sources = new Map(candidates.map(row => [row.candidateId, row]));
  const selectedOverlays = Array.isArray(overlays?.overlays) ? overlays.overlays : Array.isArray(overlays) ? overlays : [];
  const shotsPerBeat = new Map();
  for (const beat of allocation.beats) shotsPerBeat.set(beat.beatId, (shotsPerBeat.get(beat.beatId) || 0) + 1);
  const rows = [...allocation.beats].sort((a,b) => a.wordStartMs - b.wordStartMs || String(a.beatId).localeCompare(String(b.beatId))).map(beat => {
    const source = sources.get(beat.candidateId) || (isDesignedCandidateId(beat.candidateId) ? designedSourceRow(beat.candidateId) : undefined);
    const base = treatments.get(beat.treatmentId);
    if (!source || !base || !base.category) throw new Error(`visual mix cannot classify selected beat ${beat.beatId}`);
    // An overlay belongs to the one shot row whose span contains it (a beat holds several shots since F20b); without timing only a single-shot beat owns it.
    const attached = selectedOverlays.filter(row => row.beatId === beat.beatId && (Number.isFinite(row.wordStartMs) && Number.isFinite(row.wordEndMs) ? beat.wordStartMs <= row.wordStartMs && row.wordEndMs <= beat.wordEndMs : shotsPerBeat.get(beat.beatId) === 1)).map(row => {
      const treatment = treatments.get(row.treatmentId);
      const overlaySource = sources.get(row.selectedCandidateId);
      if (!treatment?.category || !overlaySource) throw new Error(`visual mix cannot classify overlay ${row.treatmentId}`);
      return {...treatment,overlayMediaType:String(overlaySource.mediaType || overlaySource.type || overlaySource.kind || "").toLowerCase()};
    });
    const all = [base, ...attached];
    const medium = String(source.mediaType || source.type || source.kind || "").toLowerCase();
    const real = ["video", "footage", "image", "photo", "still", "document"].includes(medium);
    const moving = ["video", "footage"].includes(medium);
    const generated = source.generated === true || /generated/.test(String(source.tier || source.sourceType || "")) || beat.treatmentId === "generated-last";
    const designed = all.some(row => ["maps", "threeDimensional", "data", "designed"].includes(row.category)) || !real;
    const photoBacked = real && !moving && all.some(row => row.category !== "other" && row.category !== "annotationOverRealMedia");
    const categories = [...new Set(all.filter(row => row.category !== "annotationOverRealMedia" || ["video","footage","image","photo","still","document"].includes(row.overlayMediaType || medium)).map(row => row.category))];
    return {beatId:beat.beatId, visualClass:generated ? "generated" : moving ? "footage" : photoBacked ? "photo-backed-design" : real ? "still-motion" : designed ? "designed" : "held", designedTreatment:designed,
      capabilityCategories:categories, treatmentIds:all.filter(row => row.varietyExempt !== true).map(row => row.id), mapModes:all.filter(row => row.category === "maps").map(row => row.id), heavy:designed && !real, evidenceCard:beat.treatmentId === "evidence-card", fairUse:isFallbackRightsBasis(source.rights?.license)};
  });
  const assessment = assessVisualMix(rows, targets, {pendingShotCount});
  if (!rows.length) assessment.violations.push({key:"allocation",actual:0,target:1});
  // Fair-use caps (credited_excerpt_policy.json) are a gate here too, so shot choice respects them before P10 compiles (user 2026-10-23).
  for (const row of assessFairUseAllocation({root, beats: allocation.beats, candidates})) { assessment.violations.push(row); assessment.warnings.push(`${row.key} ${Number(row.actual).toFixed(3)} over cap ${row.target}`); assessment.status = "warning"; }
  // A reviewed real asset of a hero class (e.g. a 3D model of the subject) is used, never left on the shelf (user 2026-10-17).
  for (const rule of targets.availabilityHeroes || []) {
    const mediumOf = row => String(row?.mediaType || row?.type || row?.kind || "").toLowerCase();
    const uses = new Map(candidates.filter(row => mediumOf(row) === rule.mediaType).map(row => [row.candidateId, 0]));
    const count = (candidateId, treatmentId) => { if (uses.has(candidateId) && treatments.get(treatmentId)?.category === rule.category) uses.set(candidateId, uses.get(candidateId) + 1); };
    for (const beat of allocation.beats) count(beat.candidateId, beat.treatmentId);
    for (const row of selectedOverlays) count(row.selectedCandidateId, row.treatmentId);
    const unused = [...uses].filter(([, n]) => n < rule.minShotsPerAsset).map(([id]) => id).sort();
    if (unused.length) {
      assessment.violations.push({key:`availabilityHeroes.${rule.mediaType}`, actual:unused.length, target:0, candidateIds:unused});
      assessment.warnings.push(`availabilityHeroes.${rule.mediaType} ${unused.length} reviewed asset(s) without a ${rule.category} hero shot: ${unused.join(",")}`);
      assessment.status = "warning";
    }
  }
  return {...assessment, rows};
}

export function requireVisualMixTargets(assessment) {
  const first = assessment?.violations?.[0];
  // Every miss is named with its numbers: a run that reports only the first hides the rest until the next attempt.
  const rest = assessment.violations.slice(1).map(row => `${row.key} actual ${row.actual} target ${row.target}`);
  if (first) throw Object.assign(new Error(`VISUAL_MIX_TARGET_MISSED ${first.key} actual ${first.actual} target ${first.target}${rest.length ? `; also ${rest.join("; ")}` : ""}`), {code:"VISUAL_MIX_TARGET_MISSED", assessment});
  return assessment;
}

/** Count the treatments and media kinds actually compiled into the P10 render graph. */
export function assessRenderGraphVisualMix({graph,assetManifest,candidates=[],registry,targets,expectedAllocation}={}) {
  if (!Array.isArray(graph?.nodes) || !Array.isArray(assetManifest?.assets)) throw new Error("visual mix requires the locked render graph and materialized assets");
  const assets=new Map(assetManifest.assets.map(row=>[row.assetId,row]));
  const base=[],overlays=[];
  for(const node of graph.nodes.filter(row=>row.kind==="visual")){
    const asset=assets.get(node.assetId);
    if(!asset?.candidateId || !asset.kind || !node.treatmentId) throw new Error(`visual mix graph node ${node.nodeId} lacks selected source or treatment`);
    if(Object.hasOwn(node.treatmentParameters||{},"requiresTracking")) overlays.push({beatId:node.beatId,selectedCandidateId:asset.candidateId,treatmentId:node.treatmentId});
    else base.push({beatId:node.beatId,candidateId:asset.candidateId,treatmentId:node.treatmentId,wordStartMs:node.wordStartMs,wordEndMs:node.wordEndMs});
  }
  const key=row=>`${row.beatId}:${row.wordStartMs}:${row.wordEndMs}`;
  if(expectedAllocation && JSON.stringify(base.map(key).sort())!==JSON.stringify((expectedAllocation.beats||[]).map(key).sort())) throw new Error("visual mix graph does not cover the expected allocation slots");
  const merged=new Map(candidates.map(row=>[row.candidateId,row]));
  for(const asset of assetManifest.assets) if(asset.candidateId) merged.set(asset.candidateId,{...(merged.get(asset.candidateId)||{}),candidateId:asset.candidateId,mediaType:asset.kind});
  return assessAllocationVisualMix({allocation:{beats:base},candidates:[...merged.values()],overlays,registry,targets});
}
