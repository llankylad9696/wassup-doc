/** Deterministic scene ambience planning. This module chooses intent and a
 * source ladder; it never downloads or retains media. */
import crypto from "node:crypto";
import path from "node:path";
import {readJson} from "./files.mjs";
import { loadPersistedAdaptiveContract } from "./adaptive_contract.mjs";
import { buildSectionBoundaries, sectionNameFor } from "./section_boundaries.mjs";

export const AMBIENCE_ROLES = Object.freeze([
  "desert-wind", "arctic-ice", "rain-storm", "fire-crackle", "cave-drip",
  "night-insects-countryside", "market-crowd-murmur", "cathedral-temple-air",
  "medieval-town", "battlefield-distant", "hospital-lab", "office-courtroom",
  "retail-store-hum", "kitchen", "aircraft-cabin", "server-room-digital",
  "space-room-tone", "ocean-deep-sea", "river", "forest", "city",
  "machinery-industrial", "sub-bass-drone",
]);

export const AMBIENCE_POLICY = Object.freeze({
  minDb: -48,
  maxDb: -18,
  crossfadeSec: 0.3,
  cutGuardSec: 0.3,
  maxPerScene: 1,
  generatedFirst: true,
  minimumBedSpanSec: 8,
  hysteresisMargin: 3,
  speechBand: [1000, 4000],
  speechBandCarveDb: -6,
  voBedUnderDb: 20,
});

const text = value => String(value ?? "").trim();
const normalize = value => text(value).toLowerCase().replace(/[\u2013\u2014]/g, "-").replace(/[_\s]+/g, "-");
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const list = value => Array.isArray(value) ? value : value === undefined || value === null ? [] : [value];

// The weights are intentionally generic. Channel-specific preferences live in
// the resolved look/domain config and can only break an evidence score tie.
const ROLE_SIGNALS = Object.freeze({
  "desert-wind": { primary: ["desert", "dune", "sahara", "arid", "sand", "drylands"], narration: ["desert", "dust", "wilderness"], chapter: ["desert", "expedition"] },
  "arctic-ice": { primary: ["arctic", "antarctic", "ice", "glacier", "polar", "tundra", "snow"], narration: ["frozen", "cold", "ice"], chapter: ["polar", "arctic"] },
  "rain-storm": { primary: ["rain", "storm", "thunderstorm", "monsoon", "downpour", "wet weather"], narration: ["rain", "storm", "flood"], chapter: ["storm", "weather"] },
  "fire-crackle": { primary: ["fire", "flame", "bonfire", "hearth", "campfire", "burning", "forge"], narration: ["fire", "burn", "heat"], chapter: ["fire", "forge"] },
  "cave-drip": { primary: ["cave", "cavern", "underground", "stalactite", "dripstone"], narration: ["cave", "underground", "dripping"], chapter: ["cave", "underground"] },
  "night-insects-countryside": { primary: ["countryside", "meadow", "field", "farm", "rural", "crickets", "insects", "night"], narration: ["night", "cricket", "rural", "countryside"], chapter: ["night", "rural"] },
  "market-crowd-murmur": { primary: ["market", "bazaar", "crowd", "vendor", "stall", "fair", "trading"], narration: ["market", "crowd", "seller", "shopping"], chapter: ["market", "trade"] },
  "cathedral-temple-air": { primary: ["cathedral", "church", "temple", "mosque", "shrine", "chapel", "abbey", "sanctuary"], narration: ["sacred", "worship", "cathedral", "temple"], chapter: ["religion", "sacred"] },
  "medieval-town": { primary: ["medieval", "castle", "village", "town square", "kingdom", "fortress", "old town"], narration: ["medieval", "town", "castle", "king"], chapter: ["medieval", "kingdom"] },
  "battlefield-distant": { primary: ["battlefield", "battle", "war", "frontline", "trench", "army", "soldier", "conflict"], narration: ["battle", "war", "conflict", "frontline"], chapter: ["war", "battle"] },
  "hospital-lab": { primary: ["hospital", "clinic", "laboratory", "lab", "ward", "operating room", "microscope", "medical"], narration: ["patient", "medical", "diagnosis", "experiment"], chapter: ["health", "medicine", "lab"] },
  "office-courtroom": { primary: ["office", "courtroom", "court", "hearing", "boardroom", "desk", "lawyer", "judge"], narration: ["court", "legal", "office", "meeting", "case"], chapter: ["law", "business", "court"] },
  "retail-store-hum": { primary: ["retail", "store", "shop", "supermarket", "checkout", "register", "aisle", "shelf"], narration: ["shopper", "product", "retail", "checkout"], chapter: ["consumer", "shopping", "retail"] },
  kitchen: { primary: ["kitchen", "pantry", "stove", "oven", "cooktop", "restaurant", "cooking", "chef"], narration: ["recipe", "ingredient", "cooking", "bake", "kitchen"], chapter: ["food", "cooking"] },
  "aircraft-cabin": { primary: ["aircraft", "airplane", "plane", "aviation", "cockpit", "cabin", "flight", "airport"], narration: ["flight", "airline", "aircraft", "pilot"], chapter: ["aviation", "travel"] },
  "server-room-digital": { primary: ["server", "datacenter", "data center", "database", "rack", "network", "cloud computing"], narration: ["server", "software", "digital", "data", "network"], chapter: ["technology", "computing"] },
  "space-room-tone": { primary: ["space", "orbit", "planet", "nasa", "astronomy", "cosmic", "observatory", "mission control"], narration: ["space", "orbit", "planet", "galaxy", "astronaut"], chapter: ["space", "astronomy"] },
  "ocean-deep-sea": { primary: ["ocean", "sea", "deep sea", "deep-sea", "underwater", "marine", "submarine", "abyss", "sonar"], narration: ["ocean", "sea", "underwater", "marine"], chapter: ["ocean", "deep sea"] },
  river: { primary: ["river", "stream", "waterfall", "lake", "wetland", "watershed", "rapids"], narration: ["river", "stream", "water", "flow"], chapter: ["river", "water"] },
  forest: { primary: ["forest", "jungle", "woodland", "rainforest", "trees", "woods", "wildlife"], narration: ["forest", "trees", "woodland", "wildlife"], chapter: ["forest", "nature"] },
  city: { primary: ["city", "urban", "street", "traffic", "metro", "downtown", "neon", "skyscraper"], narration: ["city", "urban", "street", "traffic"], chapter: ["city", "urban"] },
  "machinery-industrial": { primary: ["factory", "industrial", "machine", "machinery", "steam", "engine", "mine", "plant", "railway", "assembly line"], narration: ["factory", "machine", "industry", "engine"], chapter: ["industrial", "industry", "manufacturing"] },
  "sub-bass-drone": { primary: ["abstract", "tension", "threat", "mystery", "reveal", "drone", "dark", "unknown"], narration: ["tension", "mystery", "threat", "uncertain"], chapter: ["mystery", "investigation", "reveal"] },
});

const PALETTE_ALIASES = Object.freeze({
  ambience: "sub-bass-drone", "deep-ambience": "sub-bass-drone", "deep-sea": "ocean-deep-sea", ocean: "ocean-deep-sea",
  industrial: "machinery-industrial", machinery: "machinery-industrial", room: "office-courtroom", "room-ambience": "office-courtroom",
  "space-ambience": "space-room-tone", "night-air": "night-insects-countryside", retail: "retail-store-hum",
});

function fieldRows(scene = {}) {
  return [
    ["entities", [...list(scene.entities), ...list(scene.entity)]],
    ["location", [scene.location]],
    ["era", [scene.era]],
    ["mediaSubject", [scene.mediaSubject, scene.media_subject, scene.subject, scene.storyboardSubject, scene.storyboard_subject]],
    ["treatment", [scene.treatmentId, scene.treatment, scene.mediaType, scene.treatmentType]],
    ["narration", [scene.narration, scene.narrationText, scene.beatText, scene.text, scene.description, scene.visualIntent, scene.intent]],
    ["chapter", [scene.chapter, scene.chapterTitle, scene.chapterId, scene.narrativeRole]],
  ].map(([field, values]) => ({ field, values: values.flatMap(value => list(value)).map(text).filter(Boolean) }));
}

function matchTerm(values, term) {
  const normalizedTerm = normalize(term).replaceAll("-", " ");
  return values.some(value => {
    const normalizedValue = normalize(value).replaceAll("-", " ");
    return normalizedValue === normalizedTerm || normalizedValue.includes(normalizedTerm) || normalizedValue.split(/[^a-z0-9]+/).includes(normalizedTerm);
  });
}

function paletteRoles({ look = null, domainStrategy = null } = {}) {
  const identity = look?.sonicIdentity || domainStrategy?.lookProfile?.sonicIdentity || domainStrategy?.sonicIdentity || {};
  const raw = [
    ...list(look?.ambienceRole), ...list(look?.ambienceRoles), ...list(identity.roleTieBreakers),
    ...list(identity.preferredRoles), ...list(look?.sfxPalette),
  ];
  return [...new Set(raw.map(value => PALETTE_ALIASES[normalize(value)] || normalize(value)).filter(role => AMBIENCE_ROLES.includes(role)))];
}

export function resolveSonicIdentity({ look = null, domainStrategy = null, styleProfile = null } = {}) {
  let identity = look?.sonicIdentity || domainStrategy?.lookProfile?.sonicIdentity || domainStrategy?.sonicIdentity || styleProfile?.sonicIdentity || null;
  if (!identity) {
    try {
      const config = readJson(path.join(process.cwd(), "build", "config", "domain_strategies.json"));
      const strategy = domainStrategy?.id ? config.strategies?.[domainStrategy.id] : Object.values(config.strategies || {}).find(row => row.lookProfile?.brand && row.lookProfile.brand === look?.brand);
      identity = strategy?.lookProfile?.sonicIdentity || {};
    } catch { identity = {}; }
  }
  return {
    id: text(identity.id || "documentary-neutral") || "documentary-neutral",
    descriptors: [...list(identity.descriptors || identity.promptDescriptors)].map(text).filter(Boolean),
    sfxCharacter: text(identity.sfxCharacter || "restrained-documentary"),
    density: text(identity.density || "sparse") || "sparse",
    densityCap: Number.isFinite(Number(identity.densityCap)) ? Number(identity.densityCap) : null,
    intensity: Number.isFinite(Number(identity.intensity)) ? clamp(Number(identity.intensity), 0, 1) : 0.35,
    roleTieBreakers: paletteRoles({ look: { ...look, sonicIdentity: identity }, domainStrategy }),
  };
}

export function scoreAmbienceRoles(scene = {}, options = {}) {
  const fields = fieldRows(scene);
  const weights = { entities: 8, location: 8, era: 6, mediaSubject: 6, treatment: 5, narration: 3, chapter: 1 };
  const rows = AMBIENCE_ROLES.map(role => {
    const signals = ROLE_SIGNALS[role];
    const evidence = [];
    let score = 0;
    for (const row of fields) {
      const terms = row.field === "narration" ? signals.narration : row.field === "chapter" ? signals.chapter : row.field === "treatment" ? signals.primary : signals.primary;
      for (const term of terms || []) if (matchTerm(row.values, term)) {
        const weight = weights[row.field] || 1;
        score += weight;
        evidence.push({ field: row.field, term, weight, matched: row.values.find(value => matchTerm([value], term)) || null });
      }
    }
    return { role, score, evidence };
  }).sort((a, b) => b.score - a.score || a.role.localeCompare(b.role));
  const top = rows[0];
  const tied = rows.filter(row => row.score === top.score);
  const palette = paletteRoles(options);
  const tieRole = tied.length > 1 ? tied.find(row => palette.includes(row.role)) : null;
  const selected = tieRole || top;
  return { selected, candidate: top, tied: tied.map(row => row.role), palette, scores: rows };
}

export function chooseAmbienceRole(scene = {}, options = {}) {
  const explicit = normalize(scene.ambienceRole || scene.ambience || scene.role);
  if (AMBIENCE_ROLES.includes(explicit)) return explicit;
  return scoreAmbienceRoles(scene, options).selected.role;
}

const QUERY_BY_ROLE = Object.freeze({
  "desert-wind": "desert wind arid dunes ambience", "arctic-ice": "arctic ice glacier polar ambience", "rain-storm": "rain storm downpour weather ambience",
  "fire-crackle": "quiet fire crackle hearth ambience", "cave-drip": "cave cavern water drip ambience", "night-insects-countryside": "quiet countryside night insects crickets ambience",
  "market-crowd-murmur": "distant market crowd murmur bazaar ambience", "cathedral-temple-air": "cathedral temple sacred air room tone ambience", "medieval-town": "medieval town village street ambience",
  "battlefield-distant": "distant battlefield war atmosphere no drums no melody", "hospital-lab": "quiet hospital laboratory room tone ambience", "office-courtroom": "quiet office courtroom room tone ambience",
  "retail-store-hum": "clean retail store supermarket hum ambience", kitchen: "quiet kitchen restaurant cooking room tone ambience", "aircraft-cabin": "aircraft cabin airplane interior ambience",
  "server-room-digital": "server room datacenter digital equipment ambience", "space-room-tone": "space laboratory observatory room tone ambience", "ocean-deep-sea": "deep sea ocean underwater ambience",
  river: "river flowing water ambience", forest: "forest woodland nature ambience", city: "city street urban room tone ambience", "machinery-industrial": "steam machinery industrial ambience", "sub-bass-drone": "deep sub bass drone ambience",
});

export function ambienceQuery(role, scene = {}) {
  const hints = [scene.location, scene.era, scene.entity, scene.mediaSubject].map(text).filter(Boolean).join(" ");
  return `${QUERY_BY_ROLE[role] || "room tone ambience"}${hints ? ` ${hints}` : ""}`.trim();
}

function locationChanged(previous, current) {
  if (!previous) return false;
  const before = [previous.location, previous.era, previous.chapter, previous.chapterId].map(normalize).filter(Boolean).join("|");
  const after = [current.location, current.era, current.chapter, current.chapterId].map(normalize).filter(Boolean).join("|");
  return Boolean(before && after && before !== after);
}

function decisionFor(scene, options, previousState) {
  const scored = scoreAmbienceRoles(scene, options);
  const candidate = scored.selected;
  const explicit = normalize(scene.ambienceRole || scene.ambience || scene.role);
  if (AMBIENCE_ROLES.includes(explicit)) {
    const selected = scored.scores.find(row => row.role === explicit) || { role: explicit, score: 0, evidence: [] };
    const evidence = [{ field: "explicit", term: explicit, weight: 99, matched: explicit }, ...selected.evidence];
    return { role: explicit, selected: { ...selected, evidence }, candidateRole: explicit, candidateScore: selected.score, previousRole: previousState?.role || null, previousScore: 0, changedContext: locationChanged(previousState?.scene, scene), adjacent: Boolean(previousState), reason: "explicit-role", matchedEvidence: evidence, tiedRoles: [], paletteTieBreaker: null };
  }
  const previousRole = previousState?.role || null;
  const previousScore = previousRole ? scored.scores.find(row => row.role === previousRole)?.score || 0 : 0;
  const changed = locationChanged(previousState?.scene, scene);
  const adjacent = previousState && Math.abs(Number(scene.startSec ?? scene.start ?? 0) - Number(previousState.endSec ?? 0)) <= 0.05;
  const previousSpanSec = Number(previousState?.spanSec || 0);
  let role = candidate.role;
  let reason = candidate.role === previousRole ? "same-role-wins" : "highest-evidence-score";
  if (previousRole && adjacent && candidate.role !== previousRole && !changed && (previousSpanSec < Number(options.minimumBedSpanSec ?? AMBIENCE_POLICY.minimumBedSpanSec) || candidate.score < previousScore + Number(options.hysteresisMargin ?? AMBIENCE_POLICY.hysteresisMargin))) {
    role = previousRole;
    reason = previousSpanSec < Number(options.minimumBedSpanSec ?? AMBIENCE_POLICY.minimumBedSpanSec) ? "hysteresis-minimum-bed-span" : "hysteresis-score-margin";
  } else if (previousRole && adjacent && candidate.role !== previousRole && changed) {
    reason = "location-or-chapter-change";
  }
  const selected = scored.scores.find(row => row.role === role) || candidate;
  const matchedEvidence = selected.evidence.length ? selected.evidence : [{ field: "hysteresis", term: role, weight: 0, matched: previousState?.scene?.location || previousState?.scene?.text || role }];
  return {
    role,
    selected,
    candidateRole: candidate.role,
    candidateScore: candidate.score,
    previousRole,
    previousScore,
    changedContext: changed,
    adjacent,
    reason,
    matchedEvidence,
    tiedRoles: scored.tied,
    paletteTieBreaker: scored.tied.length > 1 && scored.palette.includes(candidate.role) ? candidate.role : null,
  };
}

export function planAmbienceBed(scene = {}, { sceneIndex = 0, chapterId = null, domainStrategy = null, look = null, durationSec = null, sourcePolicy = {}, roleOverride = null, roleDecision = null, identity = null, adaptiveContract = null, sectionName = null } = {}) {
  const scoring = roleDecision || (() => {
    const explicit = normalize(scene.ambienceRole || scene.ambience || scene.role);
    if (AMBIENCE_ROLES.includes(explicit)) return { role: explicit, selected: { role: explicit, score: 0, evidence: [{ field: "explicit", term: explicit, weight: 99, matched: explicit }] }, reason: "explicit-role", matchedEvidence: [{ field: "explicit", term: explicit, weight: 99, matched: explicit }] };
    const selected = scoreAmbienceRoles(scene, { domainStrategy, look }).selected;
    return { role: selected.role, selected, reason: "highest-evidence-score", matchedEvidence: selected.evidence, candidateRole: selected.role, candidateScore: selected.score, tiedRoles: [] };
  })();
  const role = roleOverride || scoring.role || scoring.selected?.role || chooseAmbienceRole(scene, { domainStrategy, look });
  const startSec = Number(scene.startSec ?? scene.start ?? 0);
  const endCandidate = Number(scene.endSec ?? scene.end);
  const duration = durationSec !== null && durationSec !== undefined && Number.isFinite(Number(durationSec)) ? Number(durationSec) : Number.isFinite(endCandidate) ? endCandidate - startSec : Number(scene.durationSec ?? scene.duration ?? 0);
  const safeDuration = Math.max(0, duration);
  const crossfadeSec = clamp(Number(sourcePolicy.crossfadeSec ?? AMBIENCE_POLICY.crossfadeSec), 0, Math.min(2, safeDuration / 2 || 0));
  const emotionGain = Number(scene.ambienceGain ?? scene.sectionSound?.ambienceGain ?? scene.emotionPlan?.ambienceGain);
  const contract = adaptiveContract || loadPersistedAdaptiveContract(process.cwd());
  const resolvedSectionName = sectionName || scene.sectionName || scene.section || "body";
  const contractAudio = contract?.values?.sections?.[resolvedSectionName]?.audio;
  const contractLevelDb = Number(contractAudio?.ambienceLevelDb);
  const baseLevelDb = Number.isFinite(contractLevelDb) ? contractLevelDb : Number(scene.ambienceDb ?? look?.ambienceDb ?? -30);
  const gainedLevelDb = clamp(baseLevelDb + (Number.isFinite(emotionGain) ? 20 * Math.log10(Math.max(.05, emotionGain)) : 0), AMBIENCE_POLICY.minDb, AMBIENCE_POLICY.maxDb);
  const levelDb = Number.isFinite(contractLevelDb) ? Math.min(gainedLevelDb, contractLevelDb) : gainedLevelDb;
  const voBedUnderDb = Math.max(0, Number(contractAudio?.voDominanceMarginDb ?? AMBIENCE_POLICY.voBedUnderDb));
  const resolvedIdentity = identity || resolveSonicIdentity({ look, domainStrategy });
  return {
    schemaVersion: 2, id: text(scene.id || scene.sceneId || chapterId || `scene-${sceneIndex + 1}`), sceneIndex, chapterId: text(chapterId || scene.chapterId) || null, role,
    query: ambienceQuery(role, scene), startSec: Math.max(0, startSec), endSec: Math.max(startSec, startSec + safeDuration), durationSec: safeDuration,
    levelDb, crossfadeSec, cutGuardSec: AMBIENCE_POLICY.cutGuardSec, loop: true, roleSpanSec: Number(scoring.roleSpanSec || safeDuration), bedGroupId: `${role}:${text(chapterId || scene.chapterId) || "chapter"}`,
    sectionName: resolvedSectionName, ambienceDensityPerMinute: Number(contractAudio?.ambienceDensityPerMinute ?? 1), adaptiveContractSha256: contract?.contractSha256 || null,
    matchedEvidence: scoring.matchedEvidence || scoring.selected?.evidence || [], roleDecision: { ...scoring, role }, evidence: scoring.matchedEvidence || scoring.selected?.evidence || [],
    sonicIdentity: resolvedIdentity,
    sectionRole: text(scene.sectionRole || scene.sectionSound?.role || scene.emotionPlan?.role) || null,
    emotion: scene.emotion || scene.sectionSound?.emotion || scene.emotionPlan?.emotion || null,
    sfxDensityFactor: Number(scene.sfxDensityFactor ?? scene.sectionSound?.sfxDensityFactor ?? scene.emotionPlan?.sfxDensityFactor) || 1,
    speechBand: AMBIENCE_POLICY.speechBand, speechBandCarveDb: AMBIENCE_POLICY.speechBandCarveDb, voBedUnderDb,
    sourceChain: ["ai33-reviewed-generated", "approved-channel-kit", "installed-dependency-pixabay", "openverse-audio-cc0-pdm", "freesound-cc0"],
    sourcePolicy: { openverseLicenses: sourcePolicy.openverseLicenses || ["cc0", "pdm"], generatedFirst: true },
    installedDependency: "hyperframes-pixabay-sfx-when-present",
    boundaryRule: "crossfade before first/last 300ms; never hard-overlay scene cuts",
  };
}

export function planAmbienceBeds(scenes = [], options = {}) {
  const contract = options.adaptiveContract || loadPersistedAdaptiveContract(options.root || process.cwd());
  const durationSec = Math.max(0, ...(Array.isArray(scenes) ? scenes : []).map(scene => Number(scene?.endSec ?? scene?.end ?? (Number(scene?.startSec ?? scene?.start ?? 0) + Number(scene?.durationSec ?? scene?.duration ?? 0)))).filter(Number.isFinite));
  const boundaries = durationSec > 0 ? buildSectionBoundaries({ durationSec, sections: options.sections || [], beats: scenes }) : null;
  const rows = [];
  let previous = null;
  for (const [index, scene] of (Array.isArray(scenes) ? scenes : []).entries()) {
    const timingStart = Number(scene?.startSec ?? scene?.start ?? 0);
    const timingEnd = Number(scene?.endSec ?? scene?.end ?? (timingStart + Number(scene?.durationSec ?? scene?.duration ?? 0)));
    const sectionRows = Array.isArray(options.sectionEmotionPlan) ? options.sectionEmotionPlan : options.sectionEmotionPlan?.sections;
    const sectionSound = sectionRows?.find(item => timingStart < Number(item.endSec || Infinity) && timingEnd > Number(item.startSec || 0)) || null;
    const sectionScene = sectionSound ? { ...scene, sectionRole: sectionSound.role, emotion: { valence: sectionSound.valence, arousal: sectionSound.arousal }, sfxDensityFactor: sectionSound.sfxDensityFactor, ambienceGain: sectionSound.ambienceGain } : scene;
    const decision = decisionFor(sectionScene, options, previous);
    const sameRole = previous?.role === decision.role && decision.adjacent;
    const spanSec = sameRole ? Number(previous.spanSec || 0) + Math.max(0, timingEnd - timingStart) : Math.max(0, timingEnd - timingStart);
    const resolvedSection = sectionNameFor(scene, timingStart, boundaries) || "body";
    const audioContract = contract?.values?.sections?.[resolvedSection]?.audio;
    const densityCap = Number(audioContract?.ambienceDensityPerMinute ?? Infinity);
    const densitySpacing = Number.isFinite(densityCap) && densityCap > 0 ? 60 / densityCap : densityCap <= 0 ? Infinity : 0;
    const priorDensity = rows.filter(item => item.sectionName === resolvedSection && item.startSec > timingStart - densitySpacing && item.startSec <= timingStart).length;
    if (priorDensity > 0 || densitySpacing === Infinity) continue;
    const row = planAmbienceBed(sectionScene, { ...options, adaptiveContract: contract, sectionName: resolvedSection, sceneIndex: index, chapterId: options.chapterId || scene?.chapterId, roleOverride: decision.role, roleDecision: { ...decision, roleSpanSec: spanSec }, identity: resolveSonicIdentity(options) });
    row.roleSpanSec = spanSec;
    row.bedGroupId = sameRole ? previous.bedGroupId : `${row.role}:${row.chapterId || "chapter"}:${index}`;
    rows.push(row);
    previous = { role: row.role, scene, endSec: row.endSec, spanSec, bedGroupId: row.bedGroupId };
  }
  const roomToneBedPlan = durationSec > 0 ? {
    schemaVersion: 1, id: "episode-room-tone", role: "documentary-room-tone", roomTone: true,
    startSec: 0, endSec: durationSec, durationSec: 8, levelDb: -38, crossfadeSec: 0.3, loop: true,
    matchedEvidence: [{ source: "mix-policy", term: "continuous narration room tone", weight: 1 }],
  } : null;
  return { schemaVersion: 2, policy: { ...AMBIENCE_POLICY }, adaptiveContractSha256: contract?.contractSha256 || null, sectionBoundaries: boundaries, beds: rows, roomToneBedPlan, planSha256: hash({ beds: rows, roomToneBedPlan }) };
}

/** Resolve only the next eligible source. Resolvers return a reviewed row or null. */
export async function resolveAmbienceSource(plan, { channelKit = null, installedDependency = null, openverse = null, freesound = null, generated = null } = {}) {
  const attempts = [
    ["ai33-reviewed-generated", generated], ["approved-channel-kit", channelKit], ["installed-dependency-pixabay", installedDependency], ["openverse-audio-cc0-pdm", openverse], ["freesound-cc0", freesound],
  ];
  for (const [source, resolver] of attempts) {
    if (typeof resolver !== "function") continue;
    const value = await resolver(plan);
    const approved = value && (value.approved === true || value.reviewed === true || ["approved", "selected-reviewed", "selected-owned"].includes(String(value.status || "").toLowerCase()) || value.review?.approved === true || String(value.review?.status || "").toLowerCase() === "approved");
    if (value && !approved) continue;
    if (value && value.license && !["cc0", "pdm", "pixabay-content-license", "generated", "owned", "user-owned", "user_owned"].includes(String(value.license).toLowerCase()) && source !== "ai33-reviewed-generated") continue;
    if (value) return { ...value, source, role: plan.role, recipe: { source, query: plan.query, role: plan.role, providerId: value.providerId || null, sha256: value.sha256 || value.fileSha256 || null } };
  }
  return { source: "unresolved", role: plan.role, query: plan.query, status: "deferred-source-miss" };
}

export const chooseRole = chooseAmbienceRole;
export const buildAmbiencePlan = planAmbienceBeds;
