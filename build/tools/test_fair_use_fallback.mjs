import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {FAIR_USE_RIGHTS_BASIS,FALLBACK_RIGHTS_BASES,KNOWN_RIGHTS_BASES,SUPPORTED_LICENSES,fairUseAdmissionHash,isFallbackRightsBasis,isOpenLicense,isSupportedLicense,parseYoutubeRightsStatement,youtubeRightsFor,validateFairUseAdmission} from "./lib/rights_licenses.mjs";
import {normalizeCandidateV2} from "./lib/candidate_normalizer.mjs";
import {orderP05Options} from "./lib/p05_demand.mjs";
import {loadProviderContract} from "./lib/provider_contracts.mjs";
import {buildCandidateCheckContext,runCandidateChecks} from "./lib/candidate_checks.mjs";
import {buildPCheckedPair,validatePCheckedPair} from "./lib/p_candidate_evidence.mjs";
import {buildFairUseAdmission,applyFairUseFallbackFilter,strikeGuardMatch,buildFairUseClipFields,chooseExcerptWindow,enforceFairUseCaps,excerptCreditsForGraph,fairUseExcerptWindowHash,loadFairUsePolicy,observeFairUseExcerptWindow,sourceCreditText,validateFairUseExcerptWindow} from "./lib/fair_use_fallback.mjs";
import {validate as validateSchema} from "./lib/schema_check.mjs";
import {assessFairUseAllocation,fairUseCapViolations} from "./lib/fair_use_policy.mjs";
import {FIXTURE_EPISODE_RE} from "./lib/fixture_episode.mjs";
import {auditPChapterComposition} from "./lib/p_chapter_audit.mjs";
import {buildPChapterInputIndex} from "./lib/p_chapter_inputs.mjs";
import {emitPChapter} from "./lib/p_render_adapters.mjs";
import {buildP12ClipUseRecords} from "./lib/p12_delivery_supplier.mjs";
import {createProductionMediaServices} from "./lib/p_production_media_services.mjs";

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),"../..");
const CAPS=(()=>{const {policy}=loadFairUsePolicy(ROOT);const clip=policy.maximumClipSeconds*1000,perSource=policy.maximumTotalSecondsPerSourcePerEpisode*1000,episode=Math.floor(policy.maximumEpisodeRuntimeShare*600000),unit=Math.min(5000,clip);return {clip,perSource,episode,unit,overSource:Math.floor(perSource/unit)+1,overEpisode:Math.floor(episode/unit)+1};})();
const HASH=value=>crypto.createHash("sha256").update(value).digest("hex");
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),"fair-use-w437-"));
function fixtureEpisode(){const ids=[...Array(100)].map((_,i)=>`EP${String(900+i).slice(-3)}`);const id=ids.find(value=>FIXTURE_EPISODE_RE.test(value));assert.ok(id);return id;}
function candidate(overrides={}){
  const raw={id:"youtube:fixtureVid01",provider:"youtube",providerId:"fixtureVid01",providerAssetId:"fixtureVid01",sourceUrl:"https://www.youtube.com/watch?v=fixtureVid01",recordUrl:"https://www.youtube.com/watch?v=fixtureVid01",directUrl:"https://www.youtube.com/watch?v=fixtureVid01",downloadUrl:"https://www.youtube.com/watch?v=fixtureVid01",previewUrl:"https://img.example.test/thumb.jpg",mediaType:"video",rawRights:"fair-use-transformative-excerpt; source: Fixture Archive; handle: @fixturearchive; observed licence: standard YouTube licence; YouTube Terms of Service apply",license:FAIR_USE_RIGHTS_BASIS,rightsUri:"https://www.youtube.com/watch?v=fixtureVid01",technicalEvidence:{mimeType:"video/mp4",bytes:1000,width:1280,height:720,durationMs:20000,codec:"avc1.64001F"},contentHash:"a".repeat(64),relevanceQueryTerms:["hoover","dam"],relevanceMatchedTerms:["hoover","dam"],relevanceCoverage:1,relevanceScore:90,relevanceWarning:false,fetchedAt:"2026-10-08T00:00:00.000Z",...overrides};
  return normalizeCandidateV2({providerId:"youtube",raw,contract:loadProviderContract(ROOT,"youtube"),requestContext:{query:"Hoover Dam",queryVariantId:"fixture-query",mediaType:"video"}});
}
function providerCandidate(providerId,overrides={}){
  const raw={providerItemId:"fixture-item",recordUrl:`https://${providerId}.example.test/items/fixture-item`,downloadUrl:`https://${providerId}.example.test/media/fixture-item.jpg`,previewUrl:`https://${providerId}.example.test/preview/fixture-item.jpg`,mediaType:"image",rawRights:"rights unknown",license:"review-required",rightsStatus:"review-required",creator:"Fixture Institution",technicalEvidence:{mimeType:"image/jpeg",bytes:1000,width:1280,height:720},fetchedAt:"2026-10-08T00:00:00.000Z",...overrides};
  return normalizeCandidateV2({providerId,raw,contract:loadProviderContract(ROOT,providerId),requestContext:{query:"fixture",queryVariantId:"fixture-query",mediaType:raw.mediaType}});
}
function requirement(overrides={}){return {opportunityId:"requirement-a",purpose:"Comment on the construction method",mediaType:"video",timing:{startMs:1000,endMs:6000,durationMs:5000},sourceSpan:{claimIds:["claim-a"],wordIds:["word-a"]},candidateTreatmentIds:["video-evidence"],...overrides};}
// The pre-2026-10-23 fallback-only mode stays selectable by policy; this root carries that policy so the mode stays tested.
function fallbackOnlyRoot(){const dir=temp(),{policy}=loadFairUsePolicy(ROOT);policy.fallbackRightsBasis[FAIR_USE_RIGHTS_BASIS].admission="no-open-licence-candidate-for-requirement";fs.mkdirSync(path.join(dir,"build","config"),{recursive:true});fs.writeFileSync(path.join(dir,"build","config","credited_excerpt_policy.json"),JSON.stringify(policy));return dir;}
function admissionFor(c,req){const result=buildFairUseAdmission({root:ROOT,candidate:c,requirement:req,openEligibleCandidateIds:[]});assert.equal(result.admitted,true,result.reason);return result.admission;}
function windowFor(c,req,admission,opts={}){const frameScores=opts.frameScores||Array(20).fill(10).map((v,i)=>i>=7&&i<=11?90:v),chosen=chooseExcerptWindow({frameScores,spanMs:opts.spanMs||req.timing.durationMs,previewMs:opts.previewMs||20000,minimumScore:60});assert.equal(chosen.ok,true);const window={schemaVersion:"FairUseExcerptWindowV1",candidateId:c.candidateId,requirementId:req.opportunityId,admissionHash:admission.admissionHash,sourceContentSha256:opts.sourceContentSha256||"b".repeat(64),previewMs:opts.previewMs||20000,spanMs:opts.spanMs||req.timing.durationMs,frameStepMs:1000,frameScores,minimumScore:60,sourceStartMs:chosen.sourceStartMs,sourceEndMs:chosen.sourceEndMs,scoreSum:chosen.scoreSum,frameCount:chosen.frameCount,observation:{task:"semantic-frame-review",provider:"fixture-observer",model:"gemma-fixture",requestId:"fixture-request",responseSha256:"c".repeat(64),sheetSha256s:["d".repeat(64)]}};window.windowHash=fairUseExcerptWindowHash(window);return window;}
const capability={schemaVersion:"CapabilitySnapshotV1",registryHash:"e".repeat(64),treatments:[{id:"video-evidence",status:"qualified",qualificationRefs:["fixture"],requiredDataKinds:["media-candidate"],rendererDependencies:[],fallbackTreatmentIds:[]}]};

test("rights licences keep fair-use out of the open-licence list",()=>{
  const c=candidate(),req=requirement(),admission=admissionFor(c,req);
  assert.ok(!SUPPORTED_LICENSES.includes(FAIR_USE_RIGHTS_BASIS));assert.ok(KNOWN_RIGHTS_BASES.includes(FAIR_USE_RIGHTS_BASIS));assert.deepEqual(FALLBACK_RIGHTS_BASES,[FAIR_USE_RIGHTS_BASIS]);
  assert.equal(isSupportedLicense(FAIR_USE_RIGHTS_BASIS),false);assert.equal(isSupportedLicense(FAIR_USE_RIGHTS_BASIS,{fairUseAdmission:admission,candidateId:c.candidateId}),true);assert.equal(isSupportedLicense(FAIR_USE_RIGHTS_BASIS,{fairUseAdmission:admission,candidateId:"another"}),false);assert.equal(isOpenLicense("cc-by"),true);assert.equal(isFallbackRightsBasis(FAIR_USE_RIGHTS_BASIS),true);
});

test("credited excerpt policy declares the fair-use fallback",()=>{
  const {policy}=loadFairUsePolicy(ROOT);assert.ok(policy.allowedRightsBasis.includes(FAIR_USE_RIGHTS_BASIS));assert.ok(!policy.rightsBasisRequiringLegalReviewId.includes(FAIR_USE_RIGHTS_BASIS));assert.equal(policy.discovery.automatedYouTubeAudiovisualDownload,false);assert.equal(policy.discovery.automatedYouTubeAudiovisualDownloadByRightsBasis[FAIR_USE_RIGHTS_BASIS],false,"user 2026-10-23: no automated YouTube audiovisual download for any basis");assert.deepEqual([policy.maximumClipSeconds,policy.maximumTotalSecondsPerSourcePerEpisode,policy.maximumEpisodeRuntimeShare],[15,60,0.40]);assert.equal(policy.fallbackRightsBasis[FAIR_USE_RIGHTS_BASIS].admission,"relevance");assert.deepEqual([policy.maximumYoutubeRuntimeShare,policy.maximumContinuousThirdPartySeconds],[0.15,20]);
});

test("fair-use is admitted on relevance beside open-licence candidates; fallback-only mode still denies",()=>{
  const c=candidate(),req=requirement(),beside=buildFairUseAdmission({root:ROOT,candidate:c,requirement:req,openEligibleCandidateIds:["open:one"]});assert.equal(beside.admitted,true,beside.reason);
  const denied=buildFairUseAdmission({root:fallbackOnlyRoot(),candidate:c,requirement:req,openEligibleCandidateIds:["open:one"]});assert.equal(denied.admitted,false);assert.equal(denied.reason,"fair-use fallback denied: open-licence candidates open:one cover requirement requirement-a");
  const admission=admissionFor(c,req);assert.equal(validateFairUseAdmission(admission,{candidateId:c.candidateId,requirementId:req.opportunityId,candidateRights:c.rights}).ok,true);assert.equal(validateFairUseAdmission({...admission,admissionHash:"f".repeat(64)},{candidateId:c.candidateId}).ok,false);
});

test("fair-use fallback admission requires a short claim-backed visual requirement",()=>{
  const c=candidate();assert.match(buildFairUseAdmission({root:ROOT,candidate:c,requirement:requirement({timing:{durationMs:CAPS.clip+1}})}).reason,new RegExp(`${CAPS.clip+1} ms`));assert.equal(buildFairUseAdmission({root:ROOT,candidate:c,requirement:requirement({sourceSpan:{claimIds:[]}})}).reason,"fair-use fallback denied: requirement supports no script claim");assert.equal(buildFairUseAdmission({root:ROOT,candidate:candidate({mediaType:"audio"}),requirement:requirement()}).reason,"fair-use fallback admits video and still-image excerpts only");
});

test("non-open provider records use the fallback basis, retain raw rights, and keep explicit prohibitions invalid",()=>{
  const archive=providerCandidate("internet-archive",{mediaType:"video",downloadUrl:"https://archive.example.test/media/fixture-item.mp4",rawRights:"Rights information unavailable",license:"review-required"});
  assert.equal(archive.rights.status,"KNOWN");assert.equal(archive.rights.license,FAIR_USE_RIGHTS_BASIS);assert.equal(archive.rights.evidenceUri,"https://internet-archive.example.test/items/fixture-item");assert.equal(archive.rights.statement,"Rights information unavailable");assert.equal(archive.rights.originalRights.rawRights,"Rights information unavailable");assert.equal(archive.fieldStates.rights,"VALUE");
  const wiki=providerCandidate("wikimedia",{rawRights:"Copyrighted; non-free image",license:"non-free"});assert.equal(wiki.rights.license,FAIR_USE_RIGHTS_BASIS);assert.equal(wiki.rights.originalRights.creator,"Fixture Institution");assert.equal(sourceCreditText(wiki),"CREDIT: Fixture Institution / Wikimedia Commons");
  const unstated=providerCandidate("dpla",{rawRights:"",license:"",rightsStatus:"review-required"});assert.equal(unstated.rights.statement,"rights not stated by dpla");assert.equal(unstated.rights.status,"KNOWN");
  const prohibited=providerCandidate("wikimedia",{rawRights:"All rights reserved; no reproduction without consent",license:"non-free"});assert.equal(prohibited.rights.status,"INVALID");assert.equal(prohibited.fieldStates.rights,"INVALID");assert.equal(prohibited.rights.license,null);
  const noRecord=providerCandidate("wikimedia",{recordUrl:"",rawRights:"rights unknown",license:"non-free"});assert.equal(noRecord.rights.status,"UNKNOWN");assert.equal(noRecord.rights.license,null);
  const sourceOnly=providerCandidate("wikimedia",{recordUrl:"",sourceUrl:"https://wikimedia.example.test/wiki/Fixture",rawRights:"rights unknown",license:"non-free"});assert.equal(sourceOnly.rights.evidenceUri,"https://wikimedia.example.test/wiki/Fixture");assert.equal(sourceOnly.rights.license,FAIR_USE_RIGHTS_BASIS);
  const open=providerCandidate("wikimedia",{rawRights:"Creative Commons Attribution",license:"cc-by",rightsUri:"https://wikimedia.example.test/rights"});assert.equal(open.rights.status,"KNOWN");assert.equal(open.rights.license,"cc-by");assert.equal(open.rights.statement,"Creative Commons Attribution");assert.equal(open.rights.evidenceUri,"https://wikimedia.example.test/rights");assert.equal(Object.hasOwn(open.rights,"originalRights"),false);
});

test("non-free stills are admitted on relevance and their on-screen time consumes the shared caps",()=>{
  const image=providerCandidate("wikimedia",{rawRights:"non-free",license:"non-free"}),req=requirement({mediaType:"image"});
  assert.equal(buildFairUseAdmission({root:ROOT,candidate:image,requirement:req,openEligibleCandidateIds:["open:image"]}).admitted,true);
  assert.equal(buildFairUseAdmission({root:fallbackOnlyRoot(),candidate:image,requirement:req,openEligibleCandidateIds:["open:image"]}).admitted,false);
  assert.equal(buildFairUseAdmission({root:ROOT,candidate:image,requirement:req,openEligibleCandidateIds:[]}).admitted,true);
  const asset={assetId:"asset-image",candidateId:image.candidateId,assetKind:"image"},graph={nodes:[{nodeId:"still-1",assetId:asset.assetId,kind:"visual",wordStartMs:0,wordEndMs:5000}]};
  assert.equal(enforceFairUseCaps({root:ROOT,renderGraph:graph,assetManifest:{assets:[asset]},candidates:[image],alignment:{audio:{durationMs:600000}}}).totalMs,5000);
  const credits=excerptCreditsForGraph({renderGraph:graph,assetManifest:{assets:[asset]},candidates:[image]});assert.deepEqual(credits.get(asset.assetId),{text:"CREDIT: Fixture Institution / Wikimedia Commons",position:"bottom-left",rightsBasis:FAIR_USE_RIGHTS_BASIS});
  const over={nodes:[{...graph.nodes[0],wordEndMs:CAPS.clip+1}]};assert.throws(()=>enforceFairUseCaps({root:ROOT,renderGraph:over,assetManifest:{assets:[asset]},candidates:[image],alignment:{audio:{durationMs:600000}}}),error=>error.code==="QA_BLOCK");
  const repeated={nodes:[...Array(CAPS.overSource).keys()].map(i=>({nodeId:`still-${i}`,assetId:asset.assetId,kind:"visual",wordStartMs:i*CAPS.unit,wordEndMs:(i+1)*CAPS.unit}))};assert.throws(()=>enforceFairUseCaps({root:ROOT,renderGraph:repeated,assetManifest:{assets:[asset]},candidates:[image],alignment:{audio:{durationMs:600000}}}),error=>error.code==="QA_BLOCK");
});

test("youtube rights map CC BY to an open licence",()=>{
  const cc=youtubeRightsFor({license:"Creative Commons Attribution license (reuse allowed)",channel:"Fixture Archive",uploaderId:"@fixture;archive",webpageUrl:"https://youtube.test/watch?v=x"});assert.equal(cc.license,"cc-by");const normal=youtubeRightsFor({license:null,channel:"Fixture Archive",uploaderId:"@fixturearchive",webpageUrl:"https://youtube.test/watch?v=x"});assert.equal(normal.license,FAIR_USE_RIGHTS_BASIS);assert.deepEqual(parseYoutubeRightsStatement(normal.rawRights),{basis:FAIR_USE_RIGHTS_BASIS,sourceName:"Fixture Archive",handle:"@fixturearchive",observedLicence:"standard YouTube licence"});
});

test("candidate checks pass fair-use rights only with a bound admission and excerpt window",()=>{
  const c=candidate(),req=requirement(),admission=admissionFor(c,req),window=windowFor(c,req,admission,{sourceContentSha256:c.contentHash}),checkContext=buildCandidateCheckContext({requirement:req,rubric:{minimumScore:60,minimumCoverage:0.5}}),base={candidate:c,requirement:req,checkContext,capabilitySnapshot:capability,mediaProbe:{status:"PASS",measured:{fileSha256:c.contentHash,mimeType:"video/mp4",width:1280,height:720,durationMs:20000}}};
  assert.equal(runCandidateChecks({...base}).checks.find(row=>row.type==="rights").status,"REJECT");const checked=runCandidateChecks({...base,fairUseAdmission:admission,fairUseWindow:window});assert.equal(checked.checks.find(row=>row.type==="rights").status,"PASS",checked.checks.find(row=>row.type==="rights").reason);assert.equal(checked.checks.find(row=>row.type==="rights").evidenceRef.sha256.length,64);
});

test("strike guard refuses fair-use from networks, footage houses, studios, leagues and labels",()=>{
  const {policy}=loadFairUsePolicy(ROOT),req=requirement();
  const network=candidate({rawRights:"fair-use-transformative-excerpt; source: CNN; handle: @cnn; observed licence: standard YouTube licence; YouTube Terms of Service apply"});
  assert.match(buildFairUseAdmission({root:ROOT,candidate:network,requirement:req}).reason,/strike guard: tv-network-news "CNN"/);
  const pathe=providerCandidate("internet-archive",{mediaType:"video",downloadUrl:"https://archive.example.test/media/fixture-item.mp4",rawRights:"",creator:"British Pathé"});
  assert.equal(pathe.rights.license,FAIR_USE_RIGHTS_BASIS);assert.match(buildFairUseAdmission({root:ROOT,candidate:pathe,requirement:req}).reason,/strike guard: footage-licensing-house/);
  for(const title of ["Desert fox near Lake Mead","Disneyland opening day","Abc construction crew"])assert.equal(strikeGuardMatch({...candidate(),title},policy),null,title);
  assert.equal(strikeGuardMatch({...candidate(),title:"NBC newsreel"},policy).classId,"tv-network-news");
  const open=providerCandidate("wikimedia",{rawRights:"Creative Commons Attribution",license:"cc-by",rightsUri:"https://wikimedia.example.test/rights",creator:"BBC"});assert.equal(strikeGuardMatch(open,policy),null);
  assert.equal(buildFairUseAdmission({root:ROOT,candidate:candidate(),requirement:req}).admitted,true);
});

test("P06 filter keeps fair-use pairs on relevance and drops them in fallback-only mode",()=>{
  const c=candidate({license:"cc-by",rawRights:"Creative Commons Attribution license; source: Fixture Archive; handle: @fixturearchive; observed licence: Creative Commons Attribution; YouTube Terms of Service apply"}),rows=[{candidateId:c.candidateId,requirementId:"a",decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW"},{candidateId:"fallback-b",requirementId:"a"},{candidateId:"fallback-b",requirementId:"b"}],byId=new Map([[c.candidateId,c],...["fallback-b"].map(id=>[id,{candidateId:id,rights:{license:FAIR_USE_RIGHTS_BASIS}}])]);
  const kept=applyFairUseFallbackFilter({root:ROOT,candidates:[...byId.values()],checks:rows,opportunities:[{opportunityId:"a"},{opportunityId:"b"}],capabilitySnapshot:capability,summarize:()=>{throw new Error("relevance mode never summarises");}});assert.deepEqual(kept.checks,rows);assert.deepEqual(kept.denied,[]);
  const result=applyFairUseFallbackFilter({root:fallbackOnlyRoot(),candidates:[...byId.values()],checks:rows,opportunities:[{opportunityId:"a"},{opportunityId:"b"}],capabilitySnapshot:capability,summarize:({checks})=>({usable:checks.some(row=>row.requirementId==="a")?[{opportunityId:"a",candidateId:c.candidateId}]:[]})});assert.deepEqual(result.checks.map(row=>row.requirementId),["a","b"],JSON.stringify(result));assert.deepEqual(result.denied,[{candidateId:"fallback-b",requirementId:"a",openCandidateIds:[c.candidateId]}]);
});

test("P10 enforces fair-use excerpt caps",()=>{
  const c=candidate(),asset={assetId:"asset-a",candidateId:c.candidateId,assetKind:"video"},graph={nodes:[{nodeId:"node-a",assetId:"asset-a",kind:"visual",wordStartMs:0,wordEndMs:CAPS.clip}]};assert.equal(enforceFairUseCaps({root:ROOT,renderGraph:graph,assetManifest:{assets:[asset]},candidates:[c],alignment:{audio:{durationMs:600000}}}).totalMs,CAPS.clip);
  const cases=[[{...graph.nodes[0],wordEndMs:CAPS.clip+1}],[...Array(CAPS.overSource).keys()].map(i=>({nodeId:`node-${i}`,assetId:"asset-a",kind:"visual",wordStartMs:0,wordEndMs:CAPS.unit})),[...Array(CAPS.overEpisode).keys()].map(i=>({nodeId:`node-${i}`,assetId:`asset-${i}`,kind:"visual",wordStartMs:0,wordEndMs:CAPS.unit}))];
  for(const nodes of cases){const assets=nodes.map(node=>({assetId:node.assetId,candidateId:c.candidateId,assetKind:"video"}));assert.throws(()=>enforceFairUseCaps({root:ROOT,renderGraph:{nodes},assetManifest:{assets},candidates:[c],alignment:{audio:{durationMs:600000}}}),error=>error.code==="QA_BLOCK",JSON.stringify(nodes));}
});

test("P10 binds a lower-left CREDIT to every third-party video",()=>{
  const c=candidate(),asset={assetId:"asset-y",candidateId:c.candidateId,assetKind:"video"},other={assetId:"asset-w",candidateId:"wikimedia:item",assetKind:"video"},owned={assetId:"asset-o",candidateId:"owned:item",assetKind:"video"},image={assetId:"asset-i",candidateId:"image:item",assetKind:"image"};
  const map=excerptCreditsForGraph({renderGraph:{nodes:[asset,other,owned,image].map(row=>({nodeId:row.assetId,assetId:row.assetId,kind:"visual"}))},assetManifest:{assets:[asset,other,owned,image]},candidates:[c,{candidateId:"wikimedia:item",providerId:"wikimedia",rights:{license:"cc-by"}},{candidateId:"owned:item",providerId:"owned-library",rights:{license:"owned"}},{candidateId:"image:item",providerId:"wikimedia",rights:{license:"cc-by"}}]});assert.equal(map.get("asset-y").text,"CREDIT: Fixture Archive / YouTube");assert.equal(map.get("asset-w").text,"CREDIT: Wikimedia Commons");assert.equal(map.has("asset-o"),false);assert.equal(map.has("asset-i"),false);assert.equal(sourceCreditText(c),"CREDIT: Fixture Archive / YouTube");
  const schema=JSON.parse(fs.readFileSync(path.join(ROOT,"build/schemas/PChapterInputV1.schema.json"),"utf8")),assetRow={assetId:"asset-y",path:"media/asset.mp4",sourceHash:"a".repeat(64),assetKind:"video",geometry:{width:1280,height:720},sourceOffsetMs:0,timelineStartMs:0,timelineEndMs:6000,credit:map.get("asset-y")};assert.equal(validateSchema({...baseChapter(),assets:[assetRow]},schema).length,0);
});

function baseChapter(){return {schemaVersion:"PChapterInputV1",episodeId:fixtureEpisode(),runId:"run-v1-"+"a".repeat(64),contextHash:"b".repeat(64),chapterId:"chapter-a",presentationStartMs:0,presentationEndMs:6000,spokenStartMs:0,spokenEndMs:6000,narration:{path:"audio/narration.wav",sha256:"c".repeat(64),sourceStartMs:0,durationMs:6000},assets:[],overlays:[],audioCues:[],graphHash:"d".repeat(64),closureHash:"e".repeat(64),alignmentHash:"f".repeat(64),profileHash:"1".repeat(64),assetManifestHash:"2".repeat(64)};}

test("excerpt window is chosen by the fixed rule, not at 0",()=>{
  const scores=Array(20).fill(10);for(let i=7;i<=11;i++)scores[i]=90;assert.equal(chooseExcerptWindow({frameScores:scores,spanMs:5000,previewMs:20000,minimumScore:60}).sourceStartMs,7000);assert.equal(chooseExcerptWindow({frameScores:scores,spanMs:6000,previewMs:20000,minimumScore:60}).sourceStartMs,6000);assert.equal(chooseExcerptWindow({frameScores:Array(20).fill(10),spanMs:5000,previewMs:20000,minimumScore:60}).ok,false);assert.match(chooseExcerptWindow({frameScores:scores,spanMs:5000,previewMs:4000,minimumScore:60}).reason,/shorter than/);assert.equal(chooseExcerptWindow({frameScores:[90],spanMs:999,previewMs:1000,minimumScore:60}).sourceStartMs,0);
});

test("excerpt window validation fails closed",()=>{
  const c=candidate(),req=requirement(),admission=admissionFor(c,req),window=windowFor(c,req,admission),input={candidateId:c.candidateId,requirementId:req.opportunityId,admissionHash:admission.admissionHash,sourceContentSha256:"b".repeat(64),spanMs:5000,minimumScore:60,maximumPreviewMs:60000};assert.equal(validateFairUseExcerptWindow(window,input).ok,true);
  const stale={...window,sourceStartMs:6500,sourceEndMs:11500};stale.windowHash=fairUseExcerptWindowHash(stale);assert.equal(validateFairUseExcerptWindow(stale,input).ok,false);assert.equal(validateFairUseExcerptWindow({...window,admissionHash:"f".repeat(64)},input).errors[0],"window is bound to another pair");assert.equal(validateFairUseExcerptWindow({...window,windowHash:"f".repeat(64)},input).errors.at(-1),"window hash is stale");
});

test("P05 window observation records the fixed source in-point and preview provenance",async()=>{
  const root=temp(),ep=fixtureEpisode(),c=candidate(),req=requirement({context:{claims:[{claimId:"claim-a",text:"The construction claim"}]}}),admission=admissionFor(c,req),policy=fs.readFileSync(path.join(ROOT,"build/config/credited_excerpt_policy.json"));fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.writeFileSync(path.join(root,"build/config/credited_excerpt_policy.json"),policy);
  try{let requestSeen;const context={root,episode:ep,runId:"run-window-test",policy:{relevanceRubric:{minimumScore:60}},services:{extractFairUseSheets:({dir})=>{const file=path.join(dir,"sheet-01.jpg");fs.writeFileSync(file,Buffer.from([0xff,0xd8,0xff,0xd9]));return [file];},p05ExcerptObserver:async request=>{requestSeen=request;const frames=Array.from({length:20},(_,index)=>({index,score:index>=7&&index<=11?90:10}));return {text:JSON.stringify({frames}),authoredBy:{provider:"gemini",model:"gemma-observer"},requestId:"observer-request"};}}};const result=await observeFairUseExcerptWindow({context,candidate:c,requirement:req,admission,materialization:{file:"preview.mp4",sourceHash:"b".repeat(64)},probe:{measured:{durationMs:20000}}});assert.equal(result.window.sourceStartMs,7000);assert.equal(requestSeen.media[0].mimeType,"image/jpeg");assert.equal(result.window.observation.provider,"gemini");assert.equal(result.window.observation.sheetSha256s[0].length,64);assert.equal(validateFairUseExcerptWindow(result.window,{candidateId:c.candidateId,requirementId:req.opportunityId,admissionHash:admission.admissionHash,sourceContentSha256:"b".repeat(64),spanMs:5000,minimumScore:60,maximumPreviewMs:60000}).ok,true);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("P05 still observation binds one image to the full on-screen span",async()=>{
  const root=temp(),ep=fixtureEpisode(),c=providerCandidate("wikimedia",{rawRights:"non-free",license:"non-free"}),req=requirement({mediaType:"image"}),admission=admissionFor(c,req);fs.mkdirSync(path.join(root,"build/config"),{recursive:true});fs.copyFileSync(path.join(ROOT,"build/config/credited_excerpt_policy.json"),path.join(root,"build/config/credited_excerpt_policy.json"));
  try{let seen;const context={root,episode:ep,runId:"run-still-test",policy:{relevanceRubric:{minimumScore:60}},services:{extractFairUseSheets:({dir,still})=>{assert.equal(still,true);const file=path.join(dir,"sheet-01.jpg");fs.writeFileSync(file,Buffer.from([0xff,0xd8,0xff,0xd9]));return [file];},p05ExcerptObserver:async request=>{seen=request;return {text:JSON.stringify({frames:[{index:0,score:84}]}),authoredBy:{provider:"gemini",model:"gemma-observer"},requestId:"still-observer"};}}};const result=await observeFairUseExcerptWindow({context,candidate:c,requirement:req,admission,materialization:{file:"image.jpg",sourceHash:"b".repeat(64)},probe:{measured:{width:1280,height:720}}});assert.equal(result.window.sourceStartMs,0);assert.equal(result.window.sourceEndMs,5000);assert.deepEqual(result.window.frameScores,[84,84,84,84,84]);assert.equal(JSON.parse(seen.userText).frameCount,1);assert.equal(validateFairUseExcerptWindow(result.window,{candidateId:c.candidateId,requirementId:req.opportunityId,admissionHash:admission.admissionHash,sourceContentSha256:"b".repeat(64),spanMs:5000,minimumScore:60,maximumPreviewMs:60000}).ok,true);}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("PCheckedPairV1 binds excerpt window without changing legacy pair identity",()=>{
  const c=candidate(),req=requirement(),admission=admissionFor(c,req),window=windowFor(c,req,admission),checkContext=buildCandidateCheckContext({requirement:req,rubric:{minimumScore:60,minimumCoverage:0.5}}),check={candidateId:c.candidateId,requirementId:req.opportunityId,checks:[],decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW"},materialization={sourceHash:"b".repeat(64),probe:{status:"PASS"}};
  const legacy=buildPCheckedPair({candidate:c,requirement:req,check,checkContext,materialization}),withWindow=buildPCheckedPair({candidate:c,requirement:req,check,checkContext,materialization,excerptWindow:window});assert.equal(Object.hasOwn(legacy,"excerptWindow"),false);assert.equal(validatePCheckedPair(withWindow).ok,true);assert.notEqual(legacy.pairViewSha256,withWindow.pairViewSha256);
});

test("P12 records commentary purpose, claim and four factors for fair-use excerpts",()=>{
  const c=candidate(),req=requirement(),admission=admissionFor(c,req),window=windowFor(c,req,admission),rights={type:"rights",status:"PASS",evidenceRef:{sha256:"a".repeat(64)}},check={candidateId:c.candidateId,requirementId:req.opportunityId,decision:"ELIGIBLE_FOR_EDITORIAL_REVIEW",checks:[rights],checkedPair:{excerptWindow:window}},asset={candidateId:c.candidateId,assetId:"asset-a",path:"videos/media.mp4",sourceHash:"b".repeat(64),rightsReceiptHash:"c".repeat(64)};
  const records=buildP12ClipUseRecords({allocation:{beats:[{beatId:"beat-a",candidateId:c.candidateId,opportunityIds:[req.opportunityId],wordStartMs:1000,wordEndMs:6000}]},overlays:{overlays:[]},census:{allocations:[{candidateId:c.candidateId,requirementId:req.opportunityId,beatId:"beat-a"}]},selectedAssets:{assets:[asset]},checks:[check],candidates:[c],sourceMaterializations:{assets:[asset]},scriptPackage:{beats:[{beatId:"beat-a",narration:"A narrated claim"}],claims:[{claimId:"claim-a",text:"The claim text"}]},opportunities:[req],root:ROOT});assert.equal(records[0].rightsBasis,"fair-use-assessed");assert.equal(records[0].decision,"use-muted");assert.equal(records[0].commentaryPurpose,req.purpose);assert.equal(records[0].claimSupported,"The claim text");assert.ok(Object.values(records[0].fourFactors).every(value=>value));assert.equal(records[0].credit.text,"CREDIT: Fixture Archive / YouTube");assert.equal(records[0].source.startSec,7);assert.equal(records[0].source.endSec,12);
});

test("materializer refuses a fair-use candidate without admission before any transfer",async()=>{
  const c=candidate(),req=requirement();let transfers=0;const context={...{},root:ROOT,episode:fixtureEpisode(),runId:"run-v1-"+"a".repeat(64),services:{downloadProviderCandidate:async()=>{transfers++;throw new Error("transfer must not run");}}};const services=createProductionMediaServices({context});
  await assert.rejects(()=>services.materializeCandidate({context,candidate:c,requirement:req,expectedMediaKind:"video",rightsReceipt:c.rights,runId:context.runId}),error=>error.code==="UNKNOWN_RIGHTS");assert.equal(transfers,0);
});

test("P11 audit requires a bound credit and muted video",()=>{
  const root=temp(),episode=fixtureEpisode(),chapterId="chapter-a",chapterDir=path.join(root,"videos",episode,"chapters",chapterId);fs.mkdirSync(chapterDir,{recursive:true});
  try{const chapter=baseChapter();Object.assign(chapter,{episodeId:episode,chapterId,presentationStartMs:1000,presentationEndMs:6000});chapter.assets=[{assetId:"asset-a",path:"media/a.mp4",sourceHash:"a".repeat(64),assetKind:"video",geometry:{width:1280,height:720},sourceOffsetMs:0,timelineStartMs:1000,timelineEndMs:6000,credit:{text:"CREDIT: Fixture Archive / YouTube",position:"bottom-left",rightsBasis:FAIR_USE_RIGHTS_BASIS}}];chapter.overlays=[{nodeId:"node-a",beatId:"beat-a",assetId:"asset-a",sourceHash:"a".repeat(64),rightsReceipt:"b".repeat(64),treatmentId:"video-treatment",treatmentParameters:{},rendererDependencies:[],wordStartMs:0,wordEndMs:6000,sourceOffsetMs:7000}];const renderGraph={graphHash:"c".repeat(64),nodes:[{nodeId:"node-a",kind:"visual",assetId:"asset-a",wordStartMs:0,wordEndMs:6000}]},composition={inputHash:"d".repeat(64)},timeline={items:[{id:`chapter-mix-${chapterId}`,kind:"audio",startMs:0,durationMs:5000},{id:"node-a",kind:"video",startMs:0,durationMs:5000}]};fs.writeFileSync(path.join(chapterDir,"timeline.json"),JSON.stringify(timeline));const context={episode};const makeHtml=(credit=true,muted=true)=>`<main data-composition-id="p11-${episode}-${chapterId}" data-width="1280" data-height="720" style="overflow:hidden"><div class="clip" data-node-id="node-a"><div data-registered-treatment="video-treatment"><video src="x" data-media-start="8.000" ${muted?"muted":""}></video>${credit?'<div data-credit-for="asset-a"></div>':""}</div><div data-safe-zone="true"></div></div></main>`;fs.writeFileSync(path.join(chapterDir,"index.html"),makeHtml());let audit=auditPChapterComposition({root,context,renderGraph,chapterInput:chapter,composition});assert.ok(audit.chapters[0].checks.every(row=>row.status==="PASS"));fs.writeFileSync(path.join(chapterDir,"index.html"),makeHtml(false));audit=auditPChapterComposition({root,context,renderGraph,chapterInput:chapter,composition});assert.equal(audit.chapters[0].checks.find(row=>row.id==="content").status,"FAIL");fs.writeFileSync(path.join(chapterDir,"index.html"),makeHtml(true,false));audit=auditPChapterComposition({root,context,renderGraph,chapterInput:chapter,composition});assert.equal(audit.chapters[0].checks.find(row=>row.id==="media").status,"FAIL");}finally{fs.rmSync(root,{recursive:true,force:true});}
});

test("stage producers route fair-use through the fallback helpers",()=>{
  const sources={p05:fs.readFileSync(path.join(ROOT,"build/tools/p05_checks.mjs"),"utf8"),p06:fs.readFileSync(path.join(ROOT,"build/tools/p06_inventory_gate.mjs"),"utf8"),p10:fs.readFileSync(path.join(ROOT,"build/tools/p10_lock_compile.mjs"),"utf8"),render:fs.readFileSync(path.join(ROOT,"build/tools/lib/p_render_adapters.mjs"),"utf8"),media:fs.readFileSync(path.join(ROOT,"build/tools/lib/p_media_adapters.mjs"),"utf8")+fs.readFileSync(path.join(ROOT,"build/tools/lib/p05_pair_checks.mjs"),"utf8")};assert.match(sources.p05,/orderP05Options\(/);{const pair=(id,license)=>({candidate:{candidateId:id,mediaType:"video",rights:{license},relevance:{score:id==="fair"?99:1}},requirement:{}});assert.deepEqual(orderP05Options([pair("fair",FAIR_USE_RIGHTS_BASIS),pair("open","cc-by")],{metadataBands:{strongCoverage:0.67}}).map(row=>row.candidate.candidateId),["open","fair"],"W557 P05 orders open-rights options before fair-use fallbacks regardless of relevance");}assert.match(sources.p05,/buildFairUseAdmission\(/);assert.match(sources.p06,/applyFairUseFallbackFilter\(/);assert.match(sources.p10,/enforceFairUseCaps\(/);assert.match(sources.p10,/excerptCreditsForGraph\(/);assert.match(sources.p10,/excerptWindowsForGraph\(/);assert.match(sources.render,/sourceCreditHtml\(/);assert.match(sources.render,/data-media-start/);assert.match(sources.media,/observeFairUseExcerptWindow\(/);
});

test("YouTube policy guards: YouTube share and continuous third-party picture are capped at P07 and P10",()=>{
  const {policy}=loadFairUsePolicy(ROOT),use=(startMs,endMs,providerId="youtube",sourceKey=`${providerId}:${startMs}`)=>({startMs,endMs,providerId,sourceKey});
  assert.deepEqual(fairUseCapViolations({policy,uses:[use(0,10000)],runtimeMs:600000}),[]);
  const youtube=[...Array(10).keys()].map(i=>use(i*30000,i*30000+10000));
  assert.ok(fairUseCapViolations({policy,uses:youtube,runtimeMs:600000}).some(row=>row.key==="fairUse.youtubeRuntimeShare"),"100 s of YouTube in 600 s exceeds 15%");
  assert.ok(!fairUseCapViolations({policy,uses:youtube.map(row=>({...row,providerId:"internet-archive"})),runtimeMs:600000}).some(row=>row.key.startsWith("fairUse.youtube")),"archive excerpts count only toward the overall cap");
  const run=fairUseCapViolations({policy,uses:[use(0,12000,"internet-archive"),use(12100,24000,"dpla")],runtimeMs:600000});
  assert.equal(run.find(row=>row.key==="fairUse.continuousSeconds")?.actual,24,"two adjacent excerpts form one 24 s third-party stretch");
  assert.ok(!fairUseCapViolations({policy,uses:[use(0,12000,"internet-archive"),use(13000,24000,"dpla")],runtimeMs:600000}).some(row=>row.key==="fairUse.continuousSeconds"),"a 1 s break of our own picture ends the stretch");
  const c=candidate(),beats=[{beatId:"b1",candidateId:c.candidateId,wordStartMs:0,wordEndMs:12000},{beatId:"b2",candidateId:c.candidateId,wordStartMs:12000,wordEndMs:24000},{beatId:"b3",candidateId:"open",wordStartMs:24000,wordEndMs:600000}];
  const keys=assessFairUseAllocation({root:ROOT,beats,candidates:[c,{candidateId:"open",rights:{license:"cc-by"}}]}).map(row=>row.key);
  assert.ok(keys.includes("fairUse.continuousSeconds")&&keys.includes("fairUse.youtubeRuntimeShare")===false,JSON.stringify(keys));
  const asset={assetId:"a",candidateId:c.candidateId,assetKind:"video"},nodes=[{nodeId:"n1",assetId:"a",kind:"visual",wordStartMs:0,wordEndMs:12000},{nodeId:"n2",assetId:"a",kind:"visual",wordStartMs:12000,wordEndMs:24000}];
  assert.throws(()=>enforceFairUseCaps({root:ROOT,renderGraph:{nodes},assetManifest:{assets:[asset]},candidates:[c],alignment:{audio:{durationMs:600000}}}),error=>error.code==="QA_BLOCK"&&/fairUse.continuousSeconds/.test(error.message));
});
