import {renderGraphHash} from "./render_graph.mjs";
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
export function unboundRequiredParams({treatment, candidateKind, opportunities = [], derivations = {}} = {}) {
  const schema = treatment?.paramsSchema;
  if (!schema || candidateKind === "designed") return []; // a designed beat is materialized whole by p_designed_assets
  const coordinate = new Set(COORDINATE_TREATMENT_BINDINGS[treatment.id]?.names || []);
  return (schema.required || []).filter(name => {
    const rule = schema.properties?.[name];
    if (autoFilled(rule) || coordinate.has(name)) return false;
    if (name === "source" && MEDIA_KINDS.has(candidateKind)) return !mediaSourceSchemaBindable(rule);
    if (Object.hasOwn(TEXT_LIMITS, name)) return !textFor(name, rule, opportunities);
    if (["image", "photo"].includes(candidateKind) && ["depthMap", "foregroundFile", "foregroundSha256"].includes(name)) return derivations.ready !== true;
    if (name === "target") return !subjectName(opportunities) || derivations.groundingReady !== true;
    if (name === "heroMoment" && treatment.id === "camera-dolly-zoom") return false;
    if (name === "focusPlanes" && treatment.id === "rack-focus") return distinctSubjects(opportunities).length < 2;
    if (name === "points" && treatment.id === "outline-draw") return !subjectName(opportunities) || derivations.groundingReady !== true;
    if (name === "pathPoints" && treatment.id === "hw-path-text") return !subjectName(opportunities) || derivations.groundingReady !== true;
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
function distinctSubjects(opportunities = []) {
  const contexts = opportunities.map(row => row?.context || {});
  return [...new Set([
    ...contexts.flatMap(context => (context.places || []).map(row => text(row?.label))),
    ...contexts.flatMap(context => (context.entities || []).filter(row => row?.type !== "object" && /^\p{Lu}/u.test(String(row?.name || ""))).map(row => text(row?.name))),
  ].filter(Boolean))];
}
function subjectName(opportunities = []) { return distinctSubjects(opportunities)[0] || null; }

export function bindEngineParams({treatment, beat, opportunities = [], asset = null, candidate = null, derivation = null, target = null} = {}) {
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
    } else if (["depthMap", "foregroundFile", "foregroundSha256"].includes(name) && derivation?.status === "DERIVED") {
      const values = {depthMap: derivation.depthMap, foregroundFile: derivation.foregroundFile, foregroundSha256: derivation.foregroundSha256};
      add(name, values[name]);
    } else if (name === "target" && target && derivation?.status !== "FAILED") {
      const points=[[target.x,target.y],[target.x+target.w,target.y],[target.x+target.w,target.y+target.h],[target.x,target.y+target.h]];
      add(name, treatment.id === "outline-draw" ? {...target,points} : target);
    } else if (name === "points" && target && treatment.id === "outline-draw") {
      add(name, [[target.x,target.y],[target.x+target.w,target.y],[target.x+target.w,target.y+target.h],[target.x,target.y+target.h]]);
    } else if (name === "pathPoints" && target && treatment.id === "hw-path-text") {
      add(name, [[target.x,target.y],[target.x+target.w,target.y]]);
    } else if (name === "heroMoment" && treatment.id === "camera-dolly-zoom") {
      add(name, true);
    } else if (name === "focusPlanes" && treatment.id === "rack-focus") {
      const names = distinctSubjects(opportunities);
      if (names.length >= 2) add(name, names.slice(0,2).map(label => ({label,sourceId:String(asset?.candidateId || asset?.assetId || "source")})));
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
export function engineOfferBlockers({treatment, candidateKind, opportunities = [], derivations = {}} = {}) {
  if (!treatment || candidateKind === "designed") return [];
  const classes = mediaClassesFor(candidateKind);
  if (!classes || !(treatment.assetClasses || []).some(name => classes.includes(name))) return [`assetClass:${candidateKind ?? "unknown"}`];
  return unboundRequiredParams({treatment, candidateKind, opportunities, derivations}).map(name => `param:${name}`);
}

/** Rebind renderer source and layer params after P10 enhancement changes selected still bytes. */
export function rebindToFinalMedia({renderGraph, assetManifest, layersByAsset = {}} = {}) {
  const assets = new Map((assetManifest?.assets || []).map(row => [row.assetId, row]));
  const graph = structuredClone(renderGraph);
  for (const node of graph?.nodes || []) {
    if (!node.assetId || !node.treatmentParameters?.source) continue;
    const asset = assets.get(node.assetId);
    if (!asset || asset.sourceHash === node.sourceHash && !layersByAsset[node.assetId]) continue;
    node.treatmentParameters.source.sha256 = node.sourceHash;
    const layers = layersByAsset[node.assetId];
    if (layers) Object.assign(node.treatmentParameters, {
      ...(node.treatmentParameters.depthMap ? {depthMap: layers.depthMap} : {}),
      ...(node.treatmentParameters.foregroundFile ? {foregroundFile: layers.foregroundFile} : {}),
      ...(node.treatmentParameters.foregroundSha256 ? {foregroundSha256: layers.foregroundSha256} : {}),
    });
    node.treatmentParametersHash = renderGraphHash(node.treatmentParameters);
  }
  return graph;
}
