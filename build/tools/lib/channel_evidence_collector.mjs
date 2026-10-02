import fs from "node:fs";
import crypto from "node:crypto";
import {fileURLToPath} from "node:url";
import {validate as validateJsonSchema} from "./schema_check.mjs";

const schema = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../schemas/ChannelEvidenceV1.schema.json", import.meta.url)), "utf8"));
const sourceKinds = new Set(["public-page", "transcript", "metadata", "manual-note"]);
const observationTypes = new Set(["treatment", "pacing", "density", "overlay", "composition", "audio", "color", "typography"]);
const mediaKey = /(?:^media(?:refs?|url|path|file|bytes|hash|sha256|asset|download)$|^assets?(?:refs?|path|file|hash|sha256)$|^downloads?(?:refs?|path|file|hash|sha256)$|^localpath$|^filepath$|^bytes$|^contenthash$|^sha256$|^filehash$)/iu;
const directMediaUrl = /^https?:\/\/[^\s?#]+\.(?:mp4|mov|webm|mkv|mp3|wav|m4a|aac|jpg|jpeg|png|webp|gif)(?:[?#].*)?$/iu;
const embeddedDirectMediaUrl = /https?:\/\/[^\s"'<>)]*\.(?:mp4|mov|webm|mkv|mp3|wav|m4a|aac|jpg|jpeg|png|webp|gif)(?:[?#][^\s"'<>)]*)?/iu;
const localPath = /^(?:[a-z]:[\\/]|\\\\|\/|\.\.?[\\/])/iu;
const embeddedLocalPath = /(?:^|\s|["'])(?:[a-z]:[\\/]|\\\\|\.\.?[\\/]|\/(?!\/))[^\s"'<>)]*/iu;
const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
const lexical = (a, b) => String(a).localeCompare(String(b), "en");
const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).sort(lexical).map(key => [key, stable(value[key])])) : value;

export class ChannelEvidenceError extends Error {
  constructor(code, message, details = {}) { super(message); this.name = "ChannelEvidenceError"; this.code = code; this.details = details; }
}

function unsupported(value, path = "") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => unsupported(item, `${path}/${index}`));
    return;
  }
  if (!value || typeof value !== "object") {
    if (typeof value === "string" && (localPath.test(value) || embeddedLocalPath.test(value))) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Local media paths are not accepted at ${path}`, {path});
    if (typeof value === "string" && embeddedDirectMediaUrl.test(value)) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Direct media URLs are not accepted at ${path}`, {path});
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    const childPath = `${path}/${key}`;
    if (mediaKey.test(key) && key !== "mediaPolicy" && key !== "competitorMediaImported") throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Media import field is not accepted at ${childPath}`, {path: childPath});
    if (key === "uri" && typeof child === "string" && (!/^(?:https:\/\/|urn:channel-note:)/u.test(child) || directMediaUrl.test(child))) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Only public-page and channel-note provenance URIs are accepted at ${childPath}`, {path: childPath});
    unsupported(child, childPath);
  }
}

export function validateChannelEvidence(value) {
  const errors = [];
  try { unsupported(value); }
  catch (error) { return {ok: false, errors: [{path: error.details?.path || "", code: error.code || "UNSUPPORTED_EVIDENCE", message: error.message}]}; }
  if (value && Array.isArray(value.sourceRefs)) {
    for (const [index, source] of value.sourceRefs.entries()) {
      if (!sourceKinds.has(source?.kind)) errors.push({path: `/sourceRefs/${index}/kind`, code: "UNSUPPORTED_EVIDENCE", message: "Unsupported evidence source kind"});
      if (typeof source?.uri === "string" && directMediaUrl.test(source.uri)) errors.push({path: `/sourceRefs/${index}/uri`, code: "UNSUPPORTED_EVIDENCE", message: "Direct media URL is not provenance"});
    }
  }
  if (value && Array.isArray(value.observations)) {
    for (const [index, observation] of value.observations.entries()) {
      if (!(["competitor", "outlier"].includes(observation?.sourceType))) errors.push({path: `/observations/${index}/sourceType`, code: "UNSUPPORTED_EVIDENCE", message: "Unsupported evidence source type"});
      if (!observationTypes.has(observation?.observationType)) errors.push({path: `/observations/${index}/observationType`, code: "UNSUPPORTED_EVIDENCE", message: "Unsupported observation type"});
    }
  }
  errors.push(...validateJsonSchema(value, schema).map(message => ({path: message.split(":")[0], code: "INVALID_EVIDENCE", message})));
  if (value && Array.isArray(value.sourceRefs) && Array.isArray(value.observations)) {
    const sourceIds = new Set(value.sourceRefs.map(row => row?.sourceRefId));
    const observationIds = new Set();
    for (const [index, row] of value.observations.entries()) {
      if (observationIds.has(row?.observationId)) errors.push({path: `/observations/${index}/observationId`, code: "INVALID_EVIDENCE", message: "Observation IDs must be unique"});
      observationIds.add(row?.observationId);
      for (const ref of row?.sourceRefIds || []) if (!sourceIds.has(ref)) errors.push({path: `/observations/${index}/sourceRefIds`, code: "INVALID_EVIDENCE", message: `Unknown source reference ${ref}`});
    }
    const sourceRefIds = value.sourceRefs.map(row => row?.sourceRefId);
    if (new Set(sourceRefIds).size !== sourceRefIds.length) errors.push({path: "/sourceRefs", code: "INVALID_EVIDENCE", message: "Source reference IDs must be unique"});
  }
  return errors.length ? {ok: false, errors} : {ok: true, value};
}

export function collectChannelEvidence({channelId, sources, observations, policy = {}} = {}) {
  if (typeof channelId !== "string" || !channelId.trim() || !Array.isArray(sources) || !Array.isArray(observations) || !policy || typeof policy !== "object") {
    throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", "channelId, sources, observations, and policy are required");
  }
  if (policy.competitorMediaImported === true) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", "Competitor media import is prohibited");
  const sourceRefs = sources;
  unsupported({sources, observations, policy});
  for (const source of sourceRefs) if (!sourceKinds.has(source?.kind)) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Unsupported evidence source kind: ${String(source?.kind)}`);
  for (const observation of observations) {
    if (!["competitor", "outlier"].includes(observation?.sourceType)) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Unsupported evidence source type: ${String(observation?.sourceType)}`);
    if (!observationTypes.has(observation?.observationType)) throw new ChannelEvidenceError("UNSUPPORTED_EVIDENCE", `Unsupported observation type: ${String(observation?.observationType)}`);
  }
  const normalizedSources = clone(sourceRefs);
  const normalizedObservations = clone(observations);
  const collectedAt = policy.collectedAt || normalizedSources.map(row => row.accessedAt).sort(lexical).at(-1);
  const value = {schemaVersion: "ChannelEvidenceV1", evidencePackageId: policy.evidencePackageId || "pending", channelId,
    collectorVersion: policy.collectorVersion || "channel-evidence-collector-v1", collectedAt,
    sourceRefs: normalizedSources, observations: normalizedObservations, mediaPolicy: {competitorMediaImported: false}};
  value.sourceRefs = (value.sourceRefs || []).map(row => ({...row})).sort((a, b) => lexical(a.sourceRefId, b.sourceRefId));
  value.observations = (value.observations || []).map(row => {
    const observation = {...row, sourceRefIds: [...(row.sourceRefIds || [])].sort(lexical)};
    observation.signal = {...row.signal,
      treatmentIds: [...(row.signal?.treatmentIds || [])].sort(lexical),
      fallbackTreatmentIds: [...(row.signal?.fallbackTreatmentIds || [])].sort(lexical),
      requiredDataKinds: [...(row.signal?.requiredDataKinds || [])].sort(lexical),
      trigger: {...row.signal?.trigger, requiredFields: [...(row.signal?.trigger?.requiredFields || [])].sort(lexical)}};
    return observation;
  }).sort((a, b) => lexical(a.observationId, b.observationId));
  if (policy.evidencePackageId == null) value.evidencePackageId = `evidence-${crypto.createHash("sha256").update(JSON.stringify(stable({channelId, sources: value.sourceRefs, observations: value.observations}))).digest("hex").slice(0, 24)}`;
  const result = validateChannelEvidence(value);
  if (!result.ok) {
    const first = result.errors[0];
    throw new ChannelEvidenceError(first.code === "UNSUPPORTED_EVIDENCE" ? first.code : "INVALID_EVIDENCE", first.message, {errors: result.errors});
  }
  return value;
}
