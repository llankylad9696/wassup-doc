// Pure treatment selection. This module consumes already-authored beat/evidence/media
// facts plus the locked adaptive contract; it never calls providers or invents display values.
import fs from "node:fs";
import path from "node:path";
import { auditTreatmentCandidate, leastRecentlyUsedFamily, treatmentFamily } from "./adaptive_contract.mjs";
import { resolveCurrentAdaptiveContract } from "./creative_director.mjs";
import { normalizeSectionName } from "./section_boundaries.mjs";
import { sceneVarietyScore } from "./scene_router.mjs";

const text = value => String(value ?? "").trim();
const lower = value => text(value).toLowerCase();
const list = value => Array.isArray(value) ? value : [];
const object = value => value && typeof value === "object" && !Array.isArray(value) ? value : null;
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const unique = values => [...new Set(values.map(text).filter(Boolean))];
const finite = value => typeof value === "number" && Number.isFinite(value);
const normalizeId = value => lower(value).replace(/\s+/g, "-");
const METRIC_IMPERIAL_PAIRS = new Map([["m", ["ft", 3.280839895]], ["meter", ["ft", 3.280839895]], ["metre", ["ft", 3.280839895]], ["ft", ["m", 0.3048]], ["foot", ["m", 0.3048]], ["feet", ["m", 0.3048]], ["km", ["mi", 0.621371192]], ["kilometer", ["mi", 0.621371192]], ["kilometre", ["mi", 0.621371192]], ["mi", ["km", 1.609344]], ["mile", ["km", 1.609344]], ["miles", ["km", 1.609344]]]);
const ARCHIVAL_PROVIDERS = new Set(["nara", "loc", "loc-labs", "usbr", "haer-loc", "nps", "internet-archive", "commons-agency"]);
const HEAVY_TREATMENTS = new Set([
  "chart", "comparison", "diagram", "map-locator", "map-route", "map-choropleth",
  "globe-corridor", "tracked-annotation", "object-3d",
]);
const isHeavyTreatment = id => HEAVY_TREATMENTS.has(normalizeId(id)) ||
  (normalizeId(id).startsWith("catalog:") && /(?:chart|comparison|diagram|map|globe|3d|before-after)/i.test(normalizeId(id)));

function registryRows(registry) {
  return list(registry?.treatments).filter(row => object(row) && text(row.id));
}

function treatmentConfig(strategy, registry = {}) {
  const config = object(strategy?.treatments) || {};
  const enabled = config.enabledTreatments ?? config.enabled ?? strategy?.treatmentIds;
  const allow = config.allow ?? config.allowlist ?? config.allowedTreatments;
  const deny = config.deny ?? config.denylist ?? config.disabledTreatments ?? config.deniedTreatments;
  const preference = config.preference ?? config.preferred ?? config.preferenceOrder ?? [];
  const aliases = object(registry?.aliases) || {};
  const canonical = value => normalizeId(aliases[normalizeId(value)] || value);
  const asIds = value => Array.isArray(value) ? new Set(value.map(canonical).filter(Boolean)) : null;
  return {
    enabled: asIds(enabled),
    allow: asIds(allow),
    deny: asIds(deny) || new Set(),
    preference: Array.isArray(preference) ? preference.map(canonical).filter(Boolean) : [],
    pacing: object(config.pacing) || {},
  };
}

function isEnabled(row, config) {
  const id = normalizeId(row.id);
  if (config.deny.has(id)) return false;
  if (config.enabled && !config.enabled.has(id)) return false;
  if (config.allow && !config.allow.has(id)) return false;
  return config.enabled ? true : row.enabledByDefault === true;
}

function textSignals(beat) {
  const evidence = list(beat?.evidenceRows ?? beat?.s06EvidenceRows ?? beat?.evidence ?? beat?.sources);
  const entities = list(beat?.entityTypes ?? beat?.entities).map(row => typeof row === "string" ? row : row?.type || row?.entityType || row?.kind);
  const assignment = beat?.assignment ?? beat?.assignedMedia ?? beat?.reviewedAssignment ?? {};
  return unique([
    beat?.function, beat?.intent, beat?.beatIntent, beat?.visualIntent, beat?.visual_intent,
    beat?.narration, beat?.cue, beat?.narrativeContext, beat?.productionClass,
    beat?.mediaClass, beat?.mediaType, beat?.assetClass, ...entities,
    beat?.comparisonScope, beat?.comparisonVariant, beat?.thenVsNowComparisonVariant,
    assignment?.mediaClass, assignment?.mediaType, assignment?.assetClass,
  ]).join(" ").toLowerCase();
}

function evidenceRows(beat) {
  return list(beat?.evidenceRows ?? beat?.s06EvidenceRows ?? beat?.evidence ?? beat?.sources).filter(object);
}

function mediaCandidates(beat) {
  const assignment = beat?.assignment ?? beat?.assignedMedia ?? beat?.reviewedAssignment;
  const rows = [
    ...(list(beat?.reviewedMediaCandidates)),
    ...(list(beat?.mediaCandidates)),
    ...(list(beat?.candidates)),
    ...(assignment ? [assignment] : []),
  ];
  return rows.filter(object);
}

function sourceName(row) {
  return text(row?.source || row?.sourceName || row?.name || row?.title || row?.publisher || row?.id);
}

function coordinatesOf(beat) {
  const geo = beat?.coordinates ?? beat?.geodata?.coordinates ?? beat?.geodata?.points ?? beat?.geodataBinding?.coordinates ?? beat?.geodataBinding?.points ?? beat?.geodata ?? beat?.geodataBinding ?? beat?.location;
  if (Array.isArray(geo)) return geo;
  if (Array.isArray(geo?.coordinates)) return geo.coordinates;
  if (Array.isArray(geo?.points)) return geo.points;
  if (geo && finite(Number(geo.lat)) && finite(Number(geo.lon))) return [{ lat: Number(geo.lat), lon: Number(geo.lon) }];
  if (geo && finite(Number(geo.latitude)) && finite(Number(geo.longitude))) return [{ lat: Number(geo.latitude), lon: Number(geo.longitude) }];
  return [];
}

function normalizedCoordinate(row) {
  if (Array.isArray(row) && row.length >= 2 && row.every(value => finite(Number(value)))) return [Number(row[0]), Number(row[1])];
  if (object(row) && finite(Number(row.lat)) && finite(Number(row.lon))) return [Number(row.lon), Number(row.lat)];
  if (object(row) && finite(Number(row.latitude)) && finite(Number(row.longitude))) return [Number(row.longitude), Number(row.latitude)];
  return null;
}

function normalizedCoordinates(beat) {
  return coordinatesOf(beat).map(normalizedCoordinate).filter(Boolean);
}

function numericRows(beat) {
  const explicit = list(beat?.dataSeries ?? beat?.series ?? beat?.numericSeries ?? beat?.values);
  const rows = explicit.length ? explicit : evidenceRows(beat);
  return rows.map((row, index) => {
    if (typeof row === "number" && Number.isFinite(row)) return { label: `Value ${index + 1}`, value: row };
    const value = row?.value ?? row?.amount ?? row?.number ?? row?.share ?? row?.percentage;
    if (!finite(Number(value))) return null;
    return {
      ...(text(row?.label || row?.name || row?.title) ? { label: text(row.label || row.name || row.title) } : {}),
      value: Number(value),
      ...(text(row?.unit) ? { unit: text(row.unit) } : {}),
      ...(sourceName(row) ? { source: sourceName(row) } : {}),
    };
  }).filter(Boolean);
}

function damAnchorSchematic(beat) {
  const row = object(beat?.anchorSchematic) || object(beat?.treatmentPlanner?.anchorSchematic);
  if (!row || !text(row.anchorId)) return null;
  const damHeight = object(row.damHeight || beat?.damHeight), waterLevel = object(row.waterLevel || beat?.waterLevel);
  const valid = measurement => measurement && finite(Number(measurement.value)) && Number(measurement.value) > 0 &&
    text(measurement.unit) && text(measurement.source).length >= 3;
  if (!valid(damHeight) || !valid(waterLevel)) return null;
  const heightUnit = lower(damHeight.unit).replace(/\s+/g, "");
  const waterUnit = lower(waterLevel.unit).replace(/\s+/g, "");
  const factorToMetres = unit => ({m:1,meter:1,metre:1,ft:0.3048,foot:0.3048,feet:0.3048,km:1000,kilometer:1000,kilometre:1000,mi:1609.344,mile:1609.344,miles:1609.344})[unit] || null;
  const heightFactor = factorToMetres(heightUnit), waterFactor = factorToMetres(waterUnit);
  if (!heightFactor || !waterFactor || Number(waterLevel.value) * waterFactor > Number(damHeight.value) * heightFactor) return null;
  return {anchorId:text(row.anchorId),damHeight:clone(damHeight),waterLevel:clone(waterLevel),...(text(row.title)?{title:text(row.title)}:{})};
}

function documentHighlightIntent(beat, signals = textSignals(beat)) {
  const kind = lower(beat?.mediaType || beat?.assetClass || beat?.assignment?.mediaType || beat?.assignment?.assetClass);
  const document = kind === "document" || kind.includes("document") || lower(beat?.productionClass).includes("source-document");
  return document && Boolean(reviewGrounding(beat)) && (beat?.highlightPrimaryDocuments === true ||
    containsAny(signals, ["document highlight", "primary document highlight", "highlight primary document", "highlighted document"]));
}

function publicDomainArchiveStill(beat) {
  return mediaCandidates(beat).some(row => {
    const kind = lower(row.mediaType || row.assetClass || row.mediaClass);
    const provider = lower(row.provider || row.providerId || row.sourceProvider || row.source);
    const rights = lower(row.rightsBasis || row.rightsVerdict || row.license || row.licenseName || row.licenseNormalized);
    const publicDomain = rights.includes("public domain") || rights.includes("public-domain") || rights === "pd" || rights.includes("cc0");
    return ["image", "still", "photo", "document"].includes(kind) && ARCHIVAL_PROVIDERS.has(provider) && publicDomain;
  });
}

function claimSources(beat) {
  return evidenceRows(beat).map(row => ({
    ...(text(row?.claimText || row?.claim || row?.text) ? { claimText: text(row.claimText || row.claim || row.text) } : {}),
    ...(sourceName(row) ? { source: sourceName(row) } : {}),
    ...(text(row?.url) ? { url: text(row.url) } : {}),
  })).filter(row => row.claimText || row.source);
}

function reviewGrounding(beat) {
  const assignment = beat?.assignment ?? beat?.assignedMedia ?? beat?.reviewedAssignment ?? {};
  const candidates = mediaCandidates(beat);
  const rows = [
    beat?.reviewGrounding, beat?.grounding, beat?.targetBox, assignment?.reviewGrounding,
    assignment?.grounding, assignment?.targetBox,
    ...candidates.flatMap(row => [row.reviewGrounding, row.grounding, row.targetBox, row.mustShow]),
  ];
  const boxes = rows.flatMap(value => Array.isArray(value) ? value : [value]).filter(object).map(value => value.box || value.bbox || value.target || value).find(value =>
    object(value) && ["x", "y", "w", "h"].every(key => finite(Number(value[key]))) && Number(value.w) > 0 && Number(value.h) > 0,
  );
  return boxes ? { x: Number(boxes.x), y: Number(boxes.y), w: Number(boxes.w), h: Number(boxes.h) } : null;
}

function hasVideo(beat) {
  const assignment = beat?.assignment ?? beat?.assignedMedia ?? {};
  return lower(beat?.mediaType || beat?.assetClass || assignment?.mediaType || assignment?.assetClass) === "video" ||
    mediaCandidates(beat).some(row => lower(row.mediaType || row.assetClass || row.mediaClass) === "video");
}

function hasStill(beat) {
  const assignment = beat?.assignment ?? beat?.assignedMedia ?? {};
  const kind = lower(beat?.mediaType || beat?.assetClass || assignment?.mediaType || assignment?.assetClass);
  return ["image", "still", "photo", "document"].includes(kind) || mediaCandidates(beat).some(row => ["image", "still", "photo", "document"].includes(lower(row.mediaType || row.assetClass || row.mediaClass)));
}

function modelBinding(beat) {
  const model = beat?.modelAsset ?? beat?.registeredModel ?? beat?.model3d ?? beat?.model;
  if (!object(model)) return null;
  const rights = lower(model.rights || model.license || model.rightsStatus);
  const approvedRights = rights.includes("cc0") || rights.includes("public-domain") || rights.includes("public domain") || rights === "pd";
  const attested = model.reviewAttestation || model.attestation || model.contactSheetAttestation ||
    model.reviewAttestationFile || model.attestationFile || model.reviewed === true;
  return approvedRights && attested ? model : null;
}

function hasGeoBundle(beat) {
  const value = beat?.geodataBinding ?? beat?.geodata ?? beat?.tileBundle;
  return Boolean(object(value) && (value.bundleFile || value.tileBundleFile || value.file || value.path));
}

function hasClaim(beat) {
  return claimSources(beat).some(row => row.claimText) || Boolean(text(beat?.claim || beat?.claimText));
}

function hasTruthfulMedia(beat) {
  return mediaCandidates(beat).some(row => text(row.file || row.path || row.url) && (row.reviewed === true || row.reviewStatus === "approved" || row.reviewOutcome === "accepted" || row.selectionState === "FINAL_SELECTED" || row.assigned === true));
}

function containsAny(signals, values) {
  return values.some(value => signals.includes(value));
}

function skeleton(id, beat) {
  const signals = textSignals(beat);
  const rows = evidenceRows(beat);
  const sources = claimSources(beat);
  const coords = normalizedCoordinates(beat);
  const numbers = numericRows(beat);
  const grounding = reviewGrounding(beat);
  const media = mediaCandidates(beat);
  const geo = beat?.geodataBinding ?? beat?.geodata ?? beat?.tileBundle;
  const model = modelBinding(beat);
  if (id === "map-route" || id === "map-locator" || id === "map-choropleth" || id === "globe-corridor") {
    return {
      ...(text(beat?.title) ? { title: text(beat.title) } : {}),
      coordinates: clone(coords),
      ...(object(geo) && text(geo.bundleFile || geo.tileBundleFile || geo.file || geo.path) ? { geodataBinding: clone(geo) } : {}),
      ...(sources[0]?.source ? { source: sources[0].source } : {}),
    };
  }
  if (id === "chart") return {
    ...(text(beat?.title) ? { title: text(beat.title) } : {}),
    series: clone(numbers),
    ...(sources[0]?.source ? { source: sources[0].source } : {}),
    ...(text(beat?.sourceLine || sources[0]?.claimText) ? { sourceLine: text(beat.sourceLine || sources[0]?.claimText) } : {}),
  };
  if (id === "stat-callout") {
    const value = numbers[0];
    const paired = value && (beat?.metricImperialBadges === true || beat?.dualUnits === true) ? METRIC_IMPERIAL_PAIRS.get(lower(value.unit).replace(/\s+/g, "")) : null;
    return { variant: "number", ...(value ? { value: value.value, ...(value.unit ? { unit: value.unit } : {}) } : {}),
      ...(paired ? {secondaryValue:Number((value.value * paired[1]).toFixed(2)),secondaryUnit:paired[0]} : {}),
      ...(value?.source ? { source: value.source } : {}) };
  }
  if (id === "comparison") {
    const items = list(beat?.comparisonItems ?? beat?.items).map(row => ({
      ...(text(row?.label || row?.name || row?.title) ? { label: text(row.label || row.name || row.title) } : {}),
      ...(text(row?.file || row?.media?.file) ? { media: text(row.file || row.media.file) } : {}),
    })).filter(row => row.label && row.media);
    const thenNow = containsAny(signals, ["then-vs-now", "then vs now", "before-after", "before after"]);
    return { variant: text(beat?.comparisonVariant) || (thenNow ? text(beat?.thenVsNowComparisonVariant) || "grid" : "split"), items: clone(items) };
  }
  if (id === "diagram" && damAnchorSchematic(beat)) {
    const anchor = damAnchorSchematic(beat);
    return {variant:"cross-section",anchorId:anchor.anchorId,title:anchor.title||text(beat.title)||"Dam water level",damHeight:anchor.damHeight,waterLevel:anchor.waterLevel};
  }
  if (id === "diagram") return {
    variant: containsAny(signals, ["timeline", "chronology", "history"]) ? "timeline" : containsAny(signals, ["depth", "ocean", "deep"]) ? "depth-scale" : "scale-ladder",
    ...(text(beat?.unit) ? { unit: text(beat.unit) } : {}),
    items: clone(numbers.length ? numbers : rows),
  };
  if (id === "tracked-annotation") return {
    ...(grounding ? { initialBox: grounding } : {}),
    ...(text(beat?.annotationLabel || beat?.label) ? { label: text(beat.annotationLabel || beat.label) } : {}),
  };
  if (id === "object-3d") return {
    ...(model ? { modelFile: model.file || model.path, modelSha256: model.sha256 || model.fileSha256 } : {}),
    ...(model?.environmentFile ? { environmentFile: model.environmentFile } : {}),
    ...(model?.contactSheetFile || model?.contactSheet || model?.reviewArtifact?.file ? { contactSheetFile: model.contactSheetFile || model.contactSheet || model.reviewArtifact.file } : {}),
    ...(model?.contactSheetSha256 || model?.contactSheetHash || model?.reviewArtifactSha256 || model?.reviewArtifact?.sha256 ? { contactSheetSha256: model.contactSheetSha256 || model.contactSheetHash || model.reviewArtifactSha256 || model.reviewArtifact.sha256 } : {}),
    ...(model?.reviewAttestation ? { reviewAttestation: clone(model.reviewAttestation) } : {}),
    ...(model?.reviewAttestationFile || model?.attestationFile ? { reviewAttestationFile: model.reviewAttestationFile || model.attestationFile } : {}),
  };
  if (id === "evidence-card") return {
    ...(text(beat?.claimText || beat?.claim) ? { claimText: text(beat.claimText || beat.claim) } : sources[0]?.claimText ? { claimText: sources[0].claimText } : {}),
    ...(sources[0] ? { source: clone(sources[0]) } : {}),
  };
  if (id === "callout") return grounding ? { variant: "highlight", target: grounding, ...(documentHighlightIntent(beat, signals) ? {label:text(beat?.documentHighlightLabel)||"Primary source detail"} : {}) } : {};
  if (id === "still-motion") return { ...(text(beat?.motionTreatment) ? { motionTreatment: text(beat.motionTreatment) } : {}),
    ...(publicDomainArchiveStill(beat) && ["default","dark-archive"].includes(text(beat.archivalPhotoFrameStyle)) ? {frameStyle:text(beat.archivalPhotoFrameStyle)} : {}) };
  return {};
}

function reasonFor(id, beat) {
  const signals = textSignals(beat);
  if (id === "map-route") return "A sourced route/geography intent has multiple bound coordinates and a reviewed geodata bundle.";
  if (id === "map-locator") return "A sourced place/region intent has a bound coordinate and reviewed geodata bundle.";
  if (id === "map-choropleth") return "A sourced spread/region comparison has bound geographic data.";
  if (id === "globe-corridor") return "A sourced global corridor claim has multiple bound coordinates and an approved geodata bundle.";
  if (id === "chart") return "Sourced numeric series or shares are available; values are copied from evidence rows only.";
  if (id === "stat-callout") return "A sourced numeric value is available for a compact callout.";
  if (id === "comparison") return "Two or more reviewed media items are assigned for an A-vs-B or ranking beat.";
  if (id === "diagram") return `A sourced ${containsAny(signals, ["timeline", "chronology", "history"]) ? "timeline" : containsAny(signals, ["depth", "scale", "size"]) ? "scale/depth" : "diagram"} claim is available.`;
  if (id === "tracked-annotation") return "Assigned action video has independently reviewed target grounding for the annotated subject.";
  if (id === "object-3d") return "A registered CC0/public-domain model and review attestation are bound to the physical-object beat.";
  if (id === "evidence-card") return "The claim is sourced but no truthful reviewed media is available; preserve the claim as an attributable evidence card.";
  if (id === "still-motion") return "A reviewed still is available; restrained motion is the truthful default treatment.";
  if (id === "video") return "Assigned reviewed action video is available without an additional overlay treatment.";
  return "Treatment is enabled and matches the beat's authored intent.";
}

function requirement(beat) {
  const signals = textSignals(beat);
  const rows = evidenceRows(beat);
  const numbers = numericRows(beat);
  const coords = normalizedCoordinates(beat);
  const grounding = reviewGrounding(beat);
  const damAnchor = damAnchorSchematic(beat);
  const documentHighlight = documentHighlightIntent(beat, signals);
  const hasRoute = containsAny(signals, ["route", "journey", "movement", "travel", "corridor", "geography", "geographic", "location", "place", "region"]);
  const hasSpread = containsAny(signals, ["spread", "choropleth", "regional comparison", "region comparison"]);
  const hasNumericSeries = numbers.length >= 2 && (containsAny(signals, ["series", "share", "shares", "percentage", "percent", "numeric", "data", "trend", "statistics", "statistic", "chart", "graph"]) || rows.length >= 2);
  const hasNumber = numbers.length >= 1 && containsAny(signals, ["number", "numeric", "stat", "date", "rank", "ranking", "percent", "percentage", "share", "price", "count", "value"]);
  const hasComparison = containsAny(signals, ["a vs b", "a-vs-b", "versus", "comparison", "compare", "ranking", "rank", "before-after", "before after"]) || list(beat?.comparisonItems ?? beat?.items).length >= 2;
  const hasDiagram = containsAny(signals, ["scale", "depth", "timeline", "chronology", "cross-section", "size comparison", "size-comparison", "diagram"]);
  const physicalObject = containsAny(signals, ["physical object", "object", "artifact", "model", "3d", "three-dimensional"]);
  const action = containsAny(signals, ["moving subject", "track", "tracking", "action", "motion", "moving"]);
  const stillAvailable = hasStill(beat) && mediaCandidates(beat).some(row =>
    text(row.file || row.path || row.url) && (row.reviewed === true || row.reviewStatus === "approved" || row.reviewOutcome === "accepted" || row.selectionState === "FINAL_SELECTED" || row.assigned === true),
  );
  return {
    "map-route": hasRoute && coords.length >= 2 && hasGeoBundle(beat),
    "map-locator": hasRoute && coords.length >= 1 && hasGeoBundle(beat),
    "map-choropleth": hasSpread && hasGeoBundle(beat),
    "globe-corridor": (containsAny(signals, ["global scale", "global", "globe", "corridor"]) || (hasRoute && coords.length >= 2)) && hasGeoBundle(beat),
    chart: hasNumericSeries,
    "stat-callout": hasNumber,
    comparison: hasComparison && Math.max(
      mediaCandidates(beat).filter(row => text(row.file || row.path || row.url)).length,
      list(beat?.comparisonItems ?? beat?.items).filter(row => text(row.file || row.path || row.url || row.media?.file || row.media)).length,
    ) >= 2,
    diagram: Boolean(damAnchor) || hasDiagram && (numbers.length > 0 || rows.length > 0),
    "tracked-annotation": action && hasVideo(beat) && Boolean(grounding),
    "object-3d": physicalObject && Boolean(modelBinding(beat)),
    "evidence-card": hasClaim(beat) && !hasTruthfulMedia(beat),
    "still-motion": stillAvailable,
    video: hasVideo(beat),
    "designed-scene": Boolean(beat?.designedScene === true || lower(beat?.productionClass) === "designed-takeover"),
    callout: Boolean(grounding) && (documentHighlight || containsAny(signals, ["callout", "annotation", "pointer", "stat", "date"])),
  };
}

function matchesServes(row, beat, id) {
  const signals = textSignals(beat);
  const servedTokens = list(row.serves).map(lower);
  if (id === "still-motion") return (hasStill(beat) || ["image", "still", "photo", "document"].includes(lower(beat?.mediaType || beat?.assetClass))) && servedTokens.some(token => token && signals.includes(token));
  if (id === "video") return (hasVideo(beat) || lower(beat?.mediaType || beat?.assetClass) === "video") && servedTokens.some(token => token && signals.includes(token));
  if (id === "callout" && documentHighlightIntent(beat, signals) && servedTokens.includes("document-highlight")) return true;
  const semantic = {
    chart: ["chart", "data", "comparison", "ranking"],
    "stat-callout": ["stat", "number", "date", "rank", "verdict"],
    comparison: ["comparison", "ranking", "before-after", "product-grid", "split-screen"],
    diagram: ["diagram", "timeline", "scale", "size-comparison", "cross-section"],
    "tracked-annotation": ["tracked-annotation", "moving-subject"],
    "object-3d": ["object-3d", "physical-object", "model"],
    "map-locator": ["map", "location", "region"],
    "map-route": ["route", "movement", "geography"],
    "map-choropleth": ["choropleth", "spread", "region-comparison"],
    "globe-corridor": ["global-scale", "corridor", "globe"],
    "evidence-card": ["evidence", "claim", "proof", "source-document", "product-proof", "evidence-card"],
    callout: ["callout", "annotation", "pointer", "stat", "date"],
  };
  return servedTokens.some(token => token && signals.includes(token)) || (semantic[id] || []).some(token => servedTokens.includes(token));
}

function pacingFor(strategy, look, adaptiveContract = null, beat = {}, options = {}) {
  const config = treatmentConfig(strategy);
  const band = list(look?.aslTargetBand ?? strategy?.lookProfile?.aslTargetBand);
  const maxAsl = Number(band[1]);
  const derived = Number.isFinite(maxAsl) && maxAsl > 0 ? Math.max(2, Math.ceil(maxAsl)) : 3;
  const section = normalizeSectionName(beat.sectionName || beat.section) || "body";
  const adaptive = adaptiveContract?.values?.sections?.[section]?.variety;
  const maxConsecutiveHeavy = Number(options.maxConsecutiveHeavy ?? config.pacing.maxConsecutiveHeavy ?? strategy?.pacing?.maxConsecutiveHeavy ?? 2);
  const maxHeavyPerMinute = Number(adaptive?.heavyTreatmentsPerMinute ?? config.pacing.maxHeavyPerMinute ?? config.pacing.heavyPerMinute ?? strategy?.pacing?.maxHeavyPerMinute ?? derived);
  return {
    maxConsecutiveHeavy: Number.isInteger(maxConsecutiveHeavy) && maxConsecutiveHeavy > 0 ? maxConsecutiveHeavy : 2,
    maxHeavyPerMinute: Number.isFinite(maxHeavyPerMinute) && maxHeavyPerMinute > 0 ? maxHeavyPerMinute : derived,
  };
}

function historyRows(options, beat) {
  return list(options?.history ?? options?.previousBeats ?? beat?.previousBeats ?? beat?.treatmentHistory).filter(object);
}

export function treatmentHistoryBeforeAllocation(allocations = [], current = {}) {
  const currentStart = Number(current?.timelineStartSec ?? current?.startSec ?? 0);
  const currentId = String(current?.allocationId || current?.beatId || current?.name || "");
  const prior = list(allocations).filter(object)
    .filter(row => row.lane === "visual-primary")
    .filter(row => {
      const start = Number(row.timelineStartSec ?? row.startSec ?? 0);
      const id = String(row.allocationId || row.beatId || row.name || "");
      return start < currentStart || (start === currentStart && id.localeCompare(currentId) < 0);
    })
    .sort((a, b) => Number(a.timelineStartSec ?? a.startSec ?? 0) - Number(b.timelineStartSec ?? b.startSec ?? 0)
      || String(a.allocationId || a.beatId || a.name || "").localeCompare(String(b.allocationId || b.beatId || b.name || "")));
  const byAllocation = new Map();
  for (const row of prior) {
    const allocationId = String(row.allocationId || row.beatId || row.name || "");
    const rows = byAllocation.get(allocationId) || [];
    rows.push(row);
    byAllocation.set(allocationId, rows);
  }
  return [...byAllocation.values()].map(rows => {
    const active = rows.filter(row => row.assignmentResolution || ["designed-selected", "generated-selected"].includes(row.outcome));
    const selected = active.at(-1) || rows.find(row => row.outcome === "selected")
      || rows.find(row => row.outcome === "documented-miss") || rows[0];
    return {...selected,
      treatmentId: selected.assignmentResolution === "evidence-card" || selected.treatmentId === "evidence-card"
        ? "evidence-card" : selected.treatmentId || null,
    };
  }).sort((a, b) => Number(a.timelineStartSec ?? a.startSec ?? 0) - Number(b.timelineStartSec ?? b.startSec ?? 0)
    || String(a.allocationId || a.beatId || a.name || "").localeCompare(String(b.allocationId || b.beatId || b.name || "")));
}

/**
 * Build a fallback-only view of a beat after its selected media missed review.  The source
 * plan's mediaType and treatment fields describe the failed rung; carrying them into the next
 * rung can make an unreviewed video look like an assigned video treatment.
 */
export function treatmentFallbackContext(beat = {}) {
  const fallback = {
    ...beat,
    assignment: {},
    assignedMedia: {},
    reviewedAssignment: {},
    reviewedMediaCandidates: [],
    mediaCandidates: [],
    candidates: [],
  };
  for (const key of [
    "mediaType", "assetClass", "mediaClass", "treatmentId", "treatmentParams", "rung", "tier", "outcome",
    "candidateId", "candidateSha256", "selectedCandidateId", "selectionState", "assignmentResolution",
  ]) delete fallback[key];
  return fallback;
}

function pacingBlocked(id, options, beat, adaptiveContract = null) {
  const pacing = pacingFor(options?.strategy, options?.look, adaptiveContract, beat, options);
  const history = historyRows(options, beat);
  const priorIds = history.map(row => row.treatmentId || row.selected?.treatmentId || row.media?.treatmentId).map(normalizeId);
  if ((options?.noConsecutiveSameTreatment === true || options?.engineWideFillPriority === true) && priorIds.at(-1) === normalizeId(id))
    return `variety: ${id} cannot repeat on adjacent beats`;
  if (!isHeavyTreatment(id)) return null;
  let heavyRun = 0;
  for (let i = priorIds.length - 1; i >= 0 && isHeavyTreatment(priorIds[i]); i -= 1) heavyRun += 1;
  if (heavyRun >= pacing.maxConsecutiveHeavy) return `pacing: ${id} would exceed the ${pacing.maxConsecutiveHeavy}-beat consecutive heavy-treatment cap`;
  if (!adaptiveContract) {
    // The hard cap above applies to the whole heavy-treatment family even before an adaptive
    // contract exists; an adaptive contract may tighten it but cannot turn the cap off.
  }
  const start = Number(beat?.timelineStartSec ?? beat?.startSec);
  const minute = Number.isFinite(start) ? Math.floor(start / 60) : null;
  if (minute !== null) {
    const count = history.filter(row => {
      const rowStart = Number(row.timelineStartSec ?? row.startSec);
      return Number.isFinite(rowStart) && Math.floor(rowStart / 60) === minute && isHeavyTreatment(row.treatmentId || row.selected?.treatmentId || row.media?.treatmentId);
    }).length;
    const discreteCap = Math.floor(pacing.maxHeavyPerMinute + 1e-9);
    if (count >= discreteCap) return `pacing: minute ${minute + 1} already contains ${count} heavy treatments (cap ${pacing.maxHeavyPerMinute})`;
  }
  return null;
}

function orderedIds(rows, config) {
  const preferred = config.preference;
  const priority = [
    "map-route", "map-locator", "map-choropleth", "globe-corridor", "chart", "stat-callout",
    "comparison", "diagram", "tracked-annotation", "object-3d", "callout", "video", "still-motion", "designed-scene", "evidence-card",
  ];
  const rank = new Map(preferred.map((id, index) => [id, index]));
  return [...new Set(rows.map(row => normalizeId(row.id)))].sort((a, b) => {
    const pa = rank.has(a) ? rank.get(a) : preferred.length + priority.indexOf(a);
    const pb = rank.has(b) ? rank.get(b) : preferred.length + priority.indexOf(b);
    return pa - pb || a.localeCompare(b);
  });
}

/**
 * Resolve one beat into a truthful treatment ladder.
 * The returned `ladder` contains eligible candidates in priority order. `treatmentLadder`
 * contains the full decision ledger suitable for S22 evidence and later render review.
 */
// Without a persisted creative lock there is no adaptive contract to apply (as before W196).
function currentAdaptiveContractIfLocked(root) {
  return fs.existsSync(path.join(root, "build", "creative_contract.json")) ? resolveCurrentAdaptiveContract(root) : null;
}

export function planTreatment(beat = {}, options = {}) {
  const strategy = options.strategy || beat.strategy || {};
  const adaptiveContract = options.adaptiveContract || currentAdaptiveContractIfLocked(options.root || process.cwd());
  const registry = options.registry || {};
  const config = treatmentConfig(strategy, registry);
  const rowsById = new Map(registryRows(registry).map(row => [normalizeId(row.id), row]));
  if (options.engineWideFillPriority === true) {
    config.enabled = new Set([...rowsById.keys()]);
    config.allow = null;
    config.deny = new Set();
  }
  const requirements = requirement(beat);
  const ids = orderedIds(registryRows(registry), config);
  const decisions = [];
  const eligible = [];
  const findings = [];
  for (const id of ids) {
    const row = rowsById.get(id);
    if (!row) continue;
    let reason = null;
    if (options.engineWideFillPriority === true && /(?:atmosphere|grain|vignette|warm-grain|overlay|look-layer|cut-the-curve|match-cut|directional-wipe|fade-through)/i.test(id)) reason = "atmosphere/look layer or transition; overlay-only and cannot fill a beat";
    else if (!isEnabled(row, config)) reason = "domain strategy does not allow this treatment";
    else if (!matchesServes(row, beat, id)) reason = "registry serves does not match the beat intent/media class";
    else if (!requirements[id] && options.catalogBindings?.[id]?.fixtureStatus !== "passed") reason = `required data or verified catalog binding is unavailable for ${id}`;
    else if (!requirements[id] && options.catalogBindings?.[id]?.fixtureStatus === "passed" && !options.catalogBindings[id].installedFiles?.length) reason = `verified catalog binding has no installed renderer files for ${id}`;
    else {
      const familyFindings = auditTreatmentCandidate({ treatmentId: id, beat, history: historyRows(options, beat), adaptiveContract, durationSec: options.durationSec });
      const blocked = familyFindings[0] || null;
      if (blocked) {
        reason = `${blocked.code}: ${blocked.message}`;
        findings.push({ ...blocked, treatmentId: id, beatId: beat.id || null });
      } else reason = pacingBlocked(id, options, beat, adaptiveContract);
    }
    const catalogBinding = options.catalogBindings?.[id];
    const params = reason ? {} : (requirements[id] ? skeleton(id, beat) : {catalogItemId: id, catalogVersion: catalogBinding.version, installedFiles: clone(catalogBinding.installedFiles)});
    const decision = { treatmentId: id, status: "ineligible", reason: reason || "eligible fallback rung retained below the selected treatment", ...(reason ? {} : { params, rationale: reasonFor(id, beat) }) };
    decisions.push(decision);
    if (!reason) eligible.push({ treatmentId: id, params, rationale: reasonFor(id, beat), heavy: isHeavyTreatment(id), costClass: row.costClass || null, qaProfileId: row.qaProfile || null, contentMatchScore: requirements[id] ? 1 : 0 });
  }
  const catalogCandidates = [];
  for (const item of Array.isArray(options.catalogIndex?.items) ? options.catalogIndex.items : []) {
    const id = normalizeId(item.id);
    if (!id) continue;
    const binding = options.catalogBindings?.[id] || {};
    const rowText = lower([item.id, item.title, item.description, ...(item.tags || []), ...(Array.isArray(item.category) ? item.category : item.category ? [item.category] : [])].join(" "));
    const signals = textSignals(beat);
    const contentMatch = rowText.split(/[^a-z0-9]+/).filter(token => token.length >= 4 && signals.includes(token));
    const ready = item.tier === "integrated" || (binding.tier === "catalog" && binding.fixtureStatus === "passed" && binding.version === item.version && Array.isArray(binding.installedFiles) && binding.installedFiles.length > 0);
    const fillCandidate = ready && contentMatch.length > 0 && !/(?:grain|vignette|warm-grain|overlay|look-layer|texture|transition|wipe|match-cut|cut-the-curve)/i.test(id);
    const catalogCandidate = {treatmentId: `catalog:${id}`, catalogId: id, tier: item.tier, eligible: fillCandidate,
      contentMatchScore: unique(contentMatch).length / Math.max(1, new Set(rowText.split(/[^a-z0-9]+/).filter(token => token.length >= 4)).size),
      reason: fillCandidate ? "fresh registry item matches the beat and has a usable binding" : ready ? "registry item does not match the beat content or is an overlay/transition" : "fresh registry item requires a verified fixture binding", contentMatchTokens: unique(contentMatch)};
    catalogCandidates.push(catalogCandidate);
    if (options.fillFallbackOnly === true && fillCandidate && item.tier === "catalog") {
      const block = pacingBlocked(catalogCandidate.treatmentId, options, beat, adaptiveContract);
      if (block) continue;
      eligible.push({
        treatmentId: catalogCandidate.treatmentId,
        params: {catalogItemId: id, catalogItem: {id, version: item.version, tier: "catalog", slots: clone(binding.slotContract?.slots || {}), fixtureCacheKey: binding.fixtureCacheKey, fixtureStatus: binding.fixtureStatus, installedFiles: clone(binding.installedFiles), brandTokens: clone(binding.brandTokens)}},
        rationale: `Fresh, fixture-verified catalog item ${item.title || id} matches ${unique(contentMatch).join(", ")}.`,
        heavy: isHeavyTreatment(catalogCandidate.treatmentId), costClass: "catalog", qaProfileId: "generic-catalog-v1", contentMatchScore: catalogCandidate.contentMatchScore,
      });
    }
  }
  const sectionName = normalizeSectionName(beat.sectionName || beat.section) || "body";
  const history = historyRows(options, beat);
  const rotation = options.noveltyRotation === true || options.engineWideFillPriority === true || adaptiveContract?.values?.sections?.[sectionName]?.variety?.noveltyRotation;
  const contentTreatments = eligible.filter(row => row.treatmentId !== "evidence-card");
  const rungCandidates = contentTreatments.length ? contentTreatments : eligible;
  const rotated = rotation ? leastRecentlyUsedFamily(rungCandidates, history) : rungCandidates;
  const varietyHistory = history.map(row => ({kindId: row.treatmentId || row.selected?.treatmentId || row.media?.treatmentId, startSec: row.timelineStartSec ?? row.startSec}));
  const scored = rotated.map(row => ({...row, sceneVarietyScore: sceneVarietyScore(row.treatmentId, varietyHistory, {maxConsecutiveSameKind: 1}, Number(beat?.timelineStartSec ?? beat?.startSec ?? 0))}));
  const selected = (rotation ? [...scored].sort((a,b)=>b.contentMatchScore-a.contentMatchScore || b.sceneVarietyScore-a.sceneVarietyScore || a.treatmentId.localeCompare(b.treatmentId))[0] : scored[0]) || null;
  if (selected) {
    for (const decision of decisions) {
      if (decision.treatmentId === selected.treatmentId) {
        decision.status = "selected";
        decision.reason = selected.rationale;
      } else if (decision.status === "eligible") {
        decision.status = "ineligible";
        decision.reason = "eligible fallback rung retained below the selected treatment";
      }
    }
  }
  return {
    selected: selected ? clone(selected) : null,
    treatmentId: selected?.treatmentId || null,
    treatmentParams: selected ? clone(selected.params) : {},
    rationale: selected?.rationale || "No enabled treatment has the data required to represent this beat truthfully.",
    ladder: clone(eligible),
    eligibleLadder: clone(eligible),
    treatmentLadder: clone(decisions),
    decisions: clone(decisions),
    findings: clone(findings),
    catalogCandidates: clone(catalogCandidates),
    pacing: pacingFor(strategy, options.look, adaptiveContract, beat, options),
    adaptiveContractSha256: adaptiveContract?.contractSha256 || null,
    noveltyRotation: selected ? { family: treatmentFamily(selected.treatmentId), selectedTreatmentId: selected.treatmentId } : null,
  };
}

export const resolveTreatmentPlan = planTreatment;
export const planTreatments = planTreatment;
export const treatmentPlanner = planTreatment;
export const planTreatmentLadder = planTreatment;
export const resolveTreatmentLadder = planTreatment;

export function hasTreatmentPlannerSignals(value = {}) {
  return Boolean(value?.treatmentPlanner || value?.plannerSignals || value?.function || value?.intent || value?.entityTypes || value?.evidenceRows || value?.s06EvidenceRows || value?.reviewGrounding || value?.geodataBinding || value?.modelAsset || value?.registeredModel || value?.model3d);
}

export { HEAVY_TREATMENTS };
