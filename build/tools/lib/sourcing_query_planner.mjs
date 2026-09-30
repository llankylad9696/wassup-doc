import fs from "node:fs";
import path from "node:path";

const text = value => String(value ?? "").replace(/[\"'`]/g, " ").replace(/\s+/g, " ").trim();

const ARCHIVE_PROVIDERS = new Set([
  "youtube", "internet-archive", "nara", "loc", "wikimedia", "commons-agency",
  "nasa", "nasa-svs", "europeana", "dpla", "trove", "british-pathe",
]);
const STOCK_PROVIDERS = new Set(["pexels", "pixabay", "unsplash", "openverse"]);
const STOP = new Set(("a an and about after along across are as at before behind between but by cut during for from has have how in into is it its of on or over says show that the their them then these this through to under was were which while with where" ).split(/\s+/));
const ARCHIVE_NOISE = new Set(("agency archive archival actual clear context contextual documentary editable event footage framing hero image images intent mood narration open period person place primary source supporting subject truthful use visual wide" ).split(/\s+/));
const STOCK_NOISE = new Set([...STOP, ...ARCHIVE_NOISE, ...("dam lake mead hoover black canyon colorado river 1800s 1900s 1930s 1940s 1950s historical historic present day modern").split(/\s+/)]);
const ERA = /\b(?:18|19|20)\d{2}s?\b|\b(?:present[- ]day|modern[- ]day|historic(?:al)?|early twentieth century|late nineteenth century)\b/i;

export function loadDomainProviderQueryPlan(root=process.cwd()) {
  try {
    const config=JSON.parse(fs.readFileSync(path.join(root,"build/config/domain_strategies.json"),"utf8"));
    const profile=JSON.parse(fs.readFileSync(path.join(root,"build/intelligence/channel_profile.json"),"utf8"));
    const requested=String(profile.domain_strategy||profile.niche_id||config.defaultStrategy||"generic").trim().toLowerCase();
    const strategy=config.strategies?.[config.aliases?.[requested]||requested];
    return strategy?.sourcing?.providerQueryPlan||{};
  } catch { return {}; }
}

function terms(value, {noise = ARCHIVE_NOISE, limit = 8} = {}) {
  return [...new Set(text(value).split(/[^\p{L}\p{N}]+/u).map(word => word.trim())
    .filter(word => word.length > 1 && !/^\d{1,4}$/.test(word) && !noise.has(word.toLowerCase())))].slice(0, limit);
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
  const explicitSetting = entities.find(value => value !== subject) || "";
  const settingPhrases = ["engine room", "turbine hall", "powerhouse", "generating station", "construction site", "diversion tunnel", "spillway", "reservoir", "dam", "canyon", "river", "sluice gate"];
  const setting = text(item.queryContext?.placeType) || explicitSetting || settingPhrases.find(value => new RegExp(`\\b${value.replace(/ /g, "\\s+")}s?\\b`, "i").test(sources)) || "";
  const era = text(item.queryContext?.era) || sources.match(ERA)?.[0]?.toLowerCase().replace(/\s+/g, " ") || "";
  const actionInput = [item.actionRequirement?.description, item.visualIntent,
    item.queryContext?.activity, item.queryContext?.action,
    ...(Array.isArray(item.mustShow) ? item.mustShow : []), item.narrativeContext].map(text).join(" ");
  const actionPhrases = ["bathtub ring", "water level", "lake level", "steam valves", "concrete pour", "construction workers", "jackhammers", "tunnel excavation", "power generation", "hydroelectric", "spillway", "drone", "newsreel", "news", "drought", "flood", "excavation", "survey", "repair", "construction"];
  const action = text(item.queryContext?.action || item.queryContext?.activity) || actionPhrases.find(value => new RegExp(`\\b${value.replace(/ /g, "\\s+")}s?\\b`, "i").test(actionInput)) || "";
  return {subject, setting, era, action};
}

export function buildSubjectLiteralQueryPlan(item = {}, {historical = false, mediaType = item.mediaType} = {}) {
  const {subject, setting, era, action} = querySeed(item);
  const exact = [subject, setting, era, action].filter(Boolean).join(" ");
  const withoutEra = [subject, setting, action].filter(Boolean).join(" ");
  const withoutSetting = [subject, action].filter(Boolean).join(" ");
  const core = subject || terms(item.searchPasses?.[0]?.queries?.[0], {limit: 2}).join(" ");
  const rolePrefix = historical ? "archive" : "subject";
  const roles = ["literal-specific", "literal-drop-era", "literal-drop-setting", "literal-core"];
  const seen = new Set();
  return [exact, withoutEra, withoutSetting, core].flatMap((query, index) => {
    const normalized = text(query).toLowerCase().replace(/\s+/g, " ");
    if (!normalized || seen.has(normalized)) return [];
    seen.add(normalized);
    return [{query,queryPass:index+1,queryStage:index+1+(historical?0:4),queryRole:`${rolePrefix}-${roles[index]}`,searchMediaType:mediaType}];
  });
}

function stockConcepts(item) {
  const source = [item.actionRequirement?.description, item.visualIntent, item.intendedUse,
    item.queryContext?.placeType, item.queryContext?.activity, item.queryContext?.action,
    item.narrativeContext, ...(Array.isArray(item.mustShow) ? item.mustShow : [])].map(text).join(" ").toLowerCase();
  const patterns = [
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
    [/\btunnel\b.{0,35}\b(?:excavat|drill|construction)\b|\b(?:excavat|drill)\b.{0,35}\btunnel\b/, "tunnel excavation"],
    [/\breservoir\b.{0,35}\bdrought\b|\bdrought\b.{0,35}\breservoir\b/, "drought reservoir"],
    [/\bwater\b.{0,35}\blevel\b|\bwaterline\b/, "water level"],
  ];
  const matched = patterns.filter(([pattern]) => pattern.test(source)).map(([, query]) => query);
  if (matched.length) return [...new Set(matched)].slice(0, 2);
  const entityWords = new Set(entityPhrases(item).flatMap(value => value.toLowerCase().split(/[^\p{L}\p{N}]+/u)).filter(Boolean));
  const words = terms(source, {noise: STOCK_NOISE, limit: 12}).filter(word => !entityWords.has(word.toLowerCase()));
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
  const historical = /\b(?:18|19|20)\d{2}s?\b|\b(?:historic|historical|archive|archival|construction|century|newsreel|past)\b/i.test(`${item.visualIntent || ""} ${item.narrativeContext || ""} ${item.queryContext?.era || ""} ${item.queryContext?.activity || ""}`);
  if (providerId === "youtube" && !(item.mediaType === "video" || item.visualRole === "narrative-broll" || item.evidenceBearing === true)) return [];
  const rows = buildSubjectLiteralQueryPlan(item, {historical, mediaType: item.mediaType});
  const archiveScope = historical ? (queryPlan.historyAgencyQueryScopes?.[providerId] || "") : "";
  return rows.map(row => {
    const query = archiveScope ? `${row.query} ${archiveScope}`.replace(/\s+/g," ").trim() : row.query;
    return {...row, query, queryRole: providerId === "youtube" ? `youtube-${row.queryRole}` : `archive-${row.queryRole}`};
  });
}

export const providerQueryPlannerProviders = Object.freeze({archive: [...ARCHIVE_PROVIDERS], stock: [...STOCK_PROVIDERS]});
