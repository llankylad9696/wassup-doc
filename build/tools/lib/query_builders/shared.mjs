import {createHash} from "node:crypto";
import {canonicalJson, contractHash, validateProviderContract, QUERY_WIDENING_STEPS} from "../provider_contracts.mjs";

export const APPROVED_WIDENING_STEPS = QUERY_WIDENING_STEPS;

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

function requirementQuery(requirement) {
  if (!requirement || typeof requirement !== "object" || Array.isArray(requirement)) throw new TypeError("typed requirement is required");
  const source = requirement.query ?? requirement.searchText ?? requirement.sourceContext ?? requirement.trigger ?? requirement.purpose;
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

export function buildFamilyVariants({requirement, providerId, contract, protectedContext, queryKind}) {
  const validation = validateProviderContract(contract);
  if (!validation.ok || contract.providerId !== providerId) throw new TypeError("provider contract is invalid or has a mismatched providerId");
  if (contract.routeState !== "QUALIFIED") throw new TypeError(`provider ${providerId} is not qualified`);
  const context = protectedContextFromRequirement(requirement, protectedContext);
  const negativeContext = context.exclusions;
  const query = boundedQuery(requirementQuery(requirement), context, contract.effectiveMaxQueryChars);
  const filters = normalizeFilters(requirement, contract);
  const cursor = requirement.cursor ?? null;
  if (cursor !== null && contract.pagination.style === "none") throw new TypeError("provider contract does not support cursor pagination");
  const id = requirement.requirementId ?? requirement.opportunityId ?? requirement.id;
  if (typeof id !== "string" || !id.trim()) throw new TypeError("requirementId is required");
  return [makeVariant({requirementId: id, providerId, contract, queryKind: queryKind || requirement.queryKind || "text", query, filters, context, negativeContext, cursor})];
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
  if (/wikidata|ncei|noaa|trove|dpla|logo-dev|brandfetch/i.test(providerId)) return "data";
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
