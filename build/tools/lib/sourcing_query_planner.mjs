import fs from "node:fs";
import path from "node:path";

const text = value => String(value ?? "").replace(/[\"'`]/g, " ").replace(/\s+/g, " ").trim();

const ARCHIVE_PROVIDERS = new Set([
  "youtube", "internet-archive", "nara", "loc", "wikimedia", "commons-agency",
  "nasa", "nasa-svs", "europeana", "dpla", "trove", "british-pathe",
]);
const STOCK_PROVIDERS = new Set(["pexels", "pixabay", "unsplash", "openverse"]);
const BRAND_PROVIDERS = new Set(["logo-dev", "brandfetch"]);
const MODEL3D_PROVIDERS = new Set(["polyhaven"]);
const NASA_INTENT = /\b(?:space|aerospace|rocket|astronaut|satellite|spacecraft|planet|mars|moon|lunar|orbit|launch|telescope|earth observation)\b/i;
const STOP = new Set(("a an and about after along across are as before behind between but by close cut during for from has have how in into is it its left of on or over return says show that the their them then these this through to under was were which while with where above at" ).split(/\s+/));
const SHOT_NOISE = new Set(("camera reveal reveals pan pans zoom zooms closeup close-up wide shot shots frame frames cut card chapter editorial return pull pulls pulled push pushes tilt tilts dolly wider tighter widen widens establishing overlay overlays cards design designed layout graphic graphics" ).split(/\s+/));
const SCRIPT_NOISE = new Set(("bargain dated contemporary upstream lowered hang hanging signing work works working" ).split(/\s+/));
const ARCHIVE_NOISE = new Set([...STOP, ...SHOT_NOISE, ...("agency archive archival actual clear context contextual documentary editable event footage framing hero image images intent mood narration open period person photograph photographs photo photos place primary source supporting subject truthful use visual" ).split(/\s+/)]);
const STOCK_NOISE = new Set([...STOP, ...ARCHIVE_NOISE, ...SHOT_NOISE, ...SCRIPT_NOISE, ...("dam lake mead hoover black canyon colorado river 1800s 1900s 1930s 1940s 1950s historical historic present day modern june january february march april may july august september october november december" ).split(/\s+/)]);
const ERA = /\b(?:18|19|20)\d{2}s?\b|\b(?:present[- ]day|modern[- ]day|historic(?:al)?|early twentieth century|late nineteenth century)\b/i;

const SMALL_NUMBERS = Object.freeze({zero:0, one:1, two:2, three:3, four:4, five:5, six:6, seven:7, eight:8, nine:9, ten:10, eleven:11, twelve:12, thirteen:13, fourteen:14, fifteen:15, sixteen:16, seventeen:17, eighteen:18, nineteen:19, twenty:20, thirty:30, forty:40, fifty:50, sixty:60, seventy:70, eighty:80, ninety:90});
const ORDINALS = Object.freeze({first:1, second:2, third:3, fourth:4, fifth:5, sixth:6, seventh:7, eighth:8, ninth:9, tenth:10, eleventh:11, twelfth:12, thirteenth:13, fourteenth:14, fifteenth:15, sixteenth:16, seventeenth:17, eighteenth:18, nineteenth:19, twentieth:20, thirtieth:30});
const NUMBER_WORD = /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth)(?:[- ](?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|thirties|forties|fifties|sixties|seventies|eighties|nineties))*\b/gi;

export function providerFitsContentClass(providerId, item = {}) {
  const intent = `${item.visualIntent || ""} ${item.intendedUse || ""} ${item.narrativeContext || ""} ${item.queryContext?.activity || ""}`;
  if (BRAND_PROVIDERS.has(providerId)) return Boolean(item.brandName || [item.visualRole, item.mediaType, item.tier, item.assetClass, item.productionClass].some(value => /brand|logo/i.test(String(value || ""))));
  if (providerId === "nasa-3d") return item.mediaType === "model3d" && NASA_INTENT.test(intent);
  if (MODEL3D_PROVIDERS.has(providerId)) return item.mediaType === "model3d" || item.assetClass === "model3d" || /\b(?:hdr[ -]?i|texture|three[ -]?d|3d model|environment map)\b/i.test(intent);
  if (["nasa", "nasa-svs"].includes(providerId)) return NASA_INTENT.test(intent);
  return true;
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
