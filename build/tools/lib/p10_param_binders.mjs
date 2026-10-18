// Engine-owned treatment parameters (2026-10-18 rehearsal: 110 of 279 P07 picks could never satisfy their required params at P10 -
// camera moves lacked `source`, title cards lacked `title`, designed scenes lacked `cardHeadline` - and degraded to the still-motion
// safety net). One module decides which required params the engine binds and binds them, so P07 only offers treatments P10 can render
// (unboundRequiredParams) and P10 fills exactly those params (bindEngineParams). No text is invented: titles come from the beat's own
// script context (place, named entity, claim), sources from the P08-materialized asset and its CandidateV2 rights record.
import {COORDINATE_TREATMENT_BINDINGS} from "./p_data_values.mjs";

const TEXT_LIMITS = Object.freeze({title: 80, label: 80, cardHeadline: 180});
const textFor = (name, rule, opportunities) => contextText(opportunities, Math.min(TEXT_LIMITS[name], Number(rule?.maxLength) || TEXT_LIMITS[name]), {claimFirst: name === "cardHeadline"});
const MEDIA_KINDS = new Set(["image", "video", "photo", "document"]);
const text = value => typeof value === "string" && value.trim() ? value.trim() : null;
const autoFilled = rule => rule && (Array.isArray(rule.enum) && rule.enum.length > 0 || Object.hasOwn(rule, "const") || Object.hasOwn(rule, "default"));

/** The beat's own script text for an on-screen title: a place, then a proper-named entity, then a claim short enough to show whole
 * (a card headline leads with the claim). */
export function contextText(opportunities = [], maxLength = 80, {claimFirst = false} = {}) {
  const contexts = (opportunities || []).map(row => row?.context || {});
  const names = [
    ...contexts.flatMap(context => (context.places || []).map(row => row?.label)),
    ...contexts.flatMap(context => (context.entities || []).filter(row => row?.type !== "object" && /^\p{Lu}/u.test(String(row?.name || ""))).map(row => row?.name)),
  ], claims = contexts.flatMap(context => (context.claims || []).map(row => row?.text));
  const candidates = claimFirst ? [...claims, ...names] : [...names, ...claims];
  return candidates.map(text).find(value => value && value.length <= maxLength) || null;
}

/** Required params of `treatment` that neither the schema (enum/const/default) nor an engine binder can supply for this candidate. */
export function unboundRequiredParams({treatment, candidateKind, opportunities = []} = {}) {
  const schema = treatment?.paramsSchema;
  if (!schema || candidateKind === "designed") return []; // a designed beat is materialized whole by p_designed_assets
  const coordinate = new Set(COORDINATE_TREATMENT_BINDINGS[treatment.id]?.names || []);
  return (schema.required || []).filter(name => {
    const rule = schema.properties?.[name];
    if (autoFilled(rule) || coordinate.has(name)) return false;
    if (name === "source" && MEDIA_KINDS.has(candidateKind)) return !mediaSourceSchemaBindable(rule);
    if (Object.hasOwn(TEXT_LIMITS, name)) return !textFor(name, rule, opportunities);
    return true;
  });
}

const SOURCE_FIELDS = new Set(["sourceId", "citation", "sha256", "sourceType", "rightsReceipt"]);
function mediaSourceSchemaBindable(rule) {
  return rule?.type === "object" && (rule.required || []).every(field => SOURCE_FIELDS.has(field));
}

function citationFor(candidate) {
  const rights = candidate?.rights || {};
  const parts = [text(candidate?.providerId), text(rights.license) && String(rights.license).toUpperCase(), text(rights.evidenceUri) || text(candidate?.sourceUrl)].filter(Boolean);
  const value = parts.join(" · ");
  return value.length >= 8 ? value.slice(0, 300) : null;
}

/**
 * Fill the engine-owned required params of a media beat. `asset` is the beat's P08 AssetMaterializationManifestV1 row, `candidate` its
 * CandidateV2. Params the editor already set are kept; anything that cannot be bound stays absent so P10 validation records it.
 */
export function bindEngineParams({treatment, beat, opportunities = [], asset = null, candidate = null} = {}) {
  const schema = treatment?.paramsSchema, present = new Map((beat?.parameterOptions || []).map(row => [row?.name, row])), bound = [];
  const add = (name, value) => { if (value === null || value === undefined || present.has(name)) return; present.set(name, {name, value}); bound.push(name); };
  for (const name of schema?.required || []) {
    const rule = schema.properties?.[name];
    if (name === "source" && asset && mediaSourceSchemaBindable(rule)) {
      const citation = citationFor(candidate), allowed = new Set(Object.keys(rule.properties || {}));
      if (!citation || !/^[a-f0-9]{64}$/.test(String(asset.sourceHash || ""))) continue;
      const source = {sourceId: String(asset.candidateId).slice(0, 160), citation, sha256: asset.sourceHash, sourceType: candidate?.mediaType || asset.kind, rightsReceipt: asset.rightsReceiptHash};
      add(name, Object.fromEntries(Object.entries(source).filter(([key, value]) => allowed.has(key) && typeof value === "string" && value)));
    } else if (Object.hasOwn(TEXT_LIMITS, name)) {
      add(name, textFor(name, rule, opportunities));
    } else if (rule && Object.hasOwn(rule, "const")) add(name, rule.const);
  }
  return {parameterOptions: [...present.values()], bound};
}

// The one map from a candidate's media kind to the treatment assetClasses that accept it (also P12 seam repair). A treatment is
// offered only for media it declares: object-3d takes a 3D model, never a photo or a clip (2026-10-18 rehearsal: P07 put object-3d
// on stills and videos because nothing upstream compared assetClasses with the candidate's kind).
export const MEDIA_CLASSES = Object.freeze({
  video: Object.freeze(["video", "archival-video"]),
  image: Object.freeze(["image", "photo", "document", "archival-image", "reviewed-media"]),
  model3d: Object.freeze(["3d", "model", "glb", "gltf"]),
});
const KIND_ALIASES = Object.freeze({photo: "image", document: "image", footage: "video", model: "model3d", "3d": "model3d", glb: "model3d", gltf: "model3d"});
export function mediaClassesFor(candidateKind) { return MEDIA_CLASSES[KIND_ALIASES[candidateKind] || candidateKind] || null; }

/** Why the engine cannot offer `treatment` on this candidate: [] when it can (asset class accepted and every required param bound). */
export function engineOfferBlockers({treatment, candidateKind, opportunities = []} = {}) {
  if (!treatment || candidateKind === "designed") return [];
  const classes = mediaClassesFor(candidateKind);
  if (!classes || !(treatment.assetClasses || []).some(name => classes.includes(name))) return [`assetClass:${candidateKind ?? "unknown"}`];
  return unboundRequiredParams({treatment, candidateKind, opportunities}).map(name => `param:${name}`);
}
