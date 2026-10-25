import fs from "node:fs";
import path from "node:path";
import {providerQueryProfile} from "./provider_query_profiles.mjs";

const text = value => String(value ?? "").replace(/[\"'`]/g, " ").replace(/\s+/g, " ").trim();

const ARCHIVE_PROVIDERS = new Set([
  "youtube", "internet-archive", "nara", "loc", "wikimedia", "commons-agency",
  "nasa", "nasa-svs", "europeana", "dpla", "trove", "british-pathe",
]);
export const STOCK_PROVIDERS = new Set(["pexels", "pixabay", "unsplash", "openverse"]);
const BRAND_PROVIDERS = new Set(["logo-dev", "brandfetch"]);
const MODEL3D_PROVIDERS = new Set(["polyhaven"]);
const NASA_INTENT = /\b(?:space|aerospace|rocket|astronaut|satellite|spacecraft|planet|mars|moon|lunar|orbit|launch|telescope|earth observation)\b/i;
// W741 (EP001 2026-10-25): NASA also holds the Earth-observation record (Landsat/ISS views of reservoirs, drought, floods), so an
// aerial or water-level beat may ask NASA (it could for 2 of 379 EP001 beats). Provider gate only: it never makes a beat
// scientific-space, which would reorder every provider for it.
const EARTH_VIEW_INTENT = /\b(?:aerial|from above|bird'?s[- ]eye|drought|reservoir|water levels?|lake levels?|shoreline|landsat|wildfire|flood(?:ing)?|hurricane|glacier|ice sheet)\b/i;
const STOP = new Set(("a an and about after along across are as before behind between but by close cut during for from has have how in into is it its left of on or over return says show that the their them then these this through to under was were which while with where above at" ).split(/\s+/));
const SHOT_NOISE = new Set(("camera reveal reveals pan pans zoom zooms closeup close-up wide shot shots frame frames cut card chapter editorial return pull pulls pulled push pushes tilt tilts dolly wider tighter widen widens establishing overlay overlays cards design designed layout graphic graphics" ).split(/\s+/));
const SCRIPT_NOISE = new Set(("bargain dated contemporary upstream lowered hang hanging signing work works working" ).split(/\s+/));
const ARCHIVE_NOISE = new Set([...STOP, ...SHOT_NOISE, ...("agency archive archival actual clear context contextual documentary editable event footage framing hero image images intent mood narration open period person photograph photographs photo photos place primary source supporting subject truthful use visual" ).split(/\s+/)]);
const STOCK_NOISE = new Set([...STOP, ...ARCHIVE_NOISE, ...SHOT_NOISE, ...SCRIPT_NOISE, ...("dam lake mead hoover black canyon colorado river 1800s 1900s 1930s 1940s 1950s historical historic present day modern june january february march april may july august september october november december" ).split(/\s+/)]);
const ERA = /\b(?:18|19|20)\d{2}s?\b|\b(?:present[- ]day|modern[- ]day|historic(?:al)?|early twentieth century|late nineteenth century)\b/i;

const SMALL_NUMBERS = Object.freeze({zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12, thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19, twenty:20, thirty:30, forty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90});
const ORDINALS = Object.freeze({first:1, second:2, third:3, fourth:4, fifth:5, sixth:6, seventh:7, eighth:8, ninth:9, tenth:10, eleventh:11, twelfth:12, thirteenth:13, fourteenth:14, fifteenth:15, sixteenth:16, seventeenth:17, eighteenth:18, nineteenth:19, twentieth:20, thirtieth:30});
const NUMBER_WORD = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth)(?:[- ](?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|thirties|forties|fifties|sixties|seventies|eighties|nineties))*\b/gi;

export function providerFitsContentClass(providerId, item = {}, {declaredProfile = null} = {}) {
  // W741: the beat's own visual plan (ideal shot, subject, era) is part of its intent; its claims alone never name an aerial view.
  const intent = `${item.visualIntent || ""} ${item.intendedUse || ""} ${item.narrativeContext || ""} ${item.queryContext?.activity || ""} ${item.queryContext?.era || ""} ${item.visualPlan?.idealShot || ""} ${item.visualPlan?.subject || ""} ${item.visualPlan?.era?.label || ""}`;
  const profiles = loadMediaProviderProfiles();
  // W535 DECISIONS: every provider needs its own capability profile - from provider_capabilities.json, or declared by the
  // caller on the provider entry (capabilityProfile). Config wins; neither is a typed failure.
  const profile = profiles[providerId] || declaredProfile;
  if (!profile) { const error = new Error(`provider capability profile is missing: ${providerId}`); error.code = "PROVIDER_CAPABILITY_PROFILE_MISSING"; throw error; }
  if (item.mediaType && Array.isArray(profile.mediaTypes) && !profile.mediaTypes.includes(item.mediaType)) return false;
  if (BRAND_PROVIDERS.has(providerId)) {
    if (providerId === "brandfetch") return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(item.domain || item.brandDomain || "").trim());
    return Boolean(item.brandName || item.domain || item.brandDomain || [item.visualRole, item.mediaType, item.tier, item.assetClass, item.productionClass].some(value => /brand|logo/i.test(String(value || ""))));
  }
  if (providerId === "nasa-3d") return item.mediaType === "model3d" && NASA_INTENT.test(intent);
  if (MODEL3D_PROVIDERS.has(providerId)) return item.mediaType === "model3d" || item.assetClass === "model3d" || /\b(?:hdr[ -]?i|texture|three[ -]?d|3d model|environment map)\b/i.test(intent);
  if (["nasa", "nasa-svs"].includes(providerId) && !NASA_INTENT.test(intent) && !EARTH_VIEW_INTENT.test(intent)) return false;
  const itemClass = contentClassFor(item);
  if (itemClass === "historical") return profile.strengths.includes("historical") && !STOCK_PROVIDERS.has(providerId) && providerId !== "openverse";
  if (itemClass === "modern-generic") return profile.strengths.includes("modern-generic") && ["stock-api", "open-media-api"].includes(profile.tier);
  if (itemClass === "named-landmark") return profile.strengths.includes("named-landmark");
  if (itemClass === "modern-landmark") return profile.strengths.includes("modern-landmark");
  return profile.strengths.includes(itemClass);
}

let cachedMediaProfiles;
function loadMediaProviderProfiles(root = process.cwd()) {
  if (cachedMediaProfiles) return cachedMediaProfiles;
  try {
    const config = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_capabilities.json"), "utf8"));
    const registry = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_registry.json"), "utf8"));
    if (!config.mediaProviders?.profiles || !Array.isArray(registry.providers)) throw new Error("provider capabilities or registry is malformed");
    cachedMediaProfiles = Object.fromEntries(Object.entries(config.mediaProviders.profiles).map(([id, profile]) => {
      const provider = registry.providers.find(row => row.id === id);
      return [id, {...profile, tier: provider?.tier || ""}];
    }));
  } catch (cause) { const error = new Error(`provider capability/registry input cannot be read: ${cause?.message || cause}`); error.code = "PROVIDER_CAPABILITY_CONFIG_INVALID"; throw error; }
  return cachedMediaProfiles;
}

export function providerTierRankFor(providerId, item = {}, {declaredProfile = null} = {}) {
  const profile = loadMediaProviderProfiles()[providerId] || declaredProfile;
  const rank = Number(profile?.tierOrder?.[contentClassFor(item)]);
  return Number.isFinite(rank) && rank > 0 ? rank : 99;
}

export function providerTierRankForClass(providerId, tierClass) {
  const rank = Number(loadMediaProviderProfiles()[providerId]?.tierOrder?.[tierClass]);
  return Number.isFinite(rank) && rank > 0 ? rank : 99;
}

export function poolSearchTierPolicy(root = process.cwd()) {
  const file = path.join(root, "build/config/provider_capabilities.json");
  // A project without the capability config (synthetic fixtures) uses the documented defaults; a present but malformed policy still fails.
  if (!fs.existsSync(file)) return {bestFitProviderRankMax: 2, firstChoiceQueryStageMax: 2};
  const config = JSON.parse(fs.readFileSync(path.join(root, "build/config/provider_capabilities.json"), "utf8"));
  const policy = config.poolSearchTiering;
  if (policy?.schemaVersion !== 1 || !Number.isInteger(policy.bestFitProviderRankMax) || policy.bestFitProviderRankMax < 1 ||
      !Number.isInteger(policy.firstChoiceQueryStageMax) || policy.firstChoiceQueryStageMax < 1)
    throw new Error("pool search tier policy is missing or malformed");
  return {bestFitProviderRankMax: policy.bestFitProviderRankMax, firstChoiceQueryStageMax: policy.firstChoiceQueryStageMax};
}

export function hasMediaProviderProfile(providerId) {
  return Boolean(loadMediaProviderProfiles()[providerId]);
}
export function providerProfileSupportsMediaType(providerId, mediaType) {
  const profile = loadMediaProviderProfiles()[providerId];
  return Boolean(profile && profile.mediaTypes?.includes(mediaType));
}

const BROADEST_CLASS_FALLBACKS = Object.freeze({
  historical:["historical"],
  "modern-generic":["modern-generic"],
  "named-landmark":["named-landmark","modern-generic"],
  "modern-landmark":["modern-landmark","named-landmark","modern-generic"],
  "people-events":["people-events","named-landmark","modern-generic"],
  "scientific-space":["scientific-space"],
  "maps-documents":["maps-documents","named-landmark"],
  model3d:["model3d"],
  brand:["brand"],
});
export function broadestProviderContentFit(providerId, item = {}) {
  const profile = loadMediaProviderProfiles()[providerId];
  if (!profile || (item.mediaType && !profile.mediaTypes?.includes(item.mediaType))) return false;
  const itemClass = contentClassFor(item);
  const strengths = BROADEST_CLASS_FALLBACKS[itemClass] || [];
  if (!strengths.some(strength => profile.strengths.includes(strength))) return false;
  if (itemClass === "historical" && (STOCK_PROVIDERS.has(providerId) || providerId === "openverse")) return false;
  if (itemClass === "modern-generic" && !["stock-api","open-media-api"].includes(profile.tier)) return false;
  if (itemClass === "named-landmark" && !profile.strengths.includes("named-landmark") && !["stock-api","open-media-api"].includes(profile.tier)) return false;
  if (["nasa","nasa-svs","nasa-3d"].includes(providerId) && !NASA_INTENT.test(`${item.visualIntent||""} ${item.intendedUse||""} ${item.narrativeContext||""}`)) return false;
  return true;
}

export const MODERN_SHOT_FROM_YEAR = 2000;
export function contentClassFor(item = {}) {
  const intent = `${item.visualIntent || ""} ${item.intendedUse || ""} ${item.narrativeContext || ""} ${item.queryContext?.activity || ""} ${item.queryContext?.era || ""}`;
  if (item.brandName || /\b(?:brand|logo)\b/i.test(String(item.visualRole || item.assetClass || ""))) return "brand";
  if (item.mediaType === "model3d" || item.assetClass === "model3d" || /\b(?:hdr[ -]?i|texture|three[ -]?d|3d model|environment map)\b/i.test(intent)) return "model3d";
  if (NASA_INTENT.test(intent)) return "scientific-space";
  // The P03 shot plan dates the picture, not the narration: a present-day shot of a named place (era from 2000) is sourced from
  // current media first - Wikimedia, DVIDS, stock video - even when the surrounding narration talks about the 1930s
  // (EP001 P05 2026-10-23: 246 location checks, 12 accepts, no stock or modern source ever checked).
  const planFrom = Number(item.visualPlan?.era?.fromYear);
  if (Number.isFinite(planFrom) && planFrom >= MODERN_SHOT_FROM_YEAR && !["map", "document", "data"].includes(item.visualPlan?.visualRole))
    return item.entityName || item.subjectName || item.namedEntity || item.queryContext?.subject || entityPhrases(item).length ? "modern-landmark" : "modern-generic";
  // A P03 shot role decides map/document shots; the keyword heuristic is only for items without one ("record low" is not a record).
  const planRole = item.visualPlan?.visualRole;
  if (["map", "document"].includes(planRole)) return "maps-documents";
  if (["map", "document"].includes(item.mediaType) || ((!planRole || planRole === "data") && /\b(?:map|chart|document|letter|newspaper|record|archive document)\b/i.test(intent))) return "maps-documents";
  const temporal = `${item.queryContext?.era || ""} ${item.visualIntent || ""} ${item.narrativeContext || ""}`;
  // A year marks a beat historical only before 2000: EP001 beats dated 2022/2026 were classed historical, which excluded
  // every stock provider (2026-10-12). Decades (1930s) and the archival vocabulary still do.
  if (/\b(?:18|19)\d{2}s?\b|\b(?:historic|historical|archival|archive|newsreel|period footage)\b/i.test(normalizeSpokenNumbers(temporal))) return "historical";
  if (/\b(?:people|person|persons|workers?|crew|crowd|parade|protest|demonstration|ceremony|event|conference|meeting|celebration|rescue|arrival|departure)\b/i.test(intent)) return "people-events";
  const named = item.entityName || item.subjectName || item.namedEntity || item.queryContext?.subject || entityPhrases(item).length;
  return named ? "named-landmark" : "modern-generic";
}

function numberWordsValue(phrase) {
  const words = phrase.toLowerCase().split(/[-\s]+/).filter(word => word !== "and");
  const decade = /^(eighteen|nineteen|twenty) (?:the )?(thirties|forties|fifties|sixties|seventies|eighties|nineties)$/.exec(words.join(" "));
  if (decade) return `${decade[1] === "eighteen" ? 18 : decade[1] === "nineteen" ? 19 : 20}${({thirties:"30s",forties:"40s",fifties:"50s",sixties:"60s",seventies:"70s",eighties:"80s",nineties:"90s"})[decade[2]]}`;
  if (words.length >= 2 && ["eighteen", "nineteen", "twenty"].includes(words[0]) && (words[0] !== "twenty" || words.length > 2 || (SMALL_NUMBERS[words[1]] || 0) >= 20)) {
    const century = words[0] === "eighteen" ? 1800 : words[0] === "nineteen" ? 1900 : 2000;
    const tail = words.slice(1).reduce((sum, word) => sum + (SMALL_NUMBERS[word] ?? -10000), 0);
    if (tail >= 0 && tail < 100 && words.slice(1).every(word => Object.hasOwn(SMALL_NUMBERS, word))) return century + tail;
  }
  let total = 0, current = 0, saw = false;
  for (const word of words) {
    if (Object.hasOwn(ORDINALS, word)) { current += ORDINALS[word]; saw = true; }
    else if (Object.hasOwn(SMALL_NUMBERS, word)) { current += SMALL_NUMBERS[word]; saw = true; }
    else if (word === "hundred") { current = Math.max(1, current) * 100; saw = true; }
    else if (word === "thousand") { total += Math.max(1, current) * 1000; current = 0; saw = true; }
    else return null;
  }
  return saw ? total + current : null;
}

export function normalizeSpokenNumbers(value) {
  return String(value ?? "").replace(NUMBER_WORD, phrase => {
    const number = numberWordsValue(phrase);
    return number === null ? phrase : String(number);
  });
}

const QUERY_JUNK = new Set([...ARCHIVE_NOISE, ...SCRIPT_NOISE, ...("b roll faces dimensions arch gravity cross worker workers" ).split(/\s+/)]);
export function compactProviderQuery(value, maxWords = 6) {
  const words = normalizeSpokenNumbers(text(value)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const cleaned = words.filter(word => !QUERY_JUNK.has(word.toLowerCase()));
  return [...new Map(cleaned.map(word => [word.toLowerCase(), word])).values()].slice(0, Math.max(1, Number(maxWords) || 6)).join(" ");
}

function conciseSubjectAnchor(query, item = {}) {
  const source = text(query).toLowerCase();
  const context = item.queryContext || {};
  const matches = [];
  const add = (value, entity = false) => {
    const words = text(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!words.length) return;
    const maxSize = entity ? Math.min(4, words.length) : Math.min(3, words.length);
    for (let size = maxSize; size >= (entity ? 1 : 2); size--) {
      for (let start = 0; start + size <= words.length; start++) {
        const phrase = words.slice(start, start + size).join(" ");
        const position = source.indexOf(phrase.toLowerCase());
        if (position < 0) continue;
        const compact = compactProviderQuery(phrase, 4);
        if (!compact) continue;
        matches.push({compact, position, wordCount:compact.split(/\s+/).length});
      }
    }
  };
  for (const entity of Array.isArray(context.namedEntities) ? context.namedEntities : []) add(entity, true);
  for (const entity of [item.entityName, item.subjectName, item.namedEntity]) add(entity, true);
  add(context.subject);
  matches.sort((a, b) => a.position - b.position || b.wordCount - a.wordCount || a.compact.localeCompare(b.compact));
  return matches[0]?.compact || "";
}

export function formatProviderNativeQuery(providerId, query, item = {}) {
  const q = item.exactQuery ? text(query) : compactProviderQuery(query, providerId === "pixabay" || providerId === "pexels" ? 3 : 6) || text(query);
  const shape = String(item.queryShape || "");
  const era = normalizeSpokenNumbers(text(item.queryContext?.era || `${item.visualIntent || ""} ${item.narrativeContext || ""}`)).match(/\b(?:18|19|20)\d{2}s?\b/);
  // W535: a provider's probe-derived profile decides whether the era becomes a date filter; live probes found the
  // filter empties Internet Archive and Europeana searches, so their profiles turn it off.
  const firstYear = era && providerQueryProfile(providerId)?.dateFilter !== false ? Number(era[0].slice(0, 4)) : null;
  const params = {q};
  let endpoint = "";
  switch (providerId) {
    case "wikimedia":
      endpoint = "/w/api.php"; params.action = "query"; params.list = "search"; params.srnamespace = 6; params.srsearch = `${q} filetype:${item.mediaType === "video" ? "video" : item.mediaType === "audio" ? "audio" : "bitmap"}`; break;
    case "commons-agency":
      endpoint = "/w/api.php"; params.action = "query"; params.list = "search"; params.srnamespace = 6; params.srsearch = `${item.exactQuery ? q : conciseSubjectAnchor(query, item) || q} filetype:${item.mediaType === "video" ? "video" : item.mediaType === "audio" ? "audio" : "bitmap"}`; break;
    case "internet-archive":
      endpoint = "/advancedsearch.php"; params.q = `(${q}) AND (title:(${q}) OR subject:(${q}) OR description:(${q})) AND mediatype:${item.mediaType === "video" ? "movies" : item.mediaType === "audio" ? "audio" : item.mediaType === "document" ? "texts" : "image"}`; if (firstYear) params.q += ` AND date:[${firstYear} TO ${firstYear + (era[0].endsWith("s") ? 9 : 0)}]`; break;
    case "nara": endpoint = "/api/v2/records/search"; params.q = q; params.typeOfMaterials = ({video:"Moving Images",audio:"Sound Recordings",map:"Maps and Charts",document:"Textual Records",image:"Photographs and other Graphic Materials"})[item.mediaType] || "Photographs and other Graphic Materials"; if (["nara.title", "nara.subject", "nara.recordGroupNumber"].includes(shape)) params[shape.slice(5)] = q; break;
    case "europeana": endpoint = "/record/v2/search.json"; params.query = q; params.qf = [`TYPE:${item.mediaType === "video" ? "VIDEO" : item.mediaType === "audio" ? "SOUND" : "IMAGE"}`]; params.reusability = "open"; if (firstYear) params.qf.push(`YEAR:[${firstYear} TO ${firstYear + (era[0].endsWith("s") ? 9 : 0)}]`); break;
    case "dpla": endpoint = "/v2/items"; params.q = item.exactQuery ? q : conciseSubjectAnchor(query, item) || compactProviderQuery(query, 2) || q; if (firstYear) { params["sourceResource.date.after"] = firstYear; params["sourceResource.date.before"] = firstYear + (era[0].endsWith("s") ? 9 : 0); } params["sourceResource.type"] = item.mediaType === "video" ? "Moving Image" : item.mediaType === "document" ? "Text" : item.mediaType === "map" ? "Map" : "Image"; if (shape === "dpla.subject") params["sourceResource.subject.name"] = q; if (shape === "dpla.spatial") params["sourceResource.spatial"] = q; break;
    case "dvids": endpoint = "/search"; params.q = q; params["type[]"] = item.mediaType === "video" ? "video" : "image"; params.sort = "score"; break;
    case "smithsonian": endpoint = "/openaccess/api/v1.0/search"; params.q = `${q} online_media_type:${item.mediaType === "model3d" ? "3D" : "Images"}`; break;
    case "openverse": endpoint = `/v1/${item.mediaType === "audio" ? "audio" : "images"}/`; params.q = q; params.license_type = "commercial"; params.category = item.contentCategory || undefined; break;
    case "pixabay": endpoint = item.mediaType === "image" ? "/api/" : "/api/videos/"; params.q = q; params.category = item.queryContext?.category || undefined; break;
    case "pexels": endpoint = item.mediaType === "image" ? "/v1/search" : "/v1/videos/search"; params.query = q; params.orientation = item.orientation || undefined; break;
    case "unsplash": endpoint = "/search/photos"; params.query = q; params.orientation = item.orientation || undefined; break;
    case "freesound": endpoint = "/apiv2/search/"; params.query = q; params.filter = '(license:"Creative Commons 0" OR license:"Attribution" OR license:"Attribution Share Alike")'; break;
    case "klipy": endpoint = `/api/v1/{app_key}/${item.mediaType === "sticker" ? "stickers" : "gifs"}/search`; params.q = q; params.page = 1; params.per_page = item.resultLimit || 10; break;
    case "noaa-photo": endpoint = "/search"; params._format = "json"; params.search_api_fulltext = q; params.page = 0; params.items_per_page = item.resultLimit || 10; break;
    case "usgs": endpoint = "/catalog/items"; params.format = "json"; params.q = q; params.max = item.resultLimit || 10; break;
    case "trove": endpoint = "/v3/result"; params.category = ({video:"all",audio:"music",map:"image",document:"diary"})[item.mediaType] || "image"; params.q = q; params.n = item.resultLimit || 10; params.sortBy = "relevance"; break;
    case "nasa-svs": endpoint = "/api/search/"; params.search = q; params.limit = Math.min(item.resultLimit || 10, 50); params.offset = 0; break;
    case "nasa-3d": endpoint = "https://api.github.com/repos/nasa/NASA-3D-Resources/git/trees/{default_branch}"; params.recursive = "1"; params.localIndexQuery = q; break;
    case "polyhaven": endpoint = "https://api.polyhaven.com/search"; params.q = q.toLowerCase().slice(0, 100); params.t = "models"; break;
    case "usgs-3dep": endpoint = "https://tnmaccess.nationalmap.gov/api/v1/products"; params.queryOperation = item.terrainOperation || "profile-or-dem-tiles"; params.geometry = item.bbox || item.path || "required-by-terrain-operation"; break;
    case "logo-dev": endpoint = "https://api.logo.dev/search"; params.q = q; break;
    case "brandfetch": endpoint = "/v2/brands/domain/{domain}"; params.domain = item.domain || item.brandDomain || q; break;
    case "fixture-local": endpoint = "fixture-manifest"; params.q = q; break;
    case "loc": endpoint = `/${item.mediaType === "video" ? "film-and-videos" : item.mediaType === "map" ? "maps" : item.mediaType === "audio" ? "audio" : item.mediaType === "document" ? "newspapers" : "photos"}/`; params.q = q; params.fo = "json"; break;
    case "youtube": endpoint = "/youtube/v3/search"; params.q = q; params.type = "video"; break;
    // First leg of searchWebDiscovery: the Wikipedia article search whose references seed the institutional pages.
    case "web-discovery": endpoint = "/w/api.php"; params.action = "query"; params.list = "search"; params.srsearch = q; break;
    case "nasa": endpoint = "/search"; params.q = conciseSubjectAnchor(query, item) || compactProviderQuery(query, 2) || q; params.media_type = item.mediaType === "video" ? "video" : "image"; if (firstYear) { params.year_start = firstYear; params.year_end = firstYear + (era[0].endsWith("s") ? 9 : 0); } break;
    default: endpoint = "provider-query";
  }
  return {providerId, query:q, endpoint, params:Object.fromEntries(Object.entries(params).filter(([, value]) => value !== undefined)), era: firstYear ? {from:firstYear,to:firstYear + (era[0].endsWith("s") ? 9 : 0)} : null, mediaType:item.mediaType || null, licenceFilter:"provider-native only when documented; final rights gate remains authoritative"};
}

let domainProviderQueryPlanCache = null;
function fileSignature(file) {
  try {
    const stat = fs.statSync(file);
    return `${stat.dev}|${stat.ino}|${stat.size}|${stat.mtimeMs}|${stat.ctimeMs}`;
  } catch (error) { // W541-declared: DECISIONS row W535; signature invalidates the cached plan before the owning profile route decides.
    return `missing:${error?.code || "unknown"}`;
  }
}

export function loadDomainProviderQueryPlan(root=process.cwd()) {
  const absoluteRoot = path.resolve(root);
  const configFile = path.join(absoluteRoot,"build/config/domain_strategies.json");
  const profileFile = path.join(absoluteRoot,"build/intelligence/channel_profile.json");
  const signature = `${fileSignature(configFile)}\n${fileSignature(profileFile)}`;
  if (domainProviderQueryPlanCache?.root === absoluteRoot && domainProviderQueryPlanCache.signature === signature) return domainProviderQueryPlanCache.value;
  let value;
  try {
    const config=JSON.parse(fs.readFileSync(configFile,"utf8"));
    const profile=JSON.parse(fs.readFileSync(profileFile,"utf8"));
    const requested=String(profile.domain_strategy||profile.niche_id||config.defaultStrategy||"generic").trim().toLowerCase();
    const strategy=config.strategies?.[config.aliases?.[requested]||requested];
    if (!strategy?.sourcing) throw new Error(`domain sourcing strategy missing: ${requested}`);
    value = strategy.sourcing.providerQueryPlan;
    if (value === undefined) {
      // W535 DECISIONS: provider-specific query profiles remain the owner when the optional domain overlay is absent.
      const event = {event:"optional-domain-query-plan-absent", reason:"per-provider-profiles-own-query-shape", domain:requested};
      const evidenceFile = path.join(absoluteRoot,"build/runtime/sourcing_query_plan_events.jsonl");
      fs.mkdirSync(path.dirname(evidenceFile),{recursive:true});
      fs.appendFileSync(evidenceFile,`${JSON.stringify({schemaVersion:1,...event})}\n`);
      value = {decisionEvent:event};
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`domain provider query plan malformed: ${requested}`);
  } catch (cause) { throw Object.assign(new Error(`domain provider query plan cannot be verified: ${cause?.message || cause}`), {code:"DOMAIN_PROVIDER_QUERY_PLAN_INVALID",cause}); }
  domainProviderQueryPlanCache = {root: absoluteRoot, signature, value};
  return value;
}

function terms(value, {noise = ARCHIVE_NOISE, limit = 8} = {}) {
  return [...new Set(normalizeSpokenNumbers(text(value)).split(/[^\p{L}\p{N}]+/u).map(word => word.trim())
    .filter(word => word.length > 1 && !noise.has(word.toLowerCase())))].slice(0, limit);
}

function composeQuery(...parts) {
  const seen = new Set();
  return parts.flatMap(part => text(part).split(/\s+/)).filter(word => {
    const key = word.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(" ");
}

function entityPhrases(item) {
  const direct = [item.entityName, item.subjectName, item.namedEntity, item.queryContext?.subject]
    .filter(value => typeof value === "string").map(text).filter(Boolean);
  const listed = [item.entityNames, item.namedEntities, item.queryContext?.namedEntities]
    .flatMap(value => Array.isArray(value) ? value : [value]).filter(value => typeof value === "string");
  const source = [item.visualIntent, item.intendedUse, item.narrativeContext, item.exact, item.context,
    ...(Array.isArray(item.queryEntityHints) ? item.queryEntityHints : []), ...listed].map(text).join(" ");
  const inferred = [...source.matchAll(/\b([A-Z][a-z]+(?:\s+(?:[A-Z][a-z]+|of|the|and)){1,4})\b/g)]
    .map(row => row[1].replace(/\b(?:of|the|and)\b/gi, " ").replace(/\s+/g, " ").trim())
    .filter(value => value.split(/\s+/).length >= 2 && !/^(?:Open On|Today A|The Edit|Black And)$/i.test(value));
  const known = [...new Set([...direct, ...listed].map(text).filter(Boolean))];
  return (known.length ? known : inferred).slice(0, 5);
}

function querySeed(item) {
  const sources = [item.visualIntent, item.intendedUse, item.narrativeContext,
    item.exact, item.context, item.queryContext?.placeType, item.queryContext?.era,
    item.queryContext?.activity, item.queryContext?.action,
    ...(Array.isArray(item.queryEntityHints) ? item.queryEntityHints : []),
    ...(Array.isArray(item.mustShow) ? item.mustShow : [])].map(text).join(" ");
  const entities = entityPhrases(item);
  const subject = text(item.entityName || item.subjectName || item.namedEntity || item.queryContext?.subject) || entities[0] || terms(sources, {limit: 3}).join(" ");
  const settingPhrases = ["engine room", "turbine hall", "powerhouse", "generating station", "construction site", "diversion tunnel", "spillway", "reservoir", "dam", "canyon", "river", "sluice gate"];
  const setting = text(item.queryContext?.placeType) || settingPhrases.find(value => !subject.toLowerCase().includes(value) && new RegExp(`\\b${value.replace(/ /g, "\\s+")}s?\\b`, "i").test(sources)) || "";
  const era = normalizeSpokenNumbers(text(item.queryContext?.era) || sources.match(ERA)?.[0]?.toLowerCase().replace(/\s+/g, " ") || "");
  const actionInput = [item.actionRequirement?.description, item.visualIntent,
    item.queryContext?.activity, item.queryContext?.action,
    ...(Array.isArray(item.mustShow) ? item.mustShow : []), item.narrativeContext].map(text).join(" ");
  const actionPhrases = ["bathtub ring", "water level", "lake level", "steam valves", "concrete pour", "construction workers", "jackhammers", "tunnel excavation", "power generation", "hydroelectric", "spillway", "drone", "newsreel", "news", "drought", "flood", "excavation", "survey", "repair", "construction"];
  const action = text(item.queryContext?.action || item.queryContext?.activity) || actionPhrases.find(value => new RegExp(`\\b${value.replace(/ /g, "\\s+")}s?\\b`, "i").test(actionInput)) || "";
  return {subject, setting, era, action};
}

export function buildSubjectLiteralQueryPlan(item = {}, {historical = false, mediaType = item.mediaType} = {}) {
  const {subject, setting, era, action} = querySeed(item);
  const aliases = [...new Set([...(Array.isArray(item.entityNames) ? item.entityNames : []), ...(Array.isArray(item.namedEntities) ? item.namedEntities : []), ...(Array.isArray(item.queryEntityHints) ? item.queryEntityHints : [])].map(text).filter(value => value && value !== subject))];
  const specificAction = action || setting;
  // Bounded widening: most specific first (subject + scene + action), then single facets, then subject + era,
  // then the alternate name. A bare subject alone is never a query when a facet exists (too broad).
  // Archives catalogue by subject and date, so historical searches lead with subject + era.
  const specific = composeQuery(subject, [setting, action].filter(Boolean).join(" "));
  const dated = era ? composeQuery(subject, [era, action || setting].filter(Boolean).join(" ")) : "";
  const queries = [
    historical ? dated : specific,
    historical ? specific : composeQuery(subject, setting || action),
    historical ? composeQuery(subject, setting || action) : composeQuery(subject, action),
    historical ? composeQuery(subject, action) : dated,
    composeQuery(aliases[0], specificAction),
  ];
  const rolePrefix = historical ? "archive" : "subject";
  const roles = historical
    ? ["literal-core", "literal-specific", "literal-construction", "literal-action", "literal-alternate-name"]
    : ["literal-specific", "literal-construction", "literal-action", "literal-core", "literal-alternate-name"];
  const seen = new Set();
  return queries.flatMap((query, index) => {
    query = compactProviderQuery(query, 6);
    const normalized = text(query).toLowerCase().replace(/\s+/g, " ");
    if (!normalized || seen.has(normalized)) return [];
    seen.add(normalized);
    const short = query.split(/\s+/).slice(0, 6).join(" ");
    return [{query:short,queryPass:index+1,queryStage:index+1+(historical?0:4),queryRole:`${rolePrefix}-${roles[index]}`,searchMediaType:mediaType}];
  });
}

function stockConcepts(item) {
  const source = [item.actionRequirement?.description, item.visualIntent, item.intendedUse,
    item.queryContext?.placeType, item.queryContext?.activity, item.queryContext?.action,
    item.narrativeContext, ...(Array.isArray(item.mustShow) ? item.mustShow : [])].map(text).join(" ").toLowerCase();
  const patterns = [
    [/\b(?:document|treaty|compact)\b.{0,35}\b(?:signing|signed|sign)\b|\b(?:signing|signed|sign)\b.{0,35}\b(?:document|treaty|compact)\b/, "document signing"],
    [/\bbathtub ring\b/, "reservoir shoreline"],
    [/\bspillway\b/, "dam spillway"],
    [/\bconcrete\b.{0,30}\bpour\b|\bpour\b.{0,30}\bconcrete\b/, "concrete pour"],
    [/\bconstruction crane\b|\bcrane\b/, "construction crane"],
    [/\bconstruction workers?\b|\bworkers?\b.{0,35}\b(?:dam|tunnel|bridge|construction|industrial)\b/, "construction workers"],
    [/\bhigh scalers?\b/, "rock scalers"],
    [/\bjackhammers?\b|\bjackhammer(?:ing)?\b/, "rock drilling"],
    [/\b(?:desert|arid)\b.{0,35}\breservoir\b|\breservoir\b/, "desert reservoir"],
    [/\bcanyon\b.{0,35}\briver\b|\briver\b.{0,35}\bcanyon\b/, "canyon river"],
    [/\bdrone\b/, "dam drone"],
    [/\btunnel\b.{0,35}\b(?:excavat|drill|construction|work)\b|\b(?:excavat|drill)\b.{0,35}\btunnel\b/, "tunnel construction workers"],
    [/\btunnel\b/, "tunnel construction workers"],
    [/\breservoir\b.{0,35}\bdrought\b|\bdrought\b.{0,35}\breservoir\b/, "drought reservoir"],
    [/\bwater\b.{0,35}\blevel\b|\bwaterline\b/, "water level"],
  ];
  const matched = patterns.filter(([pattern]) => pattern.test(source)).map(([, query]) => query);
  if (matched.length) return [...new Set(matched)].slice(0, 2);
  const entityWords = new Set(entityPhrases(item).flatMap(value => value.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter(Boolean));
  const words = terms(normalizeSpokenNumbers(source), {noise: STOCK_NOISE, limit: 12}).filter(word => !/^\d+$/.test(word) && !entityWords.has(word.toLowerCase()));
  const first = words.slice(0, 3).join(" ") || "industrial worksite";
  const second = words.slice(1, 4).join(" ") || first;
  return [...new Set([first, second].map(query => query.split(/\s+/).slice(0, 3).join(" ")))];
}

export function buildStockQueryJobs(providerId, item = {}, {includeGenericStockVideo = true, queryPlan = loadDomainProviderQueryPlan(), queryRole = null, queryStage = 15} = {}) {
  if (!STOCK_PROVIDERS.has(providerId)) return null;
  const maxWords = Math.min(3, Math.max(1, Number(queryPlan.stockQueryWordLimit?.[1]) || 3));
  const queries = stockConcepts(item).map(query=>query.split(/\s+/).slice(0,maxWords).join(" "));
  if (!queries.length) return [];
  const videoProvider = providerId === "pexels" || providerId === "pixabay";
  const searchMediaType = videoProvider ? (includeGenericStockVideo ? "video" : item.mediaType) : "image";
  const effectiveRole = queryRole || (searchMediaType === "video" ? "narrative-stock-context" : "narrative-stock-image-context");
  return queries.map(query => ({
    query,
    queryPass: 5,
    queryStage,
    queryRole: effectiveRole,
    searchMediaType,
    resultLimit: videoProvider ? 8 : undefined,
    ...(includeGenericStockVideo ? {} : {queryStage: 15}),
  }));
}

export function buildProviderSpecificQueryJobs(providerId, item = {}, searchPasses = [], options = {}) {
  const queryPlan=options.queryPlan||loadDomainProviderQueryPlan();
  if (BRAND_PROVIDERS.has(providerId)) {
    if (!providerFitsContentClass(providerId, item)) return [];
    const name = text(item.brandName || item.entityName || item.subjectName || item.namedEntity);
    return name ? [{query:name,queryPass:1,queryRole:"brand-name-search"}] : [];
  }
  if (MODEL3D_PROVIDERS.has(providerId)) {
    if (!providerFitsContentClass(providerId, item)) return [];
  }
  if (["nasa", "nasa-svs"].includes(providerId)) {
    if (!providerFitsContentClass(providerId, item)) return [];
  }
  if (STOCK_PROVIDERS.has(providerId)) {
    const role = String(item.visualRole || "").toLowerCase();
    if (role === "narrative-broll") {
      // The pool builder invokes this once per authored search pass. A stock query is one
      // intentionally compact fallback set, so emit it only on pass one instead of repeating
      // the same noun/action queries for every subject/archive pass.
      if (Number(searchPasses?.[0]?.pass || 1) !== 1) return [];
      return buildStockQueryJobs(providerId, item, {...options,queryPlan});
    }
    if (role === "evidence") return buildStockQueryJobs(providerId, item, {
      ...options, queryPlan, queryRole: "evidence-stock-context", queryStage: 15, includeGenericStockVideo: false,
    });
    return null;
  }
  if (!ARCHIVE_PROVIDERS.has(providerId) || !(item.evidenceBearing === true || ["evidence", "narrative-broll"].includes(String(item.visualRole || "").toLowerCase()))) return null;
  const historical = /\b(?:18|19|20)\d{2}s?\b|\b(?:historic|historical|archive|archival|construction|century|newsreel|past)\b/i.test(normalizeSpokenNumbers(`${item.visualIntent || ""} ${item.narrativeContext || ""} ${item.queryContext?.era || ""} ${item.queryContext?.activity || ""}`));
  if (providerId === "youtube" && !(item.mediaType === "video" || item.visualRole === "narrative-broll" || item.evidenceBearing === true)) return [];
  const rows = buildSubjectLiteralQueryPlan(item, {historical, mediaType: item.mediaType});
  const archiveScope = historical ? (queryPlan.historyAgencyQueryScopes?.[providerId] || "") : "";
  return rows.map(row => {
    // The repository scope is always kept: compact the subject part to the room left after the scope.
    const scopeWords = archiveScope ? archiveScope.split(/\s+/).length : 0;
    const base = compactProviderQuery(row.query, Math.max(3, 7 - scopeWords));
    const query = archiveScope ? `${base} ${archiveScope}` : base;
    return {...row, query, queryRole: providerId === "youtube" ? `youtube-${row.queryRole}` : `archive-${row.queryRole}`};
  });
}

export const providerQueryPlannerProviders = Object.freeze({archive: [...ARCHIVE_PROVIDERS], stock: [...STOCK_PROVIDERS]});
