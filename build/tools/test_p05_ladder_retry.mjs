import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import {selectP05Wave,loadP05DemandConfig} from "./lib/p05_demand.mjs";
import {runCandidateChecks} from "./lib/candidate_checks.mjs";
import {closedBeforeContent} from "./lib/p05_pair.mjs";

const root=process.cwd(),read=relative=>fs.readFileSync(`${root}/${relative}`,"utf8"),hash=value=>crypto.createHash("sha256").update(value).digest("hex");
const adapter=read("build/tools/lib/p_media_adapters.mjs"),routing=JSON.parse(read("build/config/llm_routing.json")),candidateChecks=read("build/tools/lib/candidate_checks.mjs");
assert.equal(adapter.includes("p05Adjudicate"),false,"P05 must not call an Opus adjudicator");
assert.equal(Object.hasOwn(routing.tasks,"p05-adjudicate"),false,"routing has no P05 Opus task");
assert.equal(candidateChecks.includes("Opus adjudication"),false,"candidate checks use the P05 ladder language");

const config=loadP05DemandConfig(root),requirement={opportunityId:"retry-test",shotSlots:1,mediaType:"image"};
const pair={candidate:{candidateId:"retry-candidate",mediaType:"image",rights:{license:"CC-BY"},relevance:{score:50},sourceUrl:"https://upload.wikimedia.org/item.jpg"},requirement,dispatched:false,notBefore:Date.now()+10000};
const queues=new Map([[requirement.opportunityId,[pair]]]),finished=new Map();
assert.deepEqual(selectP05Wave({requirements:[requirement],queues,finished,config}),[],"a deferred pair is held until its eligibility time");
pair.notBefore=Date.now()-1;
assert.deepEqual(selectP05Wave({requirements:[requirement],queues,finished,config}),[pair],"a deferred pair is selected after its eligibility time");

const checksSource=read("build/tools/p05_checks.mjs"),pairSource=read("build/tools/lib/p05_pair.mjs");
for(const text of ["pair.deferAttempts","pair.dispatched=false","pair.notBefore","transportRequeued","transportDeferred","p05Sleep"])assert.ok(checksSource.includes(text),`P05 retry path contains ${text}`);
for(const text of ["host,httpStatus","error.status??null","error.retryAfterMs"])assert.ok(pairSource.includes(text),`defer cause contains ${text}`);

const archival=read("build/tools/lib/providers/archival_sources.mjs"),nara=archival.slice(archival.indexOf("export async function searchNara"),archival.indexOf("export async function searchLoc"));
assert.match(nara,/previewUrl:\s*null,\s*downloadUrl:\s*direct/,"NARA file URL is not repeated as a preview");
const dpla=archival.slice(archival.indexOf("export async function searchDpla"),archival.indexOf("export async function searchInternetArchive"));
assert.ok(dpla.indexOf('if (resolved.status !== "resolved") continue;')>=0&&dpla.indexOf('if (resolved.status !== "resolved") continue;')<dpla.indexOf('addCandidate(output, "dpla"'),"unresolved DPLA preview cannot become a candidate");

const candidate={schemaVersion:"2.0.0",candidateId:"fixture:direct-no-thumbnail",providerId:"fixture",providerItemId:"one",mediaType:"video",sourceUrl:"https://media.example.test/one",directUrl:"https://media.example.test/one.mp4",thumbnailUrl:null,rights:{status:"KNOWN",license:"cc-by",statement:"Attribution permitted",evidenceUri:"https://media.example.test/rights"},technical:{mimeType:"video/mp4",codec:"h264",bytes:1000,width:1920,height:1080,durationMs:5000,frameRate:30,colorSpace:"bt709",audioChannels:2},relevance:{queryTerms:["test"],matchedTerms:["test"],coverage:1,score:90,warning:false},contentHash:hash("content"),requestHash:hash("request"),fieldStates:Object.fromEntries(["mediaType","sourceUrl","directUrl","rights","mimeType","codec","bytes","width","height","durationMs","frameRate","colorSpace","audioChannels","contentHash"].map(key=>[key,"VALUE"]).concat([["thumbnailUrl","UNKNOWN"]])),provenance:{contractHash:hash("contract"),requestHash:hash("request"),rawRecordHash:hash("raw"),queryVariantId:"query-1",retrievedAt:"2026-10-03T10:00:00.000Z"},transferRecipe:{providerId:"fixture",providerItemId:"one",recordUri:"https://media.example.test/one",adapterHash:hash("adapter"),contractHash:hash("contract"),sourceKind:"video",renditionPolicy:"provider-default",providerMetadata:{}}};
const requirementFixture={opportunityId:"requirement-1",relevanceRubric:{minimumScore:50,minimumCoverage:0.5,observationRequired:false},candidateTreatmentIds:[],dataRefs:[]};
const checked=runCandidateChecks({candidate,requirement:requirementFixture,mediaProbe:{status:"PASS",measured:{durationMs:5000,width:1920,height:1080,fileSha256:hash("media")},evidenceRef:{kind:"media-probe",sha256:hash("media"),source:"fixture"}}});
const technical=checked.checks.find(row=>row.type==="technical");
assert.notEqual(technical.status,"REJECT","a direct NARA file may be usable without a separate thumbnail");
assert.doesNotMatch(technical.reason,/thumbnail\/proxy-only/);
// Ship #9 canary: a rights-rejected pair has no content identity; it closes as a rejection, while an unidentified eligible pair stays an error.
assert.equal(closedBeforeContent({status:"COMPLETE",reviewed:{check:{decision:"REJECT",checks:[]}}}),true);
assert.equal(closedBeforeContent({status:"COMPLETE",reviewed:{check:{decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",checks:[]}}}),false,"an eligible pair without identities is never closed silently");
assert.equal(closedBeforeContent({status:"COMPLETE",reviewed:{check:{decision:"REJECT",checkedPair:{sourceContentSha256:"a",pairViewSha256:"b"}}}}),false,"an identified rejection keeps its observation and review");
assert.ok(checksSource.includes('unit.status==="DEFERRED"||closedBeforeContent(unit)'),"P05 record closes pre-content rejections");
console.log("P05 ladder retry tests passed");
