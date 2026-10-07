import {contractHash} from "./provider_contracts.mjs";
import {validateProtectedContextQualification} from "./provider_protected_context.mjs";

const TECHNICAL = ["mimePaths", "bytesPaths", "dimensionPaths", "durationPaths", "codecPaths", "frameRatePaths", "colorSpacePaths", "audioChannelsPaths"];
const PLACEHOLDERS = /^(?:unknown|review-required|n\/?a|none|placeholder|tbd)$/i;
const validPath = value => typeof value === "string" && value.length <= 320 && value.split(".").every(part => /^[A-Za-z0-9_$-]{1,80}$/.test(part) && !["__proto__", "prototype", "constructor"].includes(part));

function ownAt(value, path) {
  let current = value;
  for (const key of String(path).split(".")) {
    if (!validPath(key) || current == null || typeof current !== "object" || !Object.hasOwn(current, key)) return undefined;
    current = current[key];
  }
  return current;
}

function paths(value, prefix = "", depth = 0, out = []) {
  if (value == null || typeof value !== "object") return out;
  if (depth > 12) throw Object.assign(new Error("normalized response exceeds evidence traversal depth"), {code: "PROVIDER_SHAPE_ERROR"});
  for (const key of Object.keys(value).sort()) {
    if (!validPath(key)) continue;
    const full = prefix ? `${prefix}.${key}` : key;
    if (full.length > 320) throw Object.assign(new Error("normalized response evidence path exceeds receipt bound"), {code: "PROVIDER_SHAPE_ERROR"});
    out.push(full);
    if (out.length > 4096) throw Object.assign(new Error("normalized response evidence path count exceeds bound"), {code: "PROVIDER_SHAPE_ERROR"});
    if (value[key] && typeof value[key] === "object") paths(value[key], full, depth + 1, out);
  }
  return out;
}

function meaningful(value, kind, leaf) {
  if (value == null || value === false) return false;
  if (kind === "rights") {
    if (typeof value === "string") return !!value.trim() && !PLACEHOLDERS.test(value.trim());
    if (Array.isArray(value)) return value.some(item => meaningful(item, kind, leaf));
    if (typeof value === "object") return Object.values(value).some(item => meaningful(item, kind, leaf));
    return false;
  }
  if (typeof value === "number") {
    const finiteRange = leaf === "latitude" ? value >= -90 && value <= 90 : leaf === "longitude" ? value >= -180 && value <= 180 : true;
    const allowsNegative = ["elevation", "elevationM", "value"].includes(leaf);
    const requiresInteger = ["width", "height", "bytes", "audioChannels", "channels", "pixelWidth", "pixelHeight"].includes(leaf);
    return Number.isFinite(value) && finiteRange && (requiresInteger ? Number.isSafeInteger(value) && value > 0 : allowsNegative ? true : value > 0);
  }
  if (typeof value === "string") {
    const text = value.trim();
    if (!text || PLACEHOLDERS.test(text)) return false;
    if (/^(?:width|height|bytes|size|duration|durationMs|frameRate|audioChannels|channels|resolutionM)$/.test(leaf)) {
      const number=Number(text);
      const requiresInteger=["width","height","bytes","audioChannels","channels"].includes(leaf);
      return Number.isFinite(number) && number > 0 && (!requiresInteger || Number.isSafeInteger(number));
    }
    return true;
  }
  return false;
}

const itemContainer = (response, contract) => {
  const path = contract?.qualificationProbe?.options?.evidenceItemsPath || contract?.response?.itemsPath;
  return {path, value: typeof path === "string" ? ownAt(response, path) : undefined};
};

export function collectQualificationEvidence({response, contract} = {}) {
  if (!response || typeof response !== "object" || !contract || typeof contract !== "object") throw Object.assign(new Error("response and contract are required"), {code: "SCHEMA_MISMATCH"});
  const {path: itemsPath, value: items} = itemContainer(response, contract);
  if (!Array.isArray(items)) throw Object.assign(new Error("normalized response item container is malformed"), {code: "PROVIDER_SHAPE_ERROR"});
  if (!items.length) throw Object.assign(new Error("provider returned no normalized records"), {code: "NO_COVERAGE"});
  const rightsDeclared = [...(contract.rights?.evidencePaths || []), ...(contract.rights?.licensePaths || [])];
  const technicalDeclared = TECHNICAL.flatMap(key => contract.technical?.[key] || []);
  const rightsEvidencePaths = new Set(), technicalEvidencePaths = new Set();
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    if (!item || typeof item !== "object" || Array.isArray(item)) throw Object.assign(new Error("normalized provider item is malformed"), {code: "PROVIDER_SHAPE_ERROR"});
    for (const declared of rightsDeclared) {
      if (!validPath(declared)) throw Object.assign(new Error("contract rights evidence path is unsafe"), {code: "SCHEMA_MISMATCH"});
      const value = ownAt(item, declared);
      if (meaningful(value, "rights", declared.split(".").at(-1))) rightsEvidencePaths.add(`${itemsPath}.${index}.${declared}`);
    }
    for (const declared of technicalDeclared) {
      if (!validPath(declared)) throw Object.assign(new Error("contract technical evidence path is unsafe"), {code: "SCHEMA_MISMATCH"});
      const value = ownAt(item, declared), leaf = declared.split(".").at(-1);
      if (meaningful(value, "technical", leaf)) technicalEvidencePaths.add(`${itemsPath}.${index}.${declared}`);
    }
  }
  // Geodata is a separate typed evidence family. It never becomes a visual CandidateV2.
  if (contract.providerId === "usgs-3dep") {
    const artifacts = items;
    const rightsPath = contract.rights?.evidencePaths?.find(value => validPath(value) && artifacts.some(row => meaningful(ownAt(row, value), "rights", value.split(".").at(-1))));
    const samples = artifacts.flatMap(row => Array.isArray(row.samples) ? row.samples.map((sample,index)=>({sample,index})) : []);
    const finiteSamples = samples.filter(({sample}) => Number.isFinite(sample?.latitude??sample?.lat) && (sample.latitude??sample.lat) >= -90 && (sample.latitude??sample.lat) <= 90 && Number.isFinite(sample?.longitude??sample?.lon) && (sample.longitude??sample.lon) >= -180 && (sample.longitude??sample.lon) <= 180 && Number.isFinite(sample?.elevation??sample?.elevationM));
    if (rightsPath && finiteSamples.length >= 2) rightsEvidencePaths.add(`${itemsPath}.0.${rightsPath}`);
    if (finiteSamples.length >= 2) {
      for (const {sample,index} of finiteSamples) for (const key of [Object.hasOwn(sample,"latitude")?"latitude":"lat",Object.hasOwn(sample,"longitude")?"longitude":"lon",Object.hasOwn(sample,"elevation")?"elevation":"elevationM"]) technicalEvidencePaths.add(`${itemsPath}.0.samples.${index}.${key}`);
      const resolution = artifacts.map(row => row.reportedResolutionM??row.actualResolutionM).find(value => Number.isFinite(value) && value > 0);
      if (resolution !== undefined) technicalEvidencePaths.add(`${itemsPath}.0.${Object.hasOwn(artifacts[0],"reportedResolutionM")?"reportedResolutionM":"actualResolutionM"}`);
    }
  }
  const all = paths(response);
  const required = [...rightsEvidencePaths, ...technicalEvidencePaths].sort();
  const requiredSet=new Set(required);
  const observedPaths = [...required, ...[...new Set(all)].filter(value=>!requiredSet.has(value)).sort()].slice(0,128);
  if (required.some(value => !observedPaths.includes(value))) throw Object.assign(new Error(`required evidence paths exceed the receipt observation bound (${required.length})`), {code: "PROVIDER_SHAPE_ERROR"});
  if (!rightsEvidencePaths.size) throw Object.assign(new Error("provider record lacks reviewable rights evidence"), {code: "UNKNOWN_RIGHTS"});
  if (!technicalEvidencePaths.size) throw Object.assign(new Error("provider record lacks measured technical evidence"), {code: "TECHNICAL_REJECT"});
  const rights = [...rightsEvidencePaths].sort(), technical = [...technicalEvidencePaths].sort();
  const itemRecordPath = value => {
    const prefix = `${itemsPath}.`;
    if (!value.startsWith(prefix)) return null;
    const rest = value.slice(prefix.length), separator = rest.indexOf(".");
    if (separator < 1 || !/^\d+$/.test(rest.slice(0, separator))) return null;
    return `${itemsPath}.${rest.slice(0, separator)}`;
  };
  if (!rights.some(path => technical.some(other => itemRecordPath(path) === itemRecordPath(other)))) throw Object.assign(new Error("rights and technical evidence must occur on the same normalized record"), {code: "PROVIDER_SHAPE_ERROR"});
  return {items, observedPaths, rightsEvidencePaths: rights, technicalEvidencePaths: technical};
}

export function validateQualificationReceipt({receipt, contract, now = Date.now()} = {}) {
  const errors = [];
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) return {ok: false, errors: ["receipt must be an object"]};
  if (receipt.schemaVersion !== "1.0.0") errors.push("receipt schemaVersion is unsupported");
  if (!["live", "fixture"].includes(receipt.probeType)) errors.push("receipt probeType is invalid");
  if (!["PASS", "FAIL", "DEFERRED"].includes(receipt.verdict)) errors.push("receipt verdict is invalid");
  if (receipt.error !== null && (!receipt.error || typeof receipt.error !== "object" || typeof receipt.error.code !== "string" || typeof receipt.error.message !== "string")) errors.push("receipt error is invalid");
  if (!contract || contract.providerId !== receipt.providerId) errors.push("receipt provider does not match contract");
  else {
    try { if (receipt.contractHash !== contractHash(contract)) errors.push("receipt contract hash is stale"); }
    catch { errors.push("provider contract is invalid"); }
  }
  const validHash = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
  if (receipt.verdict === "PASS") {
    if (!validHash(receipt.requestHash) || !validHash(receipt.responseHash)) errors.push("PASS receipt transaction hashes are missing");
  } else if (receipt.requestHash !== null && !validHash(receipt.requestHash) || receipt.responseHash !== null && !validHash(receipt.responseHash)) errors.push("receipt transaction hashes are invalid");
  if (!Array.isArray(receipt.observedPaths) || receipt.observedPaths.length > 128 || receipt.observedPaths.some(value => !validPath(value)) || new Set(receipt.observedPaths).size !== receipt.observedPaths.length) errors.push("receipt observed paths are invalid");
  for (const key of ["rightsEvidencePaths", "technicalEvidencePaths"]) if (!Array.isArray(receipt[key]) || !receipt[key].length || receipt[key].some(value => !validPath(value) || !receipt.observedPaths?.includes(value))) errors.push(`${key} are invalid or unobserved`);
  const declaredRights = [...(contract?.rights?.evidencePaths || []), ...(contract?.rights?.licensePaths || [])];
  const declaredTechnical = TECHNICAL.flatMap(key => contract?.technical?.[key] || []);
  const itemsRoot=contract?.qualificationProbe?.options?.evidenceItemsPath||contract?.response?.itemsPath;
  const itemKey=value=>{const prefix=`${itemsRoot}.`;if(!String(value).startsWith(prefix))return null;const rest=String(value).slice(prefix.length),separator=rest.indexOf(".");return separator>0&&/^\d+$/.test(rest.slice(0,separator))?`${itemsRoot}.${rest.slice(0,separator)}`:null;};
  if([...receipt.rightsEvidencePaths||[],...receipt.technicalEvidencePaths||[]].some(value=>!itemKey(value)))errors.push("receipt evidence path is outside its declared item container");
  if (receipt.rightsEvidencePaths?.some(value => !declaredRights.some(declared => value.endsWith(`.${declared}`)))) errors.push("receipt rights paths do not match contract declarations");
  if (receipt.technicalEvidencePaths?.some(value => !declaredTechnical.some(declared => value.endsWith(`.${declared}`)) && contract?.providerId !== "usgs-3dep")) errors.push("receipt technical paths do not match contract declarations");
  if(receipt.rightsEvidencePaths?.length&&receipt.technicalEvidencePaths?.length){const rightsKeys=new Set(receipt.rightsEvidencePaths.map(itemKey));if(!receipt.technicalEvidencePaths.some(value=>rightsKeys.has(itemKey(value))))errors.push("receipt rights and technical evidence are not bound to the same record");}
  const recorded = Date.parse(receipt.recordedAt), current = now instanceof Date ? now.getTime() : Number(now);
  if (!Number.isFinite(recorded) || !Number.isFinite(current) || recorded > current) errors.push("receipt timestamp is invalid or in the future");
  if (receipt.verdict === "PASS" && (receipt.error !== null || !receipt.rightsEvidencePaths?.length || !receipt.technicalEvidencePaths?.length)) errors.push("PASS receipt is incomplete");
  if (receipt.verdict !== "PASS" && receipt.error === null) errors.push("non-PASS receipt requires a typed error");
  if (receipt.verdict === "PASS" && contract?.providerId !== "fixture-local" && receipt.probeType !== "live") errors.push("production PASS receipt must be live");
  return {ok: errors.length === 0, errors};
}

export function validateQualificationReceiptEvidence({receipt,contract,now=Date.now(),adapterFingerprint=null,benchmarkHash=null}={}){
  const baseline=validateQualificationReceipt({receipt,contract,now});
  const raw=receipt?.protectedContextQualification;
  const capability=raw===undefined?{ok:false,errors:["protected-context qualification is absent"]}:validateProtectedContextQualification(raw,{providerId:contract?.providerId,contractHash:contract?contractHash(contract):null,adapterFingerprint,benchmarkHash,contract,now,production:true});
  return{baseline,capability};
}
