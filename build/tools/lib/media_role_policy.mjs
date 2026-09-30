import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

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
  const formatKey = clean(profile.formatId || profile.format || profile.domain_strategy || profile.niche_id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const channelKey = clean(profile.channel_id || profile.channelId || profile.channel).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return {
    minimumRealVisualShare: 0.60,
    minimumMovingFootageShare: 0.20,
    maximumDesignedShare: 0.30,
    maximumGeneratedShare: 0.05,
    maxEvidenceCardShare: 0.05,
    ...defaults,
    ...(policy.visualMixTargets?.byFormat?.[formatKey] || {}),
    ...(policy.visualMixTargets?.byChannel?.[channelKey] || {}),
  };
}

export function assessVisualMix(rows = [], targets = {}) {
  const counts = {footage: 0, stillMotion: 0, designed: 0, designedTreatment: 0, generated: 0, held: 0, photoBackedDesign: 0};
  for (const row of rows) {
    const visualClass = row.visualClass;
    if (visualClass === "footage") counts.footage += 1;
    else if (visualClass === "still-motion") counts.stillMotion += 1;
    else if (visualClass === "photo-backed-design") { counts.stillMotion += 1; counts.photoBackedDesign += 1; counts.designedTreatment += 1; }
    else if (visualClass === "generated") counts.generated += 1;
    else if (visualClass === "held") counts.held += 1;
    else { counts.designed += 1; counts.designedTreatment += 1; }
  }
  const total = rows.length;
  const shares = Object.fromEntries(Object.entries(counts).map(([key, count]) => [key, total ? count / total : 0]));
  shares.designed = total ? counts.designedTreatment / total : 0;
  shares.designedOnly = total ? counts.designed / total : 0;
  const warnings = [];
  if (shares.footage + shares.stillMotion < Number(targets.minimumRealVisualShare ?? 0.60)) warnings.push("real footage and reviewed stills are below the configured minimum");
  if (shares.footage < Number(targets.minimumMovingFootageShare ?? 0.20)) warnings.push("moving footage is below the configured minimum share");
  if (shares.designed > Number(targets.maximumDesignedShare ?? 0.30)) warnings.push("designed-only allocations exceed the configured maximum");
  if (shares.generated > Number(targets.maximumGeneratedShare ?? 0.05)) warnings.push("generated allocations exceed the configured maximum");
  const causes = [
    [counts.designedTreatment, "storyboard design treatments, including cards with a reviewed still"],
    [counts.generated, "generated residuals after current real-source coverage"],
    [counts.held, "current review or sourcing gaps held without a passing real visual"],
  ].sort((a, b) => b[0] - a[0]);
  return {total, counts, shares, targets, warnings, status: warnings.length ? "warning" : "within-targets", dominantCause: causes[0]?.[0] ? causes[0][1] : "no dominant cause"};
}
