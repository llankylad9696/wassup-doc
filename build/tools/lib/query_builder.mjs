import {createHash} from "node:crypto";
import {canonicalJson, validateProviderContract} from "./provider_contracts.mjs";
import {contractFamily, APPROVED_WIDENING_STEPS} from "./query_builders/shared.mjs";
import * as archival from "./query_builders/archival.mjs";
import * as stock from "./query_builders/stock.mjs";
import * as map from "./query_builders/map.mjs";
import * as data from "./query_builders/data.mjs";
import * as model3d from "./query_builders/model3d.mjs";
import * as audio from "./query_builders/audio.mjs";

const BUILDERS = Object.freeze({archival, stock, map, data, model3d, audio});
const hash = value => createHash("sha256").update(JSON.stringify(canonicalJson(value))).digest("hex");
const CORE_KEYS = ["schemaVersion", "requirementId", "providerId", "queryKind", "query", "filters", "protectedContext", "negativeContext", "documentedMaxQueryChars", "effectiveMaxQueryChars", "contractHash", "cursor"];

function canonicalCore(variant) {
  return Object.fromEntries(CORE_KEYS.map(key => [key, variant[key]]));
}

export function canonicalQueryKey(variant) {
  if (!variant || typeof variant !== "object" || Array.isArray(variant)) throw new TypeError("query variant must be an object");
  return hash(canonicalCore(variant));
}

export function validateQueryVariant(value) {
  const errors = [];
  const required = [...CORE_KEYS.slice(0, 1), "variantId", ...CORE_KEYS.slice(1), "canonicalKey"];
  if (!value || typeof value !== "object" || Array.isArray(value)) return {ok: false, errors: ["query variant must be an object"]};
  if (Object.keys(value).length !== required.length || Object.keys(value).some(key => !required.includes(key))) errors.push("query variant has missing or additional properties");
  for (const key of required) if (!Object.hasOwn(value, key)) errors.push(`missing ${key}`);
  if (value.schemaVersion !== "1.0.0") errors.push("schemaVersion must be 1.0.0");
  for (const key of ["variantId", "requirementId", "providerId", "queryKind", "query"]) if (typeof value[key] !== "string" || !value[key].trim()) errors.push(`${key} must be a nonempty string`);
  if (!Array.isArray(value.filters) || value.filters.some(item => !item || typeof item !== "object" || Object.keys(item).length !== 2 || typeof item.name !== "string" || !item.name.trim() || typeof item.value !== "string")) errors.push("filters must be named string pairs");
  const context = value.protectedContext;
  if (!context || typeof context !== "object" || Array.isArray(context) || Object.keys(context).length !== 6 || !["mode", "exactQuery", "entities", "places", "eras", "exclusions"].every(key => Object.hasOwn(context, key))) {
    errors.push("protectedContext must match QueryVariantV1");
  } else {
    if (!new Set(["structured", "exact-query"]).has(context.mode)) errors.push("protectedContext.mode is invalid");
    if ((context.mode === "structured" && context.exactQuery !== null) || (context.mode === "exact-query" && (context.exactQuery !== value.query || ["entities", "places", "eras", "exclusions"].some(key => context[key]?.length)))) errors.push("protectedContext exact query is inconsistent");
    for (const key of ["entities", "places", "eras", "exclusions"]) if (!Array.isArray(context[key]) || context[key].some(item => typeof item !== "string" || !item.trim()) || new Set(context[key]).size !== context[key].length) errors.push(`protectedContext.${key} must be unique nonempty strings`);
    if (context.mode === "structured" && ["entities", "places", "eras"].some(key => Array.isArray(context[key]) && context[key].some(anchor => !String(value.query || "").includes(anchor)))) errors.push("query does not preserve every protected entity, place, and era");
  }
  if (!Array.isArray(value.negativeContext) || value.negativeContext.some(item => typeof item !== "string" || !item.trim()) || new Set(value.negativeContext).size !== value.negativeContext.length) errors.push("negativeContext must be unique nonempty strings");
  if (context && Array.isArray(context.exclusions) && JSON.stringify(context.exclusions) !== JSON.stringify(value.negativeContext)) errors.push("negativeContext must preserve all protected exclusions");
  for (const key of ["documentedMaxQueryChars", "effectiveMaxQueryChars"]) if (!(value[key] === null || (Number.isSafeInteger(value[key]) && value[key] > 0))) errors.push(`${key} must be null or a positive integer`);
  if (value.documentedMaxQueryChars !== null && value.effectiveMaxQueryChars !== null && value.effectiveMaxQueryChars > value.documentedMaxQueryChars) errors.push("effectiveMaxQueryChars exceeds documentedMaxQueryChars");
  if (value.effectiveMaxQueryChars !== null && typeof value.query === "string" && value.query.length > value.effectiveMaxQueryChars) errors.push("query exceeds effectiveMaxQueryChars");
  if (!/^[a-f0-9]{64}$/.test(String(value.contractHash || ""))) errors.push("contractHash must be a SHA-256 digest");
  if (!/^[a-f0-9]{64}$/.test(String(value.canonicalKey || "")) || value.canonicalKey !== canonicalQueryKey(value)) errors.push("canonicalKey does not match canonical variant content");
  if (value.variantId !== value.canonicalKey?.slice(0, 24)) errors.push("variantId does not match canonicalKey");
  if (value.cursor !== null && typeof value.cursor !== "string" && !Number.isSafeInteger(value.cursor)) errors.push("cursor must be string, integer, or null");
  if (Array.isArray(value.filters) && JSON.stringify(value.filters) !== JSON.stringify([...value.filters].sort((a, b) => String(a?.name).localeCompare(String(b?.name))))) errors.push("filters must be canonically ordered");
  return {ok: errors.length === 0, errors};
}

export function buildQueryVariants({requirement, providerId, contract, protectedContext} = {}) {
  const validation = validateProviderContract(contract);
  if (!validation.ok || contract.providerId !== providerId) throw new TypeError(`invalid provider contract: ${validation.errors.join("; ") || "provider identity mismatch"}`);
  const family = contractFamily(contract);
  const variants = BUILDERS[family].build({requirement, providerId, contract, protectedContext});
  for (const variant of variants) {
    const result = validateQueryVariant(variant);
    if (!result.ok) throw new TypeError(`provider query builder emitted an invalid QueryVariantV1: ${result.errors.join("; ")}`);
  }
  return variants;
}

export function widenQueryVariant({previous, step, contract} = {}) {
  if (!APPROVED_WIDENING_STEPS.includes(step)) throw new TypeError(`widening step is not enumerated: ${String(step)}`);
  const result = validateQueryVariant(previous);
  if (!result.ok) throw new TypeError(`previous query variant is invalid: ${result.errors.join("; ")}`);
  const family = contractFamily(contract);
  const variant = BUILDERS[family].widen({previous, step, contract});
  const validation = validateQueryVariant(variant);
  if (!validation.ok) throw new TypeError(`widened query variant is invalid: ${validation.errors.join("; ")}`);
  if (variant.canonicalKey === previous.canonicalKey) throw new TypeError("widening produced a duplicate query variant");
  return variant;
}
