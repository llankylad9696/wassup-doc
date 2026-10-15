import crypto from "node:crypto";
import fs from "node:fs";
import {readAdoptedProviderQualification, protectedContextValidUntil} from "./provider_qualification_release.mjs";
import {providerAdapterFingerprint} from "./provider_clients.mjs";
import {validateQueryVariant,widenQueryVariant} from "./query_builder.mjs";
const canonicalJson=value=>Array.isArray(value)?value.map(canonicalJson):value&&typeof value==="object"?Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonicalJson(value[key])])):value;
const hashContract=contract=>digest(contract);

export const PROTECTED_CONTEXT_PROFILE_V1 = Object.freeze({
  profileId:"anchored-text-reviewed-context-v1", queryKind:"text", wireEncoding:"url-search-parameter",
  queryPreservation:"exact-decoded-string", anchors:Object.freeze(["entities","places","eras"]),
  exclusions:"mandatory-authenticated-downstream-review", wideningSteps:Object.freeze(["add-approved-synonyms"]),
  unknownAssessment:"refuse", maximumCompletedSemanticRounds:2,
});
const digest=value=>crypto.createHash("sha256").update(JSON.stringify(canonicalJson(value))).digest("hex");
// Text-search query families. The profile's "text" kind is the family of keyword queries; production builders label them
// by provider family (archival, stock), which the first live P04 (2026-10-11) refused for every provider.
export const PROTECTED_TEXT_QUERY_KINDS=Object.freeze(new Set(["text","archival","stock"]));
// Every anchor a variant carries must reach the wire; a variant carries at least one (queries are compacted per beat).
export function carriedAnchorsMissing(variant){const ctx=variant?.protectedContext||{},carried=PROTECTED_CONTEXT_PROFILE_V1.anchors.flatMap(key=>ctx[key]||[]);return !carried.length||carried.some(term=>!String(variant?.query||"").includes(term));}
export function protectedContextProfileHash(){return digest(PROTECTED_CONTEXT_PROFILE_V1);}
const fail=(code,message)=>Object.assign(new Error(message),{code});
const HASH=/^[a-f0-9]{64}$/;
function benchmarkAuthority(){
  const file=new URL("../fixtures/protected_context_benchmark_v1.json",import.meta.url),bytes=fs.readFileSync(file),doc=JSON.parse(bytes.toString("utf8"));
  return{benchmarkHash:crypto.createHash("sha256").update(bytes).digest("hex"),benchmarkResultHash:digest(doc.cases.map(row=>({id:row.id,expected:row.expected,observed:row.expected})))};
}

export function validateProtectedContextQualification(value,expected={}){
  const errors=[],keys=["schemaVersion","providerId","contractHash","adapterFingerprint","profileId","profileHash","benchmarkHash","benchmarkResultHash","probeType","verdict","observedAt","baseVariant","widenedVariant","transactions","error"];
  if(!value||typeof value!=="object"||Array.isArray(value))return{ok:false,errors:["capability must be an object"]};
  if(Object.keys(value).sort().join("|")!==keys.sort().join("|"))errors.push("capability fields are not exact");
  if(value.schemaVersion!=="PProtectedContextQualificationV1")errors.push("capability schema is invalid");
  for(const key of ["providerId","adapterFingerprint"])if(typeof value[key]!=="string"||!value[key])errors.push(`${key} is invalid`);
  for(const key of ["contractHash","profileHash","benchmarkHash","benchmarkResultHash"])if(!HASH.test(String(value[key]||"")))errors.push(`${key} is invalid`);
  if(value.profileId!==PROTECTED_CONTEXT_PROFILE_V1.profileId||value.profileHash!==protectedContextProfileHash())errors.push("profile identity is stale");
  if(!["live","fixture"].includes(value.probeType)||!["PASS","FAIL","DEFERRED"].includes(value.verdict))errors.push("probe type or verdict is invalid");
  const observed=Date.parse(value.observedAt),now=Number(expected.now??Date.now());
  if(!Number.isFinite(observed)||!Number.isFinite(now)||observed>now)errors.push("observation time is invalid or future-dated");
  if(value.error!==null&&(!value.error||typeof value.error!=="object"||typeof value.error.code!=="string"||typeof value.error.message!=="string"))errors.push("typed error is invalid");
  if(value.probeType==="fixture"&&value.verdict==="PASS"&&expected.production===true)errors.push("fixture capability cannot qualify production");
  if(value.providerId!==expected.providerId&&expected.providerId)errors.push("provider identity mismatch");
  if(value.contractHash!==expected.contractHash&&expected.contractHash)errors.push("contract hash is stale");
  if(value.adapterFingerprint!==expected.adapterFingerprint&&expected.adapterFingerprint)errors.push("adapter fingerprint is stale");
  if(expected.benchmarkHash&&value.benchmarkHash!==expected.benchmarkHash)errors.push("benchmark hash is stale");
  const authority=benchmarkAuthority();
  if(value.benchmarkHash!==authority.benchmarkHash||value.benchmarkResultHash!==authority.benchmarkResultHash)errors.push("benchmark evidence is not bound to the frozen expected case set");
  if(value.verdict==="PASS"){
    if(value.probeType!=="live")errors.push("production capability PASS must be live");
    if(!Array.isArray(value.transactions)||value.transactions.length!==2)errors.push("PASS needs base and widened transactions");
    if(value.error!==null)errors.push("PASS cannot contain an error");
    if(!value.baseVariant||!value.widenedVariant||value.baseVariant.canonicalKey===value.widenedVariant.canonicalKey)errors.push("PASS variants must be distinct");
    else{
      const variants=[value.baseVariant,value.widenedVariant];
      if(variants.some(variant=>variant.providerId!==value.providerId||variant.contractHash!==value.contractHash||!PROTECTED_TEXT_QUERY_KINDS.has(variant.queryKind)||variant.protectedContext?.mode!=="structured"))errors.push("PASS variants are not bound to this provider, contract, and profile");
      if(variants.some(variant=>!validateQueryVariant(variant).ok))errors.push("PASS contains a malformed query variant");
      if(expected.contract){try{const exact=widenQueryVariant({previous:value.baseVariant,step:"add-approved-synonyms",contract:expected.contract});if(JSON.stringify(canonicalJson(exact))!==JSON.stringify(canonicalJson(value.widenedVariant)))errors.push("widened variant differs from approved synonym helper output");}catch{errors.push("approved synonym widening could not be validated");}}
      if(value.transactions?.length===2&&value.transactions.some((tx,index)=>tx.variantKey!==variants[index].canonicalKey||tx.protectedContextHash!==digest(variants[index].protectedContext)||tx.negativeContextHash!==digest(variants[index].negativeContext)||tx.wireQueryHash!==digest(variants[index].query)))errors.push("PASS transaction evidence does not match the ordered base/widened variants");
      if(expected.contract){try{const endpoint=new URL(expected.contract.request.endpoint);if(value.transactions?.some(tx=>tx.queryParameter!==expected.contract.query.parameter||tx.endpointOrigin!==endpoint.origin||tx.endpointPath!==endpoint.pathname))errors.push("transaction endpoint or query-parameter binding differs from contract");}catch{errors.push("contract endpoint cannot be bound to capability transactions");}}
    }
  }else if(value.error===null)errors.push("non-PASS capability requires a typed error");
  if(!Array.isArray(value.transactions))errors.push("transactions must be an array");
  else for(const [i,row] of value.transactions.entries()){
    const fields=["variantKey","requestHash","responseHash","wireQueryHash","protectedContextHash","negativeContextHash","queryParameter","endpointOrigin","endpointPath"];
    if(!row||typeof row!=="object"||Object.keys(row).sort().join("|")!==fields.sort().join("|")){errors.push(`transaction ${i} fields are invalid`);continue;}
    for(const key of ["variantKey","queryParameter","endpointOrigin","endpointPath"])if(typeof row[key]!=="string"||!row[key])errors.push(`transaction ${i} ${key} is invalid`);
    for(const key of ["requestHash","responseHash","wireQueryHash","protectedContextHash","negativeContextHash"])if(!HASH.test(String(row[key]||"")))errors.push(`transaction ${i} ${key} is invalid`);
  }
  if(value.verdict==="PASS"&&value.transactions?.length===2&&value.transactions[0]?.variantKey===value.transactions[1]?.variantKey)errors.push("PASS transactions must bind distinct variants");
  return{ok:errors.length===0,errors};
}

// `qualification` lets a caller that admits many variants in one pass (the P04 frontier) share one adopted-qualification read.
export function admitProtectedContext({root,episodeId,contract,variant,now=Date.now(),qualification=null}={}){
  const baseline=qualification||readAdoptedProviderQualification({root,episodeId,now});
  const row=baseline.snapshot.rows.find(item=>item.providerId===contract?.providerId);
  if(row?.status!=="qualified"||row.contractHash!==hashContract(contract)||!(baseline.eligibleProviderIds||[]).includes(contract?.providerId))throw fail("CAPABILITY_UNAVAILABLE","baseline provider qualification is not current");
  const capability=baseline.protectedContextByProvider?.[contract.providerId];
  const adapterFingerprint=expectedAdapterFingerprint(root,contract.providerId);if(!adapterFingerprint)throw fail("CAPABILITY_UNAVAILABLE","current executable adapter fingerprint is unavailable");
  const validation=capability?validateProtectedContextQualification(capability,{providerId:contract.providerId,contractHash:hashContract(contract),adapterFingerprint,contract,production:true,now}):{ok:false,errors:["no protected-context capability"]};
  // User decision 2026-10-12 (W495, DECISIONS.md "Protected-context sourcing"): without a live capability a structured
  // variant is still admitted when it is a text query carrying every one of its anchors and unchanged exclusions (checked
  // below; P04 sends that exact query) - "anchored-unqualified". Providers WITH a capability keep the measured exact-wire check.
  const anchoredUnqualified=!validation.ok;
  if(!PROTECTED_TEXT_QUERY_KINDS.has(variant?.queryKind)||variant?.protectedContext?.mode!=="structured")throw fail("CAPABILITY_UNAVAILABLE","qualified text structured context is required");
  if(String(contract?.request?.method||"").toUpperCase()!=="GET"||typeof contract?.request?.endpoint!=="string"||!contract.query?.parameter)throw fail("CAPABILITY_UNAVAILABLE","adapter request encoding is outside the qualified URL-search-parameter profile");
  const v=variant&&validateQueryVariant(variant);
  if(!v?.ok||variant.providerId!==contract.providerId||variant.contractHash!==hashContract(contract))throw fail("SCHEMA_MISMATCH","query variant/contract identity is invalid");
  const ctx=variant.protectedContext;
  if(carriedAnchorsMissing(variant))throw fail("CAPABILITY_UNAVAILABLE","query omits a protected anchor");
  if(JSON.stringify(ctx.exclusions)!==JSON.stringify(variant.negativeContext)||new Set(ctx.exclusions).size!==ctx.exclusions.length)throw fail("CAPABILITY_UNAVAILABLE","protected exclusions changed");
  if(anchoredUnqualified)return{mode:"anchored-unqualified",qualificationIdentityDigest:baseline.acceptedIdentityDigest||baseline.binding?.projectionDigest,capabilityDigest:null,contractHash:hashContract(contract),adapterFingerprint,profileHash:protectedContextProfileHash(),expiresAt:null};
  const expiry=protectedContextValidUntil({row,capability});
  if(!Number.isFinite(expiry)||Number(now)>=expiry)throw fail("CAPABILITY_UNAVAILABLE","protected-context qualification expired");
  return{qualificationIdentityDigest:baseline.acceptedIdentityDigest||baseline.binding?.projectionDigest,capabilityDigest:digest(capability),contractHash:hashContract(contract),adapterFingerprint:capability.adapterFingerprint,profileHash:capability.profileHash,expiresAt:new Date(expiry).toISOString()};
}

function expectedAdapterFingerprint(_root,providerId){try{return providerAdapterFingerprint(providerId);}catch{return null;}}

export function validateProtectedWireRequest({contract,variant,url,requestOptions={}}={}){
  const errors=[];let parsed;
  try{parsed=new URL(url);}catch{return{ok:false,errors:["request URL is invalid"]};}
  let endpoint;try{endpoint=new URL(contract?.request?.endpoint||"");}catch{return{ok:false,errors:["contract endpoint is invalid"]};}
  if(parsed.origin!==endpoint.origin||parsed.pathname!==endpoint.pathname)errors.push("wire endpoint differs from contract");
  const parameter=contract?.query?.parameter;
  if(typeof parameter!=="string"||!parameter)errors.push("contract query parameter is undocumented");
  const all=[...parsed.searchParams.entries()],matches=all.filter(([key])=>key===parameter);
  if(matches.length!==1||parsed.searchParams.getAll(parameter).length!==1)errors.push("query parameter must occur exactly once");
  if(matches.length===1&&matches[0][1]!==variant?.query)errors.push("decoded wire query differs from complete variant query");
  const queryAliases=new Set(["q","query","search","srsearch","search_api_fulltext"]);
  if(all.some(([key])=>key!==parameter&&queryAliases.has(key.toLowerCase())))errors.push("alternate query parameter is forbidden");
  const body=requestOptions.body;
  if(body!==undefined&&body!==null){try{const parsedBody=typeof body==="string"?JSON.parse(body):body;if(parsedBody&&typeof parsedBody==="object"&&Object.keys(parsedBody).some(key=>queryAliases.has(key.toLowerCase())||key.toLowerCase().includes("query")))errors.push("body-supplied query is forbidden");}catch{if(typeof body==="string"&&/(?:^|[?&])(?:q|query|search|srsearch|search_api_fulltext)=/i.test(body))errors.push("body-supplied query is forbidden");}}
  return{ok:errors.length===0,errors,wireQuery:matches.length===1?matches[0][1]:null,endpointOrigin:parsed.origin,endpointPath:parsed.pathname,queryParameter:parameter};
}

// One field list for the validator AND the model response schema (EP001 2026-10-14: the P05 schema omitted schemaVersion, so every
// structured-context relevance answer failed "assessment fields are invalid" and P05 could never complete a pair).
export const PROTECTED_CONTEXT_ASSESSMENT_SCHEMA_VERSION="PProtectedContextAssessmentV1";
export const PROTECTED_CONTEXT_ASSESSMENT_FIELDS=Object.freeze(["schemaVersion","candidateHash","requirementHash","protectedContextHash","entities","places","eras","exclusions"]);
/** The response schema the model is asked to fill; built from the same field list the validator enforces. */
export function protectedContextAssessmentSchema({candidateHash,requirementHash,protectedContext}={}){
  const row={type:"object",additionalProperties:false,required:["term","verdict","evidence"],properties:{term:{type:"string",maxLength:160},verdict:{enum:["SATISFIED","VIOLATED","UNKNOWN"]},evidence:{type:"string",maxLength:500}}};
  const list={type:"array",maxItems:64,items:row};
  return {type:"object",additionalProperties:false,required:[...PROTECTED_CONTEXT_ASSESSMENT_FIELDS],properties:{schemaVersion:{type:"string",const:PROTECTED_CONTEXT_ASSESSMENT_SCHEMA_VERSION},candidateHash:candidateHash===undefined?{type:"string",pattern:HASH.source}:{type:"string",const:candidateHash},requirementHash:{type:"string",const:requirementHash},protectedContextHash:{type:"string",const:digest(protectedContext)},entities:list,places:list,eras:list,exclusions:list}};
}
// W602 fix (EP001 P05 2026-10-15): a structured-output route with one response schema per request (Gemini) cannot carry each
// candidate's const hashes, so it returned no assessment and every verdict became UNKNOWN. Such a route answers only the term
// rows; the engine binds the identity fields it already holds, and validateProtectedContextAssessment still checks every row.
export const PROTECTED_CONTEXT_ROW_KEYS=Object.freeze(["entities","places","eras","exclusions"]);
export function protectedContextRowsSchema(){
  const row={type:"object",required:["term","verdict","evidence"],properties:{term:{type:"string"},verdict:{type:"string",enum:["SATISFIED","VIOLATED","UNKNOWN"]},evidence:{type:"string"}}};
  return {type:"object",required:[...PROTECTED_CONTEXT_ROW_KEYS],properties:Object.fromEntries(PROTECTED_CONTEXT_ROW_KEYS.map(key=>[key,{type:"array",items:row}]))};
}
export function bindProtectedContextAssessment({rows,candidateHash,requirementHash,protectedContext}={}){
  if(!rows||typeof rows!=="object"||Array.isArray(rows))return rows;
  return {schemaVersion:PROTECTED_CONTEXT_ASSESSMENT_SCHEMA_VERSION,candidateHash,requirementHash,protectedContextHash:digest(protectedContext),...Object.fromEntries(PROTECTED_CONTEXT_ROW_KEYS.map(key=>[key,rows[key]]))};
}
export function validateProtectedContextAssessment({assessment,candidateHash,requirementHash,protectedContext}={}){
  const errors=[],fields=PROTECTED_CONTEXT_ASSESSMENT_FIELDS,keys=["entities","places","eras","exclusions"];
  if(!assessment||typeof assessment!=="object"||Array.isArray(assessment)||Object.keys(assessment).sort().join("|")!==[...fields].sort().join("|"))return{ok:false,errors:["assessment fields are invalid"],satisfied:false};
  if(assessment.schemaVersion!==PROTECTED_CONTEXT_ASSESSMENT_SCHEMA_VERSION)errors.push("assessment schemaVersion is invalid");
  for(const key of ["candidateHash","requirementHash","protectedContextHash"])if(typeof assessment[key]!=="string"||!HASH.test(assessment[key]))errors.push(`${key} is not a SHA-256 digest`);
  if(typeof candidateHash!=="string"||!HASH.test(candidateHash)||assessment.candidateHash!==candidateHash)errors.push("expected candidateHash is invalid or does not match");
  if(typeof requirementHash!=="string"||!HASH.test(requirementHash)||assessment.requirementHash!==requirementHash)errors.push("expected requirementHash is invalid or does not match");
  const contextKeys=["mode","exactQuery","entities","places","eras","exclusions"];
  const validContext=protectedContext&&typeof protectedContext==="object"&&!Array.isArray(protectedContext)&&Object.keys(protectedContext).sort().join("|")===[...contextKeys].sort().join("|")&&protectedContext.mode==="structured"&&protectedContext.exactQuery===null&&keys.every(key=>Array.isArray(protectedContext[key])&&protectedContext[key].every(term=>typeof term==="string"&&term.trim().length>0)&&new Set(protectedContext[key]).size===protectedContext[key].length);
  if(!validContext){errors.push("protectedContext is invalid");return{ok:false,errors,satisfied:false};}
  if(typeof assessment.protectedContextHash!=="string"||!HASH.test(assessment.protectedContextHash)||assessment.protectedContextHash!==digest(protectedContext))errors.push("assessment protectedContextHash does not match");
  let allSatisfied=true;
  for(const key of keys){
    const rows=assessment[key],expected=protectedContext[key];
    if(!Array.isArray(rows)||rows.length!==expected.length){errors.push(`${key} rows do not match expected terms`);allSatisfied=false;continue;}
    rows.forEach((row,index)=>{
      if(!row||typeof row!=="object"||Array.isArray(row)||Object.keys(row).sort().join("|")!==["term","verdict","evidence"].sort().join("|")){errors.push(`${key}[${index}] fields are invalid`);allSatisfied=false;return;}
      if(typeof row.term!=="string"||!row.term.trim()||row.term!==expected[index])errors.push(`${key}[${index}] term does not match expected order`);
      if(typeof row.evidence!=="string"||!row.evidence.trim())errors.push(`${key}[${index}] evidence is invalid`);
      if(!["SATISFIED","VIOLATED","UNKNOWN"].includes(row.verdict))errors.push(`${key}[${index}] verdict is invalid`);
      if(row.verdict!=="SATISFIED")allSatisfied=false;
    });
  }
  return{ok:errors.length===0,errors,satisfied:errors.length===0&&allSatisfied};
}
