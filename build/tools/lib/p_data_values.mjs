import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validate} from "./schema_check.mjs";
import {EVIDENCE_FED_DATA_KINDS, NON_ROUTED_DATA_KINDS, TRANSIENT_ATTEMPT_CODES, canonicalHash, loadDataSourceRegistry, selectDataSources, resolveDataKind, DataSourceError} from "./data_source_router.mjs";
import {resolveSourcePagePair} from "./source_page_pairs.mjs";

const schema = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../../schemas/DataValueSetV1.schema.json", import.meta.url)), "utf8"));
const fail = (code, message) => Object.assign(new Error(message), {code});
const isObject = value => value && typeof value === "object" && !Array.isArray(value);
const unique = values => [...new Set(values)];
const byId = (a, b) => a.valueId.localeCompare(b.valueId);

export const COORDINATE_TREATMENT_BINDINGS = Object.freeze({
  "map-locator": Object.freeze({minPoints: 1, maxPoints: null, names: Object.freeze(["coordinateCrs", "dataValueBinding", "label", "targetCamera", "wideCamera"])}),
  "map-route": Object.freeze({minPoints: 2, maxPoints: 128, names: Object.freeze(["coordinateCrs", "dataValueBinding", "coordinates", "startLabel", "endLabel"])}),
  "map-choropleth": Object.freeze({minPoints: 1, maxPoints: 96, names: Object.freeze(["coordinateCrs", "dataValueBinding", "regions", "regionIdProperty", "legendTitle", "sourceLine"])}),
  "globe-corridor": Object.freeze({minPoints: 2, maxPoints: 17, names: Object.freeze(["coordinateCrs", "dataValueBinding", "arcs", "regions"])})
});

export function valueIdFor({opportunityId, dataKind, refId}) {
  return `dv-${canonicalHash({opportunityId, dataKind, refId: refId ?? null}).slice(0, 24)}`;
}

export function sealDataValueRow(row) {
  const {valueHash: _old, ...rest} = row;
  const sealed = {...rest, valueId: valueIdFor(rest)};
  return {...sealed, valueHash: canonicalHash(sealed)};
}

export function sealDataValueSet({episodeId, runId, registryHash, values}) {
  const set = {schemaVersion: "DataValueSetV1", episodeId, runId, registryHash, values: [...values].sort(byId)};
  return {...set, dataValueSetHash: canonicalHash(set)};
}

export function validateDataValueSet(value, {episodeId, runId} = {}) {
  const errors = validate(value, schema);
  if (episodeId !== undefined && value?.episodeId !== episodeId) errors.push("episodeId does not match current episode");
  if (runId !== undefined && value?.runId !== runId) errors.push("runId does not match current run");
  if (Array.isArray(value?.values)) {
    for (let index = 0; index < value.values.length; index += 1) {
      const row = value.values[index];
      if (index > 0 && value.values[index - 1].valueId >= row.valueId) errors.push("valueIds must be strictly ascending and unique");
      if (row.valueId !== valueIdFor(row)) errors.push(`value ${row.valueId} identity does not recompute`);
      const {valueHash, ...rest} = row;
      if (valueHash !== canonicalHash(rest)) errors.push(`value ${row.valueId} hash does not recompute`);
      if (row.status === "RESOLVED" && !["coordinates", "paired-media"].includes(row.dataKind)) errors.push(`resolved value ${row.valueId} has unsupported dataKind`);
      if (row.status === "RESOLVED" && row.dataKind === "paired-media") {
        const value = row.value, states = value?.states;
        if (!value || !/^[a-f0-9]{24}$/.test(value.pairId || "") || !value.placeId || !value.subjectId || !/^vp-[a-f0-9]{16}$/.test(value.viewpointId || "") || !/^https:\/\//.test(value.pageUrl || "") || String(value.citation || "").length < 8 || !/^[a-f0-9]{64}$/.test(value.pageSha256 || "") || !Array.isArray(states) || states.length !== 2 || states[0]?.role !== "before" || states[1]?.role !== "after" || states.some(state => !state.file || !/^[a-f0-9]{64}$/.test(state.sha256 || "") || !/^https:\/\//.test(state.url || "") || !/^\d{4}-\d{2}-\d{2}$/.test(state.date || "") || Number.isNaN(Date.parse(`${state.date}T00:00:00Z`)) || new Date(`${state.date}T00:00:00Z`).toISOString().slice(0, 10) !== state.date || !state.label || !Number.isInteger(state.width) || state.width <= 0 || !Number.isInteger(state.height) || state.height <= 0) || states[0]?.date === states[1]?.date) errors.push(`resolved value ${row.valueId} has an invalid image-pair payload`);
        if (!row.rights || !row.rights.basis || !row.rights.statement || row.rights.evidenceUri !== value?.pageUrl) errors.push(`resolved value ${row.valueId} has invalid image-pair rights`);
      }
    }
  }
  if (value && (value.registryHash === null) !== (value.values?.length === 0)) errors.push("registryHash must be null exactly when values is empty");
  if (value) {
    const {dataValueSetHash, ...rest} = value;
    if (dataValueSetHash !== canonicalHash(rest)) errors.push("dataValueSetHash does not recompute");
  }
  return {ok: errors.length === 0, errors};
}

function routedDemands({opportunities, registry = null}) {
  const demands = new Map();
  for (const opportunity of [...(opportunities || [])].sort((a, b) => String(a.opportunityId).localeCompare(String(b.opportunityId)))) {
    for (const ref of opportunity.dataRefs || []) {
      if (EVIDENCE_FED_DATA_KINDS.includes(ref?.kind) || NON_ROUTED_DATA_KINDS.includes(ref?.kind)) continue;
      if (registry && (!Object.hasOwn(registry.dataKinds, ref.kind) || registry.dataKinds[ref.kind].resolver !== "router")) throw fail("SCHEMA_MISMATCH", `data kind ${ref.kind} is not routed by the data source registry`);
      const refIds = unique(Array.isArray(ref.refIds) ? ref.refIds : []);
      const rows = refIds.length ? refIds : [null];
      for (const refId of rows) {
        const context = opportunity.context || {};
        const place = (context.places || []).find(row => row.placeId === refId);
        const entity = (context.entities || []).find(row => row.entityId === refId);
        const label = ["coordinates", "region-geometry"].includes(ref.kind) ? place?.label : ref.kind === "model3d" ? entity?.name : null;
        const contextTerms = unique([...(context.places || []).map(row => row.label), ...(context.entities || []).map(row => row.name)]).map(value => String(value || "").trim()).filter(value => value.length >= 3 && value !== label).sort();
        const code = refId === null ? "NO_REF_IDS" : !label ? "REF_LABEL_MISSING" : null;
        const row = {valueId: valueIdFor({opportunityId: opportunity.opportunityId, dataKind: ref.kind, refId}), opportunity, dataKind: ref.kind, refId, label: label || null, contextTerms, code};
        if (!demands.has(row.valueId)) demands.set(row.valueId, row);
      }
    }
    if ((opportunity.dataRefs || []).some(ref => ref?.kind === "paired-states")) {
      const sources = [...new Map((opportunity.context?.sources || []).filter(source => source?.sourceRefId && /^https?:\/\//i.test(String(source.url || ""))).map(source => [source.sourceRefId, source])).values()].slice(0, 2);
      for (const sourceRef of sources) {
        const row = {valueId: valueIdFor({opportunityId: opportunity.opportunityId, dataKind: "paired-media", refId: sourceRef.sourceRefId}), opportunity, dataKind: "paired-media", refId: sourceRef.sourceRefId, sourceRef, label: sourceRef.title || null, contextTerms: [], code: null};
        if (!demands.has(row.valueId)) demands.set(row.valueId, row);
      }
    }
  }
  return [...demands.values()];
}

export function dataDemandValueIds({opportunities, registryRoot}) {
  const prefiltered = routedDemands({opportunities});
  if (!prefiltered.length) return [];
  const {registry} = loadDataSourceRegistry(registryRoot);
  return routedDemands({opportunities, registry}).map(row => row.valueId).sort();
}

export const PAIR_FETCH_ATTEMPTS = 3, PAIR_FETCH_RETRY_MS = 15000;
export async function resolvePDataValues({opportunities, episodeId, runId, channelProfile = null, registryRoot, root = registryRoot, transport = null, now = () => new Date(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), pairOptions = {}} = {}) {
  if (!Array.isArray(opportunities) || !/^EP\d{3}$/.test(String(episodeId)) || !/^run-v1-[a-f0-9]{64}$/.test(String(runId))) throw fail("MISSING_FIELD", "opportunities, episodeId and runId are required for P04 data values");
  const prefiltered = routedDemands({opportunities});
  if (!prefiltered.length) return sealDataValueSet({episodeId, runId, registryHash: null, values: []});
  const {registry, registryHash} = loadDataSourceRegistry(registryRoot);
  const demands = routedDemands({opportunities, registry});
  const cache = new Map(), lastCallAt = new Map(), values = [];
  for (const demand of demands) {
    if (demand.dataKind === "paired-media") {
      // A before/after pair is an enhancement: with no verified pair the shot keeps its own footage and the miss is recorded
      // (user 2026-10-18). A failed page fetch is retried here, bounded, then recorded as that miss with its message. It never
      // defers P04: EP001 2026-10-23 discarded nine-minute P04 searches three times on "TRANSIENT_FAILURE for IBWC Minutes".
      let outcome;
      for (let attempt = 0; ; attempt++) {
        outcome = await resolveSourcePagePair({sourceRef: demand.sourceRef, opportunity: demand.opportunity, root, episodeId, runId, ...pairOptions});
        if (outcome.code !== "TRANSIENT_FAILURE" || attempt + 1 >= PAIR_FETCH_ATTEMPTS) break;
        await sleep(PAIR_FETCH_RETRY_MS * (attempt + 1));
      }
      const exchanges = outcome.status === "RESOLVED" ? [{url: outcome.value.pageUrl, sha256: outcome.value.pageSha256}, ...outcome.value.states.map(state => ({url: state.url, sha256: state.sha256}))] : [];
      const attempt = outcome.status === "RESOLVED" ? [{sourceId: "source-page-pair", rank: 1, status: "resolved", code: null, message: null, cached: false, nextEligibleAt: null, exchanges}]
        : outcome.code === "TRANSIENT_FAILURE" ? [{sourceId: "source-page-pair", rank: 1, status: "failed", code: "TRANSPORT_FAILURE", message: String(outcome.message || "page fetch failed").slice(0, 500), cached: false, nextEligibleAt: null, exchanges: []}] : [];
      const provenance = outcome.status === "RESOLVED" ? {sourceUrl: outcome.value.pageUrl, adapter: "source-page-pair-v1", contractRef: {file: "build/config/data_source_registry.json", path: "dataKinds.paired-media"}, transport: pairOptions.transportLabel === "synthetic" ? "synthetic" : "live", exchanges, disambiguation: {method: "exact-unique-label", matchedTerms: []}, retrievedAt: now().toISOString()} : null;
      values.push(sealDataValueRow({opportunityId: demand.opportunity.opportunityId, dataKind: "paired-media", refId: demand.refId, query: {label: demand.label, contextTerms: demand.contextTerms}, status: outcome.status, sourceId: outcome.status === "RESOLVED" ? outcome.sourceId : null, value: outcome.status === "RESOLVED" ? outcome.value : null, provenance, rights: outcome.status === "RESOLVED" ? outcome.rights : null, attempts: attempt, code: outcome.status === "RESOLVED" ? null : outcome.code}));
      continue;
    }
    if (demand.code) {
      values.push(sealDataValueRow({opportunityId: demand.opportunity.opportunityId, dataKind: demand.dataKind, refId: demand.refId, query: {label: demand.label, contextTerms: demand.contextTerms}, status: "UNRESOLVED", sourceId: null, value: null, provenance: null, rights: null, attempts: [], code: demand.code}));
      continue;
    }
    const ranking = selectDataSources({registry, requirement: demand.opportunity, dataKind: demand.dataKind, channelProfile});
    const result = await resolveDataKind({registry, ranking, demand: {dataKind: demand.dataKind, label: demand.label, contextTerms: demand.contextTerms}, root, transport, now, sleep, cache, lastCallAt});
    values.push(sealDataValueRow({opportunityId: demand.opportunity.opportunityId, dataKind: demand.dataKind, refId: demand.refId, query: {label: demand.label, contextTerms: demand.contextTerms}, ...result}));
  }
  const set = sealDataValueSet({episodeId, runId, registryHash, values});
  const transientRows = set.values.filter(row => row.status === "UNRESOLVED" && row.code === "TRANSIENT_FAILURE" && row.dataKind !== "paired-media" && ["essential", "required"].includes(String(demands.find(item => item.valueId === row.valueId)?.opportunity.requiredness).toLowerCase()));
  if (transientRows.length) {
    const attempts = transientRows.flatMap(row => row.attempts.filter(attempt => TRANSIENT_ATTEMPT_CODES.includes(attempt.code)));
    const first = attempts[0];
    const nextEligibleAt = attempts.map(row => row.nextEligibleAt).filter(Boolean).sort()[0];
    // A transient row whose attempts carry no transient code (cached or source-level failure) is still transient: an undefined
    // code was classified SCHEMA_MISMATCH nonretryable and stopped EP001 at P04 ("undefined undefined for IBWC Minutes",
    // 2026-10-23 02:43Z).
    const row = transientRows[0], reason = first ? `${first.sourceId} ${first.code}` : `${row.sourceId || "no source"} ${row.code}${row.message ? `: ${row.message}` : ""}`;
    throw Object.assign(new Error(`P04 data-source resolution deferred: ${reason} for ${row.query.label}`), {code: first?.code === "COOLDOWN" ? "RATE_LIMIT" : first?.code || "TRANSPORT_FAILURE", ...(nextEligibleAt ? {nextEligibleAt} : {})});
  }
  return set;
}

const capabilityMap = snapshot => new Map((snapshot?.treatments || []).map(row => [row.id, row]));
export function allocationNeedsDataValues({allocation, capabilitySnapshot}) {
  const caps = capabilityMap(capabilitySnapshot);
  return (allocation?.beats || []).some(beat => caps.get(beat.treatmentId)?.requiredDataKinds?.includes("coordinates"));
}
export function renderGraphNeedsDataValues({renderGraph, capabilitySnapshot}) {
  const caps = capabilityMap(capabilitySnapshot);
  return (renderGraph?.nodes || []).some(node => node.kind === "visual" && caps.get(node.treatmentId)?.requiredDataKinds?.includes("coordinates"));
}

function point(row) { return [row.value.lon, row.value.lat]; }
function coordinateParametersFor({treatmentId, rows, existing = {}, dataValueSetHash}) {
  const binding = COORDINATE_TREATMENT_BINDINGS[treatmentId];
  if (!binding) throw fail("CAPABILITY_UNAVAILABLE", `no coordinate parameter binding for treatment ${treatmentId}`);
  const common = {coordinateCrs: "OGC:CRS84", dataValueBinding: {dataValueSetHash, valueIds: rows.map(row => row.valueId)}};
  if (treatmentId === "map-locator") return {...common, label: rows[0].value.label.slice(0, 80), targetCamera: {...(isObject(existing.targetCamera) ? existing.targetCamera : {}), center: point(rows[0])}, wideCamera: {...(isObject(existing.wideCamera) ? existing.wideCamera : {}), center: point(rows[0])}};
  if (treatmentId === "map-route") return {...common, coordinates: rows.map(point), startLabel: rows[0].value.label.slice(0, 60), endLabel: rows.at(-1).value.label.slice(0, 60)};
  if (treatmentId === "map-choropleth") return {...common, regions: existing.regions, regionIdProperty: existing.regionIdProperty || "ISO_A3", legendTitle: existing.legendTitle || "Sourced values", sourceLine: existing.sourceLine};
  return {...common, arcs: rows.slice(0, -1).map((row, index) => ({from: point(row), to: point(rows[index + 1]), label: `${row.value.label} to ${rows[index + 1].value.label}`.slice(0, 100)})), regions: rows.map(row => ({coordinate: point(row), label: row.value.label.slice(0, 80)}))};
}

export function bindAllocationDataValues({allocation, opportunities, dataValues, capabilitySnapshot, episodeId, runId}) {
  const checked = validateDataValueSet(dataValues, {episodeId, runId});
  if (!checked.ok) throw fail("STALE_CHECKPOINT", `P04 data values are invalid or stale: ${checked.errors.join("; ")}`);
  const caps = capabilityMap(capabilitySnapshot), values = new Map(dataValues.values.map(row => [row.valueId, row])), byOpportunity = new Map(opportunities.map(row => [row.opportunityId, row]));
  return {...allocation, beats: (allocation.beats || []).map(beat => {
    if (!caps.get(beat.treatmentId)?.requiredDataKinds?.includes("coordinates")) return {...beat};
    const binding = COORDINATE_TREATMENT_BINDINGS[beat.treatmentId];
    if (!binding) throw fail("CAPABILITY_UNAVAILABLE", `no coordinate parameter binding for treatment ${beat.treatmentId}`);
    const rows = [], refsSeen = new Set();
    for (const opportunityId of beat.opportunityIds || []) {
      const opportunity = byOpportunity.get(opportunityId);
      if (!opportunity) throw fail("STALE_CHECKPOINT", `beat ${beat.beatId} opportunity ${opportunityId} is missing`);
      for (const ref of opportunity.dataRefs || []) if (ref.kind === "coordinates") for (const refId of ref.refIds || []) {
        if (refsSeen.has(refId)) continue;
        refsSeen.add(refId);
        const row = values.get(valueIdFor({opportunityId, dataKind: "coordinates", refId}));
        if (row?.status !== "RESOLVED") throw fail("COVERAGE_BLOCK", `beat ${beat.beatId} coordinate ${refId} is unresolved (${row?.code || "missing"})`);
        rows.push(row);
      }
    }
    if (rows.length < binding.minPoints || binding.maxPoints !== null && rows.length > binding.maxPoints) throw fail("COVERAGE_BLOCK", `beat ${beat.beatId} ${beat.treatmentId} needs ${binding.minPoints}..${binding.maxPoints ?? "n"} resolved coordinates, has ${rows.length}`);
    const existing = Object.fromEntries((beat.parameterOptions || []).map(row => [row.name, row.value]));
    if (beat.treatmentId === "map-choropleth") {
      const sourced=(beat.opportunityIds || []).flatMap(id=>byOpportunity.get(id)?.sourcedRegionValues || []);
      if (!sourced.length || sourced.some(row=>!row?.id||!Number.isFinite(row.value)||!row.sourceLine||!Array.isArray(row.coordinate)||row.coordinate.length!==2)) throw fail("COVERAGE_BLOCK",`beat ${beat.beatId} has no complete sourced region values`);
      existing.regions=sourced.map(row=>({id:row.id,label:row.label||row.id,value:row.value,sourceLine:row.sourceLine,coordinate:row.coordinate}));
      existing.sourceLine=[...new Set(sourced.map(row=>row.sourceLine))].join("; ").slice(0,240);
    }
    const params = coordinateParametersFor({treatmentId: beat.treatmentId, rows, existing, dataValueSetHash: dataValues.dataValueSetHash});
    return {...beat, parameterOptions: [...(beat.parameterOptions || []).filter(row => !binding.names.includes(row.name)), ...binding.names.map(name => ({name, value: params[name]}))]};
  })};
}

export function verifyDataValueBindings({renderGraph, dataValues, capabilitySnapshot, episodeId, runId}) {
  const errors = [], checked = validateDataValueSet(dataValues, {episodeId, runId});
  errors.push(...checked.errors);
  const values = new Map((dataValues?.values || []).map(row => [row.valueId, row])), caps = capabilityMap(capabilitySnapshot);
  for (const node of renderGraph?.nodes || []) {
    if (node.kind !== "visual" || !caps.get(node.treatmentId)?.requiredDataKinds?.includes("coordinates")) continue;
    const binding = COORDINATE_TREATMENT_BINDINGS[node.treatmentId];
    if (!binding) { errors.push(`no coordinate parameter binding for treatment ${node.treatmentId}`); continue; }
    const params = node.treatmentParameters || {}, ids = params.dataValueBinding?.valueIds;
    if (params.dataValueBinding?.dataValueSetHash !== dataValues?.dataValueSetHash) { errors.push(`${node.nodeId} data-value binding is stale`); continue; }
    if (!Array.isArray(ids) || !ids.length) { errors.push(`${node.nodeId} data-value binding has no valueIds`); continue; }
    const rows = ids.map(id => values.get(id));
    if (rows.some(row => !row || row.status !== "RESOLVED" || row.dataKind !== "coordinates")) { errors.push(`${node.nodeId} data-value binding references unresolved coordinates`); continue; }
    if (rows.length < binding.minPoints || binding.maxPoints !== null && rows.length > binding.maxPoints) { errors.push(`${node.nodeId} has an invalid coordinate point count`); continue; }
    const expected = coordinateParametersFor({treatmentId: node.treatmentId, rows, existing: params, dataValueSetHash: dataValues.dataValueSetHash});
    for (const name of binding.names) if (canonicalHash(params[name]) !== canonicalHash(expected[name])) errors.push(`${node.nodeId} ${name} differs from P04 data values`);
  }
  return {ok: errors.length === 0, errors};
}
