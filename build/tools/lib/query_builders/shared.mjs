import {createHash} from "node:crypto";
import {canonicalJson, contractHash, validateProviderContract, QUERY_WIDENING_STEPS as APPROVED_WIDENING_STEPS} from "../provider_contracts.mjs";
import {profileQueries, providerQueryProfile} from "../provider_query_profiles.mjs";

export {APPROVED_WIDENING_STEPS};

const words = value => String(value || "").normalize("NFKC").trim().split(/\s+/u).filter(Boolean);
const unique = values => [...new Set(values.map(value => String(value).normalize("NFKC").trim()).filter(Boolean))];
const hash = value => createHash("sha256").update(JSON.stringify(canonicalJson(value))).digest("hex");

export function protectedContextFromRequirement(requirement, supplied) {
  const raw = supplied ?? requirement?.protectedContext;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new TypeError("protectedContext is required");
  const context = {
    mode: raw.mode ?? "structured",
    exactQuery: raw.exactQuery ?? null,
    entities: unique(raw.entities || []),
    places: unique(raw.places || []),
    eras: unique(raw.eras || []),
    exclusions: unique(raw.exclusions || []),
  };
  if (context.mode !== "structured" || context.exactQuery !== null) throw new TypeError("query builders require structured protectedContext");
  const exclusions = unique([...(context.exclusions || []), ...(requirement?.negativeContext || []).map(item => typeof item === "string" ? item : item?.mustAvoid).flat().filter(Boolean)]);
  return {...context, exclusions};
}

// P03 opportunity rows carry their searchable meaning in context (actions, claims) and a typed trigger object; the
// generic "purpose" sentence is boilerplate that only dilutes keyword search (W495, first live P04 2026-10-11).
function p03ContextText(requirement) {
  const context = requirement?.context;
  if (!context || typeof context !== "object" || Array.isArray(context) || !Array.isArray(context.entities)) return null;
  const actions = (context.actions || []).map(row => row?.label).filter(value => typeof value === "string" && value.trim());
  return actions.length ? actions.join(" ") : null;
}
function requirementQuery(requirement) {
  if (!requirement || typeof requirement !== "object" || Array.isArray(requirement)) throw new TypeError("typed requirement is required");
  const source = [requirement.query, requirement.searchText, requirement.sourceContext, requirement.trigger, p03ContextText(requirement), requirement.purpose].find(value => typeof value === "string" && value.trim());
  if (typeof source !== "string" || !source.trim()) throw new TypeError("requirement must provide query, searchText, sourceContext, trigger, or purpose text");
  return source.normalize("NFKC").replace(/\s+/gu, " ").trim();
}

function normalizeFilters(requirement, contract) {
  const filters = requirement.filters || {};
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) throw new TypeError("requirement.filters must be an object");
  const unsupported = Object.keys(filters).filter(key => !contract.filters.supported.includes(key));
  if (unsupported.length) throw new TypeError(`provider contract does not support filters: ${unsupported.sort().join(", ")}`);
  return Object.fromEntries(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)));
}

// One anchor of each kind per query: keyword search ANDs terms, so sending every entity, place and era of a beat (P03
// rows carry up to ~9) returns nothing or exceeds provider limits. Anchors most present in the beat's own text win; the
// requirement keeps its full context for downstream review. The variant's protectedContext is exactly what it carries,
// so admission still proves every carried anchor reaches the wire.
function beatText(requirement) {
  const context = requirement?.context || {};
  return [requirement?.purpose, requirement?.query, requirement?.searchText, ...(context.claims || []).map(row => row?.text), ...(context.actions || []).map(row => row?.label)]
    .filter(value => typeof value === "string").join(" ").toLocaleLowerCase();
}
function rankAnchors(values, text) {
  const score = value => words(value).filter(word => word.length >= 4 && text.includes(word.toLocaleLowerCase())).length;
  return values.map((value, index) => ({value, index, score: score(value)})).sort((a, b) => b.score - a.score || a.index - b.index).map(row => row.value);
}
export function compactProtectedContext(context, requirement, limit = null) {
  const text = beatText(requirement), overlaps = (a, b) => a.toLocaleLowerCase().includes(b.toLocaleLowerCase()) || b.toLocaleLowerCase().includes(a.toLocaleLowerCase());
  const entity = rankAnchors(context.entities, text)[0];
  const place = rankAnchors(context.places, text).find(value => !entity || !overlaps(value, entity));
  const era = context.eras[0];
  const pick = [entity ? ["entities", entity] : null, place ? ["places", place] : null, era ? ["eras", era] : null].filter(Boolean);
  // Fit the provider limit by dropping the era, then the place; never drop below one anchor.
  while (limit !== null && pick.length > 1 && pick.map(([, value]) => value).join(" ").length > limit) pick.splice(pick.length - 1, 1);
  const chosen = Object.fromEntries(pick);
  return {...context, entities: chosen.entities ? [chosen.entities] : [], places: chosen.places ? [chosen.places] : [], eras: chosen.eras ? [chosen.eras] : []};
}

function boundedQuery(query, protectedContext, limit) {
  if (limit === null) return query;
  const anchors = unique([...protectedContext.entities, ...protectedContext.places, ...protectedContext.eras]);
  const requiredText = anchors.join(" ");
  if (requiredText.length > limit) throw new RangeError("protected context exceeds effective query limit");
  const remaining = Math.max(0, limit - (requiredText ? requiredText.length + 1 : 0));
  const queryWords = words(query);
  const protectedWords = new Set(anchors.flatMap(words).map(word => word.toLocaleLowerCase()));
  const optional = [];
  for (const word of queryWords) {
    if (protectedWords.has(word.toLocaleLowerCase()) || optional.includes(word)) continue;
    const candidate = [...optional, word].join(" ");
    if (candidate.length <= remaining) optional.push(word);
  }
  const result = [...anchors, ...optional].join(" ").trim();
  if (!result) throw new RangeError("query is empty after enforcing protected context and limits");
  return result;
}

function anchorPlanQuery(query, requirement, fullContext, contract) {
  const hasNamedAnchors = fullContext.entities.length > 0 || fullContext.places.length > 0;
  const namesAnchor = term => query.toLocaleLowerCase().includes(term.toLocaleLowerCase());
  if (!hasNamedAnchors || fullContext.entities.some(namesAnchor) || fullContext.places.some(namesAnchor)) {
    return {query, context: fullContext};
  }
  const anchor = rankAnchors(fullContext.places, beatText(requirement))[0] || rankAnchors(fullContext.entities, beatText(requirement))[0];
  if (!anchor) return {query, context: fullContext};
  const anchoredQuery = `${anchor} ${query}`.replace(/\s+/gu, " ").trim();
  if (contract.effectiveMaxQueryChars !== null && anchoredQuery.length > contract.effectiveMaxQueryChars) return null;
  return {query: anchoredQuery, context: {...fullContext, entities: fullContext.entities.includes(anchor) ? [anchor] : [], places: fullContext.places.includes(anchor) ? [anchor] : [], eras: []}};
}

export function buildFamilyVariants({requirement, providerId, contract, protectedContext, queryKind}) {
  const validation = validateProviderContract(contract);
  if (!validation.ok || contract.providerId !== providerId) throw new TypeError("provider contract is invalid or has a mismatched providerId");
  if (contract.routeState !== "QUALIFIED") throw new TypeError(`provider ${providerId} is not qualified`);
  const fullContext = protectedContextFromRequirement(requirement, protectedContext);
  const filters = normalizeFilters(requirement, contract);
  const cursor = requirement.cursor ?? null;
  if (cursor !== null && contract.pagination.style === "none") throw new TypeError("provider contract does not support cursor pagination");
  const id = requirement.requirementId ?? requirement.opportunityId ?? requirement.id;
  if (typeof id !== "string" || !id.trim()) throw new TypeError("requirementId is required");
  const kind = queryKind || requirement.queryKind || "text";
  const profile = providerQueryProfile(providerId);
  if (profile && (kind === "archival" || kind === "stock") && requirement.verbatimLadderStep !== true) {
    const profiled = profileVariants({requirement, requirementId: id, providerId, contract, fullContext, filters, cursor, family: kind, profile});
    if (profiled) return profiled;
  }
  if (kind === "archival" || kind === "stock") {
    const planned = planVariants({requirement, requirementId: id, providerId, contract, fullContext, filters, cursor, family: kind});
    if (planned) return planned;
  }
  if (kind === "archival") return archivalVariants({requirement, requirementId: id, providerId, contract, fullContext, filters, cursor});
  const context = [fullContext.entities, fullContext.places, fullContext.eras].some(values => values.length > 1) ? compactProtectedContext(fullContext, requirement, contract.effectiveMaxQueryChars) : fullContext;
  const query = boundedQuery(requirementQuery(requirement), context, contract.effectiveMaxQueryChars);
  return [makeVariant({requirementId: id, providerId, contract, queryKind: kind, query, filters, context, negativeContext: context.exclusions, cursor})];
}

// W496: the shot's Opus visual plan supplies its search set. Archives get the literal subject, an establishing location and,
// for pre-2000 shots, archival era phrasing; stock libraries get the generic B-roll phrase and the location (plus the action
// for process shots) - the "Texas flyover" behaviour. A query that names requirement anchors carries exactly those anchors
// (admission proves they reach the wire); a planner phrase with none is sent as that exact query, and P05's visual judge
// checks every result against the plan's mustAvoid/era/place.
const planOf = requirement => requirement?.visualPlan;
const optionPlans = requirement => {
  const plan = planOf(requirement);
  if (plan?.schemaVersion !== "VisualPlanV2" || !Array.isArray(plan.options)) return [{visualPlan: plan, rank: null}];
  return plan.options.map(option => ({rank: option.rank, visualPlan: {
    ...plan, visualRole: option.sourceNeed.role, subject: option.sourceNeed.subject || plan.subject,
    era: option.sourceNeed.era || plan.era, queries: option.sourceNeed.searchSet,
  }}));
};
export const planQueryValues = requirement => [...new Set(optionPlans(requirement).flatMap(row => Object.values(row.visualPlan?.queries || {})).filter(value => typeof value === "string" && value.trim()))];
export function planShortShapeSources(requirement, queryKind = "archival") {
  const protectedContext = requirement?.inventoryQuery?.protectedContext || requirement?.protectedContext;
  const entities = Array.isArray(protectedContext?.entities) ? protectedContext.entities : (requirement?.context?.entities || []).map(row => row?.name);
  const places = Array.isArray(protectedContext?.places) ? protectedContext.places : (requirement?.context?.places || []).map(row => row?.label);
  return unique([...entities, ...places, ...(queryKind === "archival" ? [] : stockShortShapeSources(requirement))]);
}
// W681: archives (which AND every term) take short shapes only from a named entity/place; stock libraries keep the W496
// generic B-roll behaviour, whose short shapes come from the plan's literal/location phrase.
function stockShortShapeSources(requirement) {
  if (!["VisualPlanV1", "VisualPlanV2"].includes(requirement?.visualPlan?.schemaVersion)) return [];
  const plan = requirement.visualPlan.queries || {};
  const options = requirement.visualPlan.schemaVersion === "VisualPlanV2" ? requirement.visualPlan.options.flatMap(option => Object.values(option.sourceNeed?.searchSet || {})) : [];
  return [...new Set([[plan.literal || plan.location], options].flat().filter(value => typeof value === "string" && value.trim()))];
}
function planVariants({requirement, requirementId, providerId, contract, fullContext, filters, cursor, family}) {
  const plan = requirement.visualPlan;
  if (!plan?.queries || !["VisualPlanV1", "VisualPlanV2"].includes(plan.schemaVersion)) return null;
  const seen = new Set(), max = contract.effectiveMaxQueryChars, variants = [];
  for (const {visualPlan: optionPlan} of optionPlans(requirement)) {
    const historical = Number.isInteger(optionPlan.era?.toYear) && optionPlan.era.toYear < 2000;
    const kinds = family === "archival" ? ["literal", "location", ...(historical ? ["era"] : [])] : ["generic", "location", ...(optionPlan.visualRole === "process" ? ["action"] : [])];
    const optionRequirement = {...requirement, visualPlan: optionPlan};
    for (const key of kinds) {
      const planned = typeof optionPlan.queries[key] === "string" ? optionPlan.queries[key].normalize("NFKC").replace(/\s+/gu, " ").trim() : "";
      if (!planned) continue;
      const plannedAnchor = family === "archival" ? anchorPlanQuery(planned, optionRequirement, fullContext, contract) : {query: planned, context: fullContext};
      if (!plannedAnchor) continue;
      const {query, context: anchorContext} = plannedAnchor, identity = query.toLocaleLowerCase();
      if (seen.has(identity) || (max !== null && query.length > max)) continue;
      seen.add(identity);
      const carried = {...anchorContext, entities: anchorContext.entities.filter(term => query.toLocaleLowerCase().includes(term.toLocaleLowerCase())), places: anchorContext.places.filter(term => query.toLocaleLowerCase().includes(term.toLocaleLowerCase())), eras: anchorContext.eras.filter(term => query.toLocaleLowerCase().includes(term.toLocaleLowerCase()))};
      const anchored = carried.entities.length + carried.places.length + carried.eras.length > 0;
      const context = anchored ? carried : {mode: "exact-query", exactQuery: query, entities: [], places: [], eras: [], exclusions: []};
      variants.push(makeVariant({requirementId, providerId, contract, queryKind: family, query, filters, context, negativeContext: context.exclusions, cursor}));
    }
  }
  return variants.length ? variants : null;
}

// W535: the provider's own probe-derived profile decides its query shapes. A variant carries exactly the anchors its
// query names (admission proves they reach the wire); a query naming none is sent as that exact query. P05 reviews every
// candidate against the requirement's full context.
function profileVariants({requirement, requirementId, providerId, contract, fullContext, filters, cursor, family, profile}) {
  const text = beatText(requirement), max = contract.effectiveMaxQueryChars;
  const entity = rankAnchors(fullContext.entities, text)[0] || "", place = rankAnchors(fullContext.places, text)[0] || "";
  const plans = optionPlans(requirement), variants = [];
  for (const {visualPlan} of plans) {
    const part = profileVariantsForPlan({requirement: {...requirement, visualPlan}, requirementId, providerId, contract, fullContext, filters, cursor, family, profile});
    if (part) variants.push(...part);
  }
  const seen = new Set();
  return variants.filter(variant => {const key = `${variant.queryKind}\0${variant.query.toLocaleLowerCase()}`; if(seen.has(key)) return false; seen.add(key); return true;});
}

function profileVariantsForPlan({requirement, requirementId, providerId, contract, fullContext, filters, cursor, family, profile}) {
  const text = beatText(requirement), max = contract.effectiveMaxQueryChars;
  const entity = rankAnchors(fullContext.entities, text)[0] || "", place = rankAnchors(fullContext.places, text)[0] || "";
  const plan = requirement.visualPlan?.queries || {};
  if (family !== "archival") return stockProfileVariants({requirement, requirementId, providerId, contract, fullContext, filters, cursor, family, profile, entity, place, plan});
  const variants = profileQueries(profile, {plan, entity, place, era: fullContext.eras[0] || ""}).flatMap(({shape, query}) => {
    const shortShape = /\.(?:1word|2words)$/.test(shape);
    // A short archival shape is sent only when its words begin a named entity/place (e.g. literal.2words "Hoover Dam");
    // a fragment of a plan phrase ("Black Canyon" of "Black Canyon aerial") is never sent alone.
    const sources = shape.startsWith("entity.") ? [entity] : shape.startsWith("place.") ? [place] : [...fullContext.entities, ...fullContext.places];
    if (shortShape && !sources.some(source => source && source.toLocaleLowerCase().startsWith(query.toLocaleLowerCase()))) return [];
    const withAnchor = anchorPlanQuery(query, requirement, fullContext, contract);
    if (!withAnchor || (max !== null && withAnchor.query.length > max)) return [];
    const finalQuery = withAnchor.query;
    const carried = {...withAnchor.context, entities: withAnchor.context.entities.filter(term => finalQuery.toLocaleLowerCase().includes(term.toLocaleLowerCase())), places: withAnchor.context.places.filter(term => finalQuery.toLocaleLowerCase().includes(term.toLocaleLowerCase())), eras: withAnchor.context.eras.filter(term => finalQuery.toLocaleLowerCase().includes(term.toLocaleLowerCase()))};
    const hasContext = carried.entities.length + carried.places.length + carried.eras.length > 0;
    const context = hasContext ? carried : {mode: "exact-query", exactQuery: finalQuery, entities: [], places: [], eras: [], exclusions: []};
    return [makeVariant({requirementId, providerId, contract, queryKind: family, query: finalQuery, filters, context, negativeContext: context.exclusions, cursor})];
  });
  return variants.length ? variants : null;
}

// Stock profiles keep the pre-W681 rule: an anchor-free query is admitted only when it is one of the shot plan's own phrases
// or a short prefix of its source. A documented short-query shape carries only its literal words; exact-query mode preserves
// that wire query without claiming an anchor it does not contain.
function stockProfileVariants({requirement, requirementId, providerId, contract, fullContext, filters, cursor, family, profile, entity, place, plan}) {
  const max = contract.effectiveMaxQueryChars, shortSources = stockShortShapeSources(requirement);
  const variants = profileQueries(profile, {plan, entity, place, era: fullContext.eras[0] || ""}).flatMap(({shape, query}) => {
    if (max !== null && query.length > max) return [];
    const carried = {...fullContext, entities: fullContext.entities.filter(term => query.includes(term)), places: fullContext.places.filter(term => query.includes(term)), eras: fullContext.eras.filter(term => query.includes(term))};
    const anchored = carried.entities.length + carried.places.length + carried.eras.length > 0;
    const shortShape = /.(?:1word|2words)$/.test(shape);
    const source = shape.startsWith("entity.") ? entity : shape.startsWith("place.") ? place : shortSources[0] || "";
    if (!anchored && !planQueryValues(requirement).includes(query) && !(shortShape && source.toLocaleLowerCase().startsWith(query.toLocaleLowerCase()))) return [];
    const context = anchored ? carried : {mode: "exact-query", exactQuery: query, entities: [], places: [], eras: [], exclusions: []};
    return [makeVariant({requirementId, providerId, contract, queryKind: family, query, filters, context, negativeContext: context.exclusions, cursor})];
  });
  return variants.length ? variants : null;
}

// Archive search engines AND every term. Live recall 2026-10-12 (IA / Smithsonian / Europeana / Commons hits):
// "Lake Mead shoreline Arizona 1932 reservoir level falling" 0/0/0/0; "Lake Mead shoreline Arizona" 2/178/0/57;
// "Lake Mead" 790/404/4/2861. So archival queries carry anchors only - entity + place, then the entity alone - with no
// beat filler and no era term; the requirement's full context (era included) is still what P05 reviews each candidate against.
function archivalVariants({requirement, requirementId, providerId, contract, fullContext, filters, cursor}) {
  const compact = compactProtectedContext(fullContext, requirement, contract.effectiveMaxQueryChars);
  const ladder = [{...compact, eras: []}];
  if (compact.entities.length && compact.places.length) ladder.push({...compact, places: [], eras: []});
  const seen = new Set();
  const variants = ladder.flatMap(context => {
    const query = [...context.entities, ...context.places].join(" ").trim();
    if (!query || seen.has(query) || (contract.effectiveMaxQueryChars !== null && query.length > contract.effectiveMaxQueryChars)) return [];
    seen.add(query);
    return [makeVariant({requirementId, providerId, contract, queryKind: "archival", query, filters, context, negativeContext: context.exclusions, cursor})];
  });
  if (variants.length) return variants;
  // No entity or place anchor: the era is the only subject this beat carries.
  return [makeVariant({requirementId, providerId, contract, queryKind: "archival", query: boundedQuery(requirementQuery(requirement), compact, contract.effectiveMaxQueryChars), filters, context: compact, negativeContext: compact.exclusions, cursor})];
}

export function makeVariant({requirementId, providerId, contract, queryKind, query, filters, context, negativeContext, cursor}) {
  const normalizedFilters = Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)).map(([name, value]) => ({name, value: typeof value === "string" ? value : JSON.stringify(canonicalJson(value))}));
  const core = {
    schemaVersion: "1.0.0", requirementId, providerId, queryKind, query, filters: normalizedFilters,
    protectedContext: context, negativeContext: unique(negativeContext),
    documentedMaxQueryChars: contract.documentedMaxQueryChars,
    effectiveMaxQueryChars: contract.effectiveMaxQueryChars,
    contractHash: contractHash(contract), cursor: cursor ?? null,
  };
  const canonicalKey = hash(core);
  return {schemaVersion: "1.0.0", variantId: canonicalKey.slice(0, 24), ...core, canonicalKey};
}

export function widenFamilyVariant({previous, step, contract, queryTransform}) {
  if (!previous || typeof previous !== "object") throw new TypeError("previous query variant is required");
  if (!APPROVED_WIDENING_STEPS.includes(step)) throw new TypeError(`unapproved widening step: ${String(step)}`);
  const validation = validateProviderContract(contract);
  if (!validation.ok || contract.providerId !== previous.providerId) throw new TypeError("widening requires the matching valid provider contract");
  if (contract.routeState !== "QUALIFIED" || previous.contractHash !== contractHash(contract)) throw new TypeError("widening requires the current qualified contract");
  const approved = contract.query?.wideningSteps;
  if (!Array.isArray(approved) || !approved.includes(step)) throw new TypeError(`widening step is not approved by ${contract.providerId} contract`);
  const query = queryTransform(previous.query, step, previous.protectedContext, contract);
  if (query === previous.query) throw new TypeError(`widening step ${step} is a duplicate or makes no change`);
  const bounded = boundedQuery(query, previous.protectedContext, contract.effectiveMaxQueryChars);
  return makeVariant({
    requirementId: previous.requirementId, providerId: previous.providerId, contract,
    queryKind: previous.queryKind, query: bounded,
    filters: Object.fromEntries(previous.filters.map(filter => [filter.name, filter.value])),
    context: previous.protectedContext, negativeContext: previous.negativeContext, cursor: previous.cursor,
  });
}

export function contractFamily(contract) {
  const kind = String(contract?.engineSafetyClass || "").toLowerCase();
  const providerId = String(contract?.providerId || "");
  if (/map|geo|earth|usgs-3dep|natural-earth|protomaps/i.test(providerId)) return "map";
  // DPLA and Trove are keyword searches of library/archive items: archival text queries keep protected context (W653).
  if (/dpla|trove/i.test(providerId)) return "archival";
  if (/wikidata|ncei|noaa|logo-dev|brandfetch/i.test(providerId)) return "data";
  if (kind === "map") return "map";
  if (kind === "data" || kind === "logoDomain") return "data";
  if (kind === "stock") return "stock";
  if (kind === "audio") return "audio";
  if (kind === "model3d" || kind === "nasa3d" || kind === "polyhaven") return "model3d";
  if (["archival", "institutional", "video"].includes(kind)) return "archival";
  throw new TypeError(`no query builder family is declared for provider ${providerId || "unknown"}`);
}

export function widenText(previous, step, protectedContext, contract) {
  if (step === "add-approved-synonyms") {
    const approved = contract?.query?.approvedSynonyms;
    if (!approved || typeof approved !== "object" || Array.isArray(approved)) return previous;
    const terms = words(previous);
    const additions = [];
    for (const [term, alternatives] of Object.entries(approved).sort(([a], [b]) => a.localeCompare(b))) {
      if (!terms.some(word => word.toLocaleLowerCase() === term.toLocaleLowerCase())) continue;
      for (const synonym of alternatives) if (!terms.some(word => word.toLocaleLowerCase() === synonym.toLocaleLowerCase()) && !additions.some(word => word.toLocaleLowerCase() === synonym.toLocaleLowerCase())) additions.push(synonym);
    }
    return additions.length ? [...terms, ...additions].join(" ") : previous;
  }
  return previous;
}
