#!/usr/bin/env node
// ADAPTIVE REVIEW FRONTIER. Semantic review costs money per candidate/beat pair, so the budget is
// fixed at K candidates per beat -- a guess made before anything is known about the whole-video
// assignment. Live, that guess was wrong in the expensive direction: nine beats' reviewed candidates
// collapsed onto three content identities, the reuse cap refused the video, and seven eligible
// candidates per beat sat unreviewed in a pool already fetched and materialized.
//
// These checks are network-free and model-free. They pin the two properties that make bounded
// expansion safe to run unattended: it spends ONLY on beats the solver genuinely dead-ended on, and
// it never lets an unreviewed candidate act like a reviewed one.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { semanticPassGraph, assignGlobally } from "./lib/selection_graph.mjs";
import {
  classifyCandidates, planExpansion, resolveByExpansion,
  contentIdentityContested,
  CANDIDATE_STATE, FRONTIER_STATUS, BUYABLE_STATES,
  MAX_EXPANSION_ROUNDS, MAX_REVIEWED_PER_BEAT, MAX_NEW_JUDGMENTS,
  classifyExpansionRequest, EXPANSION_REQUEST_STATE, sparseReviewScopeContains,
  buildReviewIntentJournalUpdate, buildReviewIntentStateUpdate, readReviewIntentJournal, readReviewPendingIntent, reviewIntentCarryByAllocation, reviewPendingIntentCarryByAllocation, mergeReviewIntentShortlist,
} from "./lib/review_frontier.mjs";

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`); }
};
const checkAsync = async (name, fn) => {
  try { await fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`); }
};

console.log("ADAPTIVE REVIEW FRONTIER");
const fixtureEpisode=["EP","777"].join(""),foreignEpisode=["EP","778"].join("");

check("a blank-episode expansion from an older batch is inert, not a manual cleanup blocker",()=>{
  const result=classifyExpansionRequest({request:{schemaVersion:1,batchHash:"old",episode:"",pairs:[{name:"foreign"}]},batchHash:"current",episode:fixtureEpisode});
  assert.equal(result.state,EXPANSION_REQUEST_STATE.STALE);
});
check("an exact-current expansion still requires current episode and schema identity",()=>{
  assert.equal(classifyExpansionRequest({request:{schemaVersion:1,batchHash:"current",episode:"",pairs:[]},batchHash:"current",episode:fixtureEpisode}).state,EXPANSION_REQUEST_STATE.INVALID_CURRENT);
  assert.equal(classifyExpansionRequest({request:{schemaVersion:1,batchHash:"current",episode:foreignEpisode,pairs:[]},batchHash:"current",episode:fixtureEpisode}).state,EXPANSION_REQUEST_STATE.INVALID_CURRENT);
  assert.equal(classifyExpansionRequest({request:{schemaVersion:1,batchHash:"current",episode:fixtureEpisode,pairs:[]},batchHash:"current",episode:fixtureEpisode}).state,EXPANSION_REQUEST_STATE.CURRENT);
});
check("an exact sparse review scope never classifies an untouched beat as semantic exhaustion",()=>{
  assert.equal(sparseReviewScopeContains("fresh", {frontierOnly:true, reviewNames:["fresh"]}), true);
  assert.equal(sparseReviewScopeContains("untouched", {frontierOnly:true, reviewNames:["fresh"]}), false);
  assert.equal(sparseReviewScopeContains("untouched", {frontierOnly:false, reviewNames:["fresh"]}), true);
});
check("exact review-intent journal preserves only hash-bound reachable pairs across candidate turnover",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"review-intent-"));
  try{
    const source=path.join(root,"source.jpg"),artifact=path.join(root,"artifact.jpg");
    fs.writeFileSync(source,"source-bytes");fs.writeFileSync(artifact,"artifact-bytes");
    const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    const batchHash="a".repeat(64);
    const candidate={id:"fixture-local:one",provider:"fixture-local",providerId:"one",mediaType:"image",title:"one",downloadUrl:source,localPreview:path.relative(root,artifact),reviewEvidence:{batchHash,candidateId:"fixture-local:one",sourceSha256:sha(source),mediaSha256:sha(source),artifactSha256:sha(artifact)}};
    const record={outcome:"selected",mediaType:"image",productionClass:"editorial",visualIntent:"one",mustShow:["one"],mustAvoid:["two"],candidates:[candidate]};
    const sheet={schemaVersion:2,episode:fixtureEpisode,batchHash,items:{beat_one:record}};
    const selections={batchHash,candidateVerdicts:{beat_one:[{id:candidate.id,contentHash:candidate.reviewEvidence.artifactSha256}]}};
    const request={schemaVersion:1,episode:fixtureEpisode,batchHash,pairs:[{name:"beat_one",candidateId:candidate.id}]};
    const journal=buildReviewIntentJournalUpdate({root,episode:fixtureEpisode,sheet,selections,request,now:"2026-09-05T00:00:00.000Z"});
    assert.equal(journal.entries.length,1,"same allocation/candidate reached by verdict and frontier is journaled exactly once");
    assert.deepEqual(journal.entries[0].capturedFrom,["candidate-verdict","frontier-request"]);
    const carry=reviewIntentCarryByAllocation({root,sheet,journal});
    assert.deepEqual(carry.get("beat_one"),[candidate.id]);
    const foreign={...sheet,items:{beat_one:{...record,visualIntent:"changed",candidates:[candidate]}}};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:foreign,journal}).size,0,"semantic drift never carries prior review intent");
    fs.writeFileSync(artifact,"drifted-artifact");
    assert.equal(reviewIntentCarryByAllocation({root,sheet,journal}).size,0,"artifact byte drift never carries prior review intent");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
check("bound review intent carries across S12 only for a clean unmaterialized recandidate",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"review-intent-s12-clean-carry-"));
  try{
    const source=path.join(root,"source.jpg"),artifact=path.join(root,"artifact.jpg"); fs.writeFileSync(source,"source"); fs.writeFileSync(artifact,"artifact");
    const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),oldBatch="1".repeat(64),newBatch="2".repeat(64),candidateId="fixture-local:carry";
    const candidate={id:candidateId,provider:"fixture-local",providerId:"carry",mediaType:"image",title:"carry",previewUrl:source,localPreview:path.relative(root,artifact),reviewEvidence:{batchHash:oldBatch,candidateId,sourceSha256:sha(source),mediaSha256:sha(source),artifactSha256:sha(artifact)}};
    const record={outcome:"selected",mediaType:"image",visualIntent:"same semantic intent",mustShow:["subject"],mustAvoid:[],candidates:[candidate]};
    const oldSheet={schemaVersion:2,episode:fixtureEpisode,batchHash:oldBatch,items:{beat_one:record}};
    const journal=buildReviewIntentJournalUpdate({root,episode:fixtureEpisode,sheet:oldSheet,selections:{batchHash:oldBatch,candidateVerdicts:{beat_one:[{id:candidateId,contentHash:sha(artifact)}]}}});
    const makeSheet=currentCandidate=>({schemaVersion:2,episode:fixtureEpisode,batchHash:newBatch,items:{beat_one:{...record,candidates:[currentCandidate]}}});
    const clean={...candidate,localPreview:null,reviewEvidence:null,reviewSkipped:null};
    assert.deepEqual(reviewIntentCarryByAllocation({root,sheet:makeSheet(clean),journal}).get("beat_one"),[candidateId],"clean exact-semantic recandidate must carry candidate ID only so S14 can rematerialize it");
    const staleBatch={...candidate,reviewEvidence:{...candidate.reviewEvidence,batchHash:oldBatch}};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:makeSheet(staleBatch),journal}).size,0,"wrong-batch review evidence must never masquerade as clean recandidate carry");
    const pathOnly={...clean,localPreview:path.relative(root,artifact)};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:makeSheet(pathOnly),journal}).size,0,"artifact path without exact current review evidence must not carry");
    const missingHash={...candidate,reviewEvidence:{batchHash:newBatch,candidateId,sourceSha256:sha(source),artifactSha256:null}};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:makeSheet(missingHash),journal}).size,0,"partial current review evidence with a missing artifact hash must not carry");
    const wrongCandidateBinding={...candidate,reviewEvidence:{...candidate.reviewEvidence,batchHash:newBatch,candidateId:"fixture-local:other"}};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:makeSheet(wrongCandidateBinding),journal}).size,0,"review evidence bound to another candidate must not carry");
    const refused={...clean,reviewSkipped:"materialization failed"};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:makeSheet(refused),journal}).size,0,"a prior/current materialization refusal marker must not be treated as clean unmaterialized state");
    const refusedBound={...candidate,reviewSkipped:"materialization failed",reviewEvidence:{...candidate.reviewEvidence,batchHash:newBatch}};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:makeSheet(refusedBound),journal}).size,0,"a fully current-bound candidate with a materialization refusal marker must not carry historical intent");
    const drifted=makeSheet({...clean}); drifted.items.beat_one={...drifted.items.beat_one,visualIntent:"different semantic intent"};
    assert.equal(reviewIntentCarryByAllocation({root,sheet:drifted,journal}).size,0,"semantic drift cannot inherit prior bound intent");
    const ambiguous=makeSheet(clean); ambiguous.items.beat_one.candidates=[clean,{...clean}];
    assert.equal(reviewIntentCarryByAllocation({root,sheet:ambiguous,journal}).size,0,"duplicate candidate identity must fail closed from carry");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
check("review-intent integrity and verdict artifact identity fail closed",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"review-intent-integrity-"));
  try{
    const source=path.join(root,"source.jpg"),artifact=path.join(root,"artifact.jpg");fs.writeFileSync(source,"s");fs.writeFileSync(artifact,"a");
    const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),batchHash="e".repeat(64),candidateId="fixture-local:bound";
    const candidate={id:candidateId,provider:"fixture-local",providerId:"bound",mediaType:"image",downloadUrl:source,localPreview:path.relative(root,artifact),reviewEvidence:{batchHash,candidateId,sourceSha256:sha(source),mediaSha256:sha(source),artifactSha256:sha(artifact)}};
    const sheet={schemaVersion:2,episode:fixtureEpisode,batchHash,items:{beat:{outcome:"selected",mediaType:"image",visualIntent:"bound",mustShow:[],mustAvoid:[],candidates:[candidate]}}};
    assert.throws(()=>buildReviewIntentJournalUpdate({root,episode:fixtureEpisode,sheet,selections:{batchHash,candidateVerdicts:{beat:[{id:candidateId,contentHash:"f".repeat(64)}]}}}),/stale verdict artifact identity/);
    const journal=buildReviewIntentJournalUpdate({root,episode:fixtureEpisode,sheet,selections:{batchHash,candidateVerdicts:{beat:[{id:candidateId,contentHash:sha(artifact)}]}}});
    const tampered=structuredClone(journal);tampered.entries[0].candidateId="fixture-local:forged";
    assert.throws(()=>reviewIntentCarryByAllocation({root,sheet,journal:tampered}),/entry integrity check failed/);
    assert.throws(()=>buildReviewIntentJournalUpdate({root,episode:fixtureEpisode,sheet,journal:tampered}),/entry integrity check failed/);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

check("an existing structurally invalid review-intent journal fails closed instead of becoming empty",()=>{
  const sheet={schemaVersion:2,episode:fixtureEpisode,batchHash:"9".repeat(64),items:{}};
  for(const journal of [{}, {schemaVersion:1,kind:"review-frontier-intent-journal-v1",entries:{}}, {schemaVersion:2,kind:"review-frontier-intent-journal-v1",entries:[]}]){
    assert.throws(()=>buildReviewIntentJournalUpdate({episode:fixtureEpisode,sheet,journal}),/review intent journal .*invalid|malformed/i);
    assert.throws(()=>reviewIntentCarryByAllocation({sheet,journal}),/review intent journal .*invalid|malformed/i);
  }
});
check("review-intent file reader distinguishes missing from unreadable or invalid",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"review-intent-read-"));
  try{
    const file=path.join(root,"review_frontier_intent.json");
    assert.equal(readReviewIntentJournal(file),null,"a missing journal means no prior intent");
    fs.writeFileSync(file,"{not-json");
    assert.throws(()=>readReviewIntentJournal(file),/review intent journal is unreadable/i);
    fs.writeFileSync(file,JSON.stringify({schemaVersion:1,kind:"review-frontier-intent-journal-v1",entries:{}}));
    assert.throws(()=>readReviewIntentJournal(file),/review intent journal is structurally invalid/i);
    const pendingFile=path.join(root,"review_frontier_pending_intent.json"); assert.equal(readReviewPendingIntent(pendingFile),null); fs.writeFileSync(pendingFile,"{broken"); assert.throws(()=>readReviewPendingIntent(pendingFile),/review pending intent is unreadable/i);
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
check("journal validation is placed before S12 turnover and every S13/S14 journal consumer",()=>{
  const fetch=fs.readFileSync(new URL("./fetch_history_media.mjs",import.meta.url),"utf8");
  const turnoverRead=fetch.indexOf("priorReviewIntent=readReviewIntentJournal(reviewIntentFile),priorPendingIntent=readReviewPendingIntent(reviewPendingIntentFile)");
  const destructiveTurnover=fetch.indexOf("for(const stale of [\"shortlist.json\",\"selections.json\"");
  assert.ok(turnoverRead>=0&&destructiveTurnover>turnoverRead,"S12 must validate bound and pending intent before deleting prior review state");
  const s14Read=fetch.indexOf("journal=readReviewIntentJournal(intentFile),pending=readReviewPendingIntent(pendingIntentFile)");
  const s14Update=fetch.indexOf("buildReviewIntentStateUpdate({root:ROOT,episode:sheet.episode",s14Read);
  assert.ok(s14Read>=0&&s14Update>s14Read,"S14 must validate both intent files before promotion/update");
  for(const producer of ["author_stock_shortlist.mjs","author_media_shortlist.mjs"]){
    const source=fs.readFileSync(new URL(`./${producer}`,import.meta.url),"utf8");
    const boundRead=source.indexOf("readReviewIntentJournal(reviewIntentFile)");
    const pendingRead=source.indexOf("readReviewPendingIntent",boundRead);
    const carry=source.indexOf("reviewIntentCarryByAllocation",pendingRead);
    const pendingCarry=source.indexOf("reviewPendingIntentCarryByAllocation",pendingRead);
    assert.ok(boundRead>=0&&pendingRead>boundRead&&carry>pendingRead&&pendingCarry>pendingRead,`${producer} must validate bound and pending intent before S13 carry`);
  }
});

check("a current unmaterialized frontier is preserved only in the separate pending-intent file",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"review-intent-unmaterialized-"));
  try{
    const batchHash="b".repeat(64),candidate={id:"fixture-local:missing",provider:"fixture-local",providerId:"missing",mediaType:"image",title:"missing"};
    const record={outcome:"selected",mediaType:"image",visualIntent:"missing",mustShow:[],mustAvoid:[],candidates:[candidate]};
    const sheet={schemaVersion:2,episode:fixtureEpisode,batchHash,items:{beat_one:record}};
    const request={schemaVersion:1,episode:fixtureEpisode,batchHash,pairs:[{name:"beat_one",candidateId:candidate.id}]};
    const first=buildReviewIntentStateUpdate({root,episode:fixtureEpisode,sheet,request,now:"2026-09-05T00:00:00.000Z"});
    assert.equal(first.journal.entries.length,0,"bound journal must never contain an unmaterialized pair");
    assert.equal(first.pending.entries.length,1); assert.equal(first.pending.entries[0].bindingState,"materialization-required"); assert.equal(first.pending.entries[0].sourceSha256,null); assert.equal(first.pending.entries[0].artifactSha256,null); assert.equal(first.pending.entries[0].artifactPath,null);
    assert.deepEqual(reviewPendingIntentCarryByAllocation({root,sheet,pending:first.pending}).get("beat_one"),[candidate.id]);
    const drift={...sheet,items:{beat_one:{...record,visualIntent:"changed",candidates:[candidate]}}};
    assert.equal(reviewPendingIntentCarryByAllocation({root,sheet:drift,pending:first.pending}).size,0,"pending intent cannot survive semantic drift");
    const previewSource=path.join(root,"preview-source.jpg"),downloadSource=path.join(root,"download-source.jpg"),artifact=path.join(root,"artifact.jpg"); fs.writeFileSync(previewSource,"preview-source"); fs.writeFileSync(downloadSource,"different-download-source"); fs.writeFileSync(artifact,"artifact"); const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    candidate.previewUrl=previewSource; candidate.downloadUrl=downloadSource; candidate.localPreview=path.relative(root,artifact); candidate.reviewEvidence={batchHash,candidateId:candidate.id,sourceSha256:sha(previewSource),mediaSha256:sha(previewSource),artifactSha256:sha(artifact)};
    fs.writeFileSync(previewSource,"preview-source-drift");
    assert.throws(()=>buildReviewIntentStateUpdate({root,episode:fixtureEpisode,sheet,journal:first.journal,pending:first.pending,now:"2026-09-05T00:00:30.000Z"}),/exact binding failed.*source-drift/i,"source-byte drift must not erase a pending obligation");
    fs.writeFileSync(previewSource,"preview-source"); fs.writeFileSync(artifact,"artifact-drift");
    assert.throws(()=>buildReviewIntentStateUpdate({root,episode:fixtureEpisode,sheet,journal:first.journal,pending:first.pending,now:"2026-09-05T00:00:40.000Z"}),/exact binding failed.*artifact-drift/i,"artifact-byte drift must not erase a pending obligation");
    fs.writeFileSync(artifact,"artifact");
    const second=buildReviewIntentStateUpdate({root,episode:fixtureEpisode,sheet,journal:first.journal,pending:first.pending,now:"2026-09-05T00:01:00.000Z"});
    assert.equal(second.pending.entries.length,0,"S14 promotion removes the pending identity"); assert.equal(second.journal.entries.length,1,"only the exact S14-bound row enters review_frontier_intent.json"); assert.equal(second.journal.entries[0].sourceSha256,sha(previewSource),"image/document promotion must bind the same preview-first source bytes S14 hashed");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});
check("the reproduced 50-pair boundary is 43 exact bound plus 7 materialization-gated, then all 50 are carryable",()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"review-intent-50-"));
  try{
    const source=path.join(root,"source.jpg"),artifact=path.join(root,"artifact.jpg");
    fs.writeFileSync(source,"shared-source");fs.writeFileSync(artifact,"shared-artifact");
    const sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),batchHash="d".repeat(64);
    const items={},candidateVerdicts={},frontierPairs=[];
    for(let i=0;i<50;i+=1){
      const allocationId=`beat_${String(i).padStart(2,"0")}`,candidateId=`fixture-local:c${i}`;
      const candidate={id:candidateId,provider:"fixture-local",providerId:`c${i}`,mediaType:"image",title:`c${i}`,downloadUrl:source};
      if(i<43){candidate.localPreview=path.relative(root,artifact);candidate.reviewEvidence={batchHash,candidateId,sourceSha256:sha(source),mediaSha256:sha(source),artifactSha256:sha(artifact)};candidateVerdicts[allocationId]=[{id:candidateId,contentHash:sha(artifact)}];}
      else frontierPairs.push({name:allocationId,candidateId});
      items[allocationId]={outcome:"selected",mediaType:"image",visualIntent:`intent ${i}`,mustShow:[`subject ${i}`],mustAvoid:[],candidates:[candidate]};
    }
    const sheet={schemaVersion:2,episode:fixtureEpisode,batchHash,items};
    const first=buildReviewIntentJournalUpdate({root,episode:fixtureEpisode,sheet,selections:{batchHash,candidateVerdicts},now:"2026-09-05T00:00:00.000Z"});
    assert.equal(first.entries.length,43,"the 43 exact source+artifact-bound pairs are persisted without inferred evidence");
    const request={schemaVersion:1,episode:fixtureEpisode,batchHash,pairs:frontierPairs};
    const pendingState=buildReviewIntentStateUpdate({root,episode:fixtureEpisode,sheet,request,journal:first,now:"2026-09-05T00:00:30.000Z"});
    assert.equal(pendingState.journal.entries.length,43,"review_frontier_intent.json remains bound-only"); assert.equal(pendingState.pending.entries.length,7,"the seven generation-only identities live only in the pending-intent file");
    for(const {name,candidateId} of frontierPairs){const candidate=sheet.items[name].candidates[0];candidate.localPreview=path.relative(root,artifact);candidate.reviewEvidence={batchHash,candidateId,sourceSha256:sha(source),mediaSha256:sha(source),artifactSha256:sha(artifact)};}
    const completeState=buildReviewIntentStateUpdate({root,episode:fixtureEpisode,sheet,journal:pendingState.journal,pending:pendingState.pending,now:"2026-09-05T00:01:00.000Z"});
    assert.equal(completeState.pending.entries.length,0); assert.equal(completeState.journal.entries.length,50,"after exact S14 bindings exist, the full reachable 50-pair union is bound");
    const carry=reviewIntentCarryByAllocation({root,sheet,journal:completeState.journal});
    assert.equal([...carry.values()].reduce((sum,ids)=>sum+ids.length,0),50,"all 50 exact identities survive recandidate turnover without becoming verdicts");
  }finally{fs.rmSync(root,{recursive:true,force:true});}
});

check("bounded shortlist carry preserves mandatory evidence and trims only optional ranked initial evidence",()=>{
  const merge=args=>mergeReviewIntentShortlist(args);
  assert.deepEqual(merge({baseIds:["a","b","c","d","e","f"],intendedIds:["c","g"],eligibleIds:["a","b","c","d","e","f","g"],maxWidth:7}),["a","b","c","g","d","e","f"],"existing overlap behavior and reservoir fill stay stable");
  assert.deepEqual(merge({baseIds:["a","b","c"],intendedIds:["d","e","f","g","h"],eligibleIds:["a","b","c","d","e","f","g","h"],maxWidth:7}),["a","b","d","e","f","g","h"],"8-vs-7 pressure keeps every carried intent and the highest-ranked two optional initial candidates");
  assert.deepEqual(merge({baseIds:["a","b","c"],intendedIds:["c","g","h","i","j"],eligibleIds:["a","b","c","g","h","i","j"],maxWidth:7}),["a","b","c","g","h","i","j"],"an intended overlap consumes no extra slot and must keep its original initial rank");
  assert.deepEqual(merge({baseIds:["a","b","c"],intendedIds:["d","e","f","g","h","i"],eligibleIds:["a","b","c","d","e","f","g","h","i"],maxWidth:7}),["a","d","e","f","g","h","i"],"six disjoint carried intents leave exactly one optional current-initial slot");
  assert.deepEqual(merge({baseIds:["a","b","c"],intendedIds:["d","e","f","g","h"],eligibleIds:["a","b","c","d","e","f","g","h"],maxWidth:6}),["a","d","e","f","g","h"],"ordinary six-wide cap is unchanged and keeps only one optional current-initial candidate");
  assert.throws(()=>merge({baseIds:["a"],intendedIds:["b","c","d","e","f","g","h"],eligibleIds:["a","b","c","d","e","f","g","h"],maxWidth:7}),/adaptive review ceiling/,"seven carried intents still fail the unchanged six-candidate adaptive review ceiling");
  assert.throws(()=>merge({baseIds:["a"],intendedIds:["b","c","d","e","f","g"],eligibleIds:["a","b","c","d","e","f","g"],maxWidth:5}),/mandatory.*shortlist cap|exceeding the existing shortlist cap/,"six carried intents cannot force a five-wide shortlist to widen");
  assert.deepEqual(merge({baseIds:["a","b","c","d"],intendedIds:["stale"],eligibleIds:["a","b","c","d"],maxWidth:4}),["a","b","c","d"],"stale or ineligible carry is inert and cannot displace current evidence");
  assert.deepEqual(merge({baseIds:["a","b","b","c"],intendedIds:["b","d","d"],eligibleIds:["a","b","c","d"],maxWidth:4}),["a","b","c","d"],"base/carry duplicates consume one slot without reordering the ranked initial frontier");
  assert.deepEqual(merge({baseIds:["a","b","c","d","e"],intendedIds:["x","y","z","u","v"],eligibleIds:["a","b","c","d","e","x","y","z","u","v"],maxWidth:7}),["a","b","x","y","z","u","v"],"cap pressure must never keep a lower-ranked optional initial candidate while dropping a higher-ranked one");
  assert.deepEqual(merge({baseIds:["a","b","backbone"],intendedIds:["d","e","f","g","h"],hardRequiredIds:["backbone"],eligibleIds:["a","b","backbone","d","e","f","g","h"],maxWidth:7}),["a","backbone","d","e","f","g","h"],"five carried intents plus distinct feasible-backbone keep the backbone and only the highest-ranked optional initial candidate");
  assert.deepEqual(merge({baseIds:["backbone","a"],intendedIds:["b","c","d","e","f","g"],hardRequiredIds:["backbone"],eligibleIds:["backbone","a","b","c","d","e","f","g"],maxWidth:7}),["backbone","b","c","d","e","f","g"],"six carried intents plus feasible-backbone consume the seven-wide cap with zero optional initial candidates");
  assert.throws(()=>merge({baseIds:["backbone"],intendedIds:["b","c","d","e","f","g"],hardRequiredIds:["backbone"],eligibleIds:["backbone","b","c","d","e","f","g"],maxWidth:6}),/mandatory.*shortlist cap|exceeding the existing shortlist cap/,"six carried intents plus feasible-backbone fail closed under a six-wide cap");
  assert.deepEqual(merge({baseIds:["a","b","c"],intendedIds:["b","d"],hardRequiredIds:["b"],eligibleIds:["a","b","c","d"],maxWidth:4}),["a","b","c","d"],"mandatory overlap with the ranked initial frontier must remain in its original rank, never be demoted by dedup");
  assert.deepEqual(merge({baseIds:["a","b","c","d"],intendedIds:[],hardRequiredIds:["stale-backbone"],eligibleIds:["a","b","c","d"],maxWidth:4}),["a","b","c","d"],"stale or ineligible hard-required evidence is inert rather than fabricated");
  const mediaProducer=fs.readFileSync(new URL("./author_media_shortlist.mjs",import.meta.url),"utf8");
  assert.match(mediaProducer,/hardRequiredIds:backboneCandidate\?\.id\?\[backboneCandidate\.id\]:\[\]/,"author_media_shortlist must declare its feasible-backbone as hard-required current evidence before carry pressure trims optional base entries");
});

// A miniature episode. Each beat carries its full candidate pool and whichever verdicts already
// exist; `oracle` decides what a newly reviewed candidate scores, so a test can make expansion
// succeed or fail on purpose without a model.
const world = (beats, oracle = () => true) => {
  const verdicts = {};
  const pools = new Map();
  const calls = [];
  for (const beat of beats) {
    pools.set(beat.name, beat.pool);
    verdicts[beat.name] = beat.pool
      .filter((c) => c.verdict)
      .map((c) => ({ id: c.id, contentHash: c.hash, weighted: c.verdict === "pass" ? 90 : 20, passesFloor: c.verdict === "pass", passesTolerance: c.verdict === "pass", scorecard: { semantic: c.verdict === "pass" ? 9 : 2 } }));
  }
  const names = beats.map((b) => b.name);
  return {
    calls,
    verdicts,
    solve: () => {
      const graph = semanticPassGraph(verdicts, names);
      const schedulable = graph.filter((b) => b.eligible.length);
      return { graph, schedulable, assignment: assignGlobally(schedulable) };
    },
    poolOf: (name) => classifyCandidates({
      pool: (pools.get(name) || []).map((c) => ({ id: c.id, relevanceScore: c.relevance })),
      verdicts: verdicts[name] || [],
      ineligible: new Map((pools.get(name) || []).filter((c) => c.ineligible).map((c) => [c.id, c.ineligible])),
      isMaterialized: (c) => !(pools.get(name) || []).find((x) => x.id === c.id)?.unmaterialized,
    }),
    reviewedCountOf: (name) => (verdicts[name] || []).length,
    reviewPair: (exposure) => {
      const c = (pools.get(exposure.beat) || []).find((x) => x.id === exposure.candidateId);
      // Mirrors the driver: a pair with no review material is REQUESTED, not judged. No verdict is
      // produced and no remote call is made.
      if (exposure.materializationRequired) { calls.push(`materialize:${exposure.beat}<-${exposure.candidateId}`); return; }
      calls.push(`${exposure.beat}<-${exposure.candidateId}`);
      const passed = oracle(exposure);
      verdicts[exposure.beat] = [...(verdicts[exposure.beat] || []), {
        id: c.id, contentHash: c.hash, weighted: passed ? 88 : 15,
        passesFloor: passed, passesTolerance: passed, scorecard: { semantic: passed ? 9 : 2 },
      }];
    },
  };
};

await checkAsync("review-pair undefined receiver is surfaced as a typed exposure failure instead of an unclassified S15 crash", async () => {
  const w=world([
    {name:"b0",pool:[{id:"shared",hash:"sha256:A",relevance:100,verdict:"pass"}]},
    {name:"b1",pool:[
      {id:"shared",hash:"sha256:A",relevance:100,verdict:"pass"},
      {id:"fresh",hash:"sha256:B",relevance:90},
    ]},
  ]);
  await assert.rejects(
    resolveByExpansion({
      solve:w.solve,poolOf:w.poolOf,reviewedCountOf:w.reviewedCountOf,
      reviewPair:async()=>{throw new TypeError("Cannot read properties of undefined (reading 'candidates')");},
      onRound:()=>{},
    }),
    /adaptive review pair b1\/fresh failed: Cannot read properties of undefined \(reading 'candidates'\)/,
  );
});

await checkAsync("a paid no-verdict adaptive attempt becomes run-local non-buyable and is not purchased again", async () => {
  const attemptedNoVerdict=new Set();
  let calls=0;
  const solve=()=>({
    graph:[],schedulable:[],
    assignment:{status:"SEMANTIC_PASS_GRAPH_INFEASIBLE",bindingBeats:[{beat:"b1",deadEndCount:1,contestedHashes:[]}]},
  });
  const poolOf=()=>classifyCandidates({
    pool:[{id:"fresh",relevanceScore:90}],verdicts:[],attemptedNoVerdict,isMaterialized:()=>true,
  });
  const result=await resolveByExpansion({
    solve,poolOf,reviewedCountOf:()=>attemptedNoVerdict.size,
    reviewPair:async(exposure)=>{calls+=1;attemptedNoVerdict.add(exposure.candidateId);},
    onRound:()=>{},
  });
  assert.equal(calls,1,"the same paid candidate/beat pair must not be re-bought in a later round");
  assert.equal(result.judgments,1);
  assert.equal(result.rounds,1);
  assert.equal(result.frontier.status,FRONTIER_STATUS.EXHAUSTED);
  const [state]=poolOf();
  assert.equal(state.state,CANDIDATE_STATE.REVIEW_ATTEMPTED_NO_VERDICT);
  assert.equal(BUYABLE_STATES.has(state.state),false,"no-verdict attempt is not a semantic pass and is not buyable again this run");
});

// ---------------------------------------------------------------- candidate states

check("a candidate nobody judged is UNREVIEWED_ELIGIBLE, never a pass", () => {
  const states = classifyCandidates({
    pool: [{ id: "passed", relevanceScore: 40 }, { id: "failed", relevanceScore: 40 }, { id: "fresh", relevanceScore: 40 }, { id: "unusable", relevanceScore: 40 }],
    verdicts: [
      { id: "passed", contentHash: "sha256:a", weighted: 90, passesFloor: true, passesTolerance: true },
      { id: "failed", contentHash: "sha256:b", weighted: 20, passesFloor: false, passesTolerance: false },
    ],
    ineligible: new Map([["unusable", "rights not usable: none recorded"]]),
  });
  const by = Object.fromEntries(states.map((s) => [s.id, s.state]));
  assert.equal(by.passed, CANDIDATE_STATE.REVIEWED_PASS);
  assert.equal(by.failed, CANDIDATE_STATE.REVIEWED_FAIL);
  assert.equal(by.fresh, CANDIDATE_STATE.UNREVIEWED_ELIGIBLE);
  assert.equal(by.unusable, CANDIDATE_STATE.DETERMINISTICALLY_INELIGIBLE);
});

check("a candidate with no review artifact is unmaterialized, NOT deterministically ineligible", () => {
  // The circularity this pins: strips are only made for shortlisted candidates, so treating a
  // missing strip as ineligibility made everything outside the initial K permanently unreachable
  // by the very frontier that exists to look past the initial K.
  const states = classifyCandidates({
    pool: [{ id: "nostrip", relevanceScore: 50 }, { id: "hasstrip", relevanceScore: 50 }],
    verdicts: [],
    isMaterialized: (c) => c.id === "hasstrip",
  });
  const by = Object.fromEntries(states.map((s) => [s.id, s]));
  assert.equal(by.nostrip.state, CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE);
  assert.equal(by.nostrip.materializationRequired, true);
  assert.equal(by.hasstrip.state, CANDIDATE_STATE.UNREVIEWED_ELIGIBLE);
  assert.equal(by.hasstrip.materializationRequired, false);
});

check("a candidate strips genuinely REFUSED stays deterministically ineligible", () => {
  // The other half: "never offered a strip" and "we tried and the media is unusable" are different
  // facts, and only the first is a state the frontier may resolve by spending.
  const [state] = classifyCandidates({
    pool: [{ id: "dead", relevanceScore: 90 }],
    ineligible: new Map([["dead", "download failed: 404"]]),
    isMaterialized: () => false,
  });
  assert.equal(state.state, CANDIDATE_STATE.DETERMINISTICALLY_INELIGIBLE);
});

check("an unmaterialized candidate is selectable by the frontier and flagged for materialization", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [
      { id: "fresh", state: CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE, relevance: 50, materializationRequired: true },
    ]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXPANDABLE);
  assert.equal(plan.exposures[0].candidateId, "fresh");
  assert.equal(plan.exposures[0].materializationRequired, true);
});

check("a tolerant-tier verdict counts as reviewed and passing", () => {
  const [state] = classifyCandidates({
    pool: [{ id: "ok", relevanceScore: 10 }],
    verdicts: [{ id: "ok", contentHash: "sha256:t", weighted: 60, passesFloor: false, passesTolerance: true }],
  });
  assert.equal(state.state, CANDIDATE_STATE.REVIEWED_PASS);
});

check("known content identity is carried into the frontier state", () => {
  const [state] = classifyCandidates({
    pool: [{ id: "fresh", relevanceScore: 10, contentIdentity: "sha256:known" }],
    isMaterialized: () => true,
  });
  assert.equal(state.contentIdentity, "sha256:known");
});

check("library hash-prefix identity matches a blocked full artifact hash", () => {
  assert.equal(contentIdentityContested("library:abcdef0123456789", [{ contentHash: "abcdef0123456789".padEnd(64, "0") }]), true);
  assert.equal(contentIdentityContested("library:abcdef0123456789", [{ contentHash: "0123456789abcdef".repeat(4) }]), false);
});

check("frontier prefers a known-distinct candidate over a higher-ranked blocked alias", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [{ contentHash: "sha256:blocked" }] }],
    pools: new Map([["b1", [
      { id: "blocked", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 100, contentIdentity: "sha256:blocked" },
      { id: "distinct", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 40, contentIdentity: "sha256:distinct" },
    ]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.exposures[0].candidateId, "distinct");
});

check("frontier retains relevance order when every known option is contested", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [{ contentHash: "sha256:blocked" }] }],
    pools: new Map([["b1", [
      { id: "blocked", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 100, contentIdentity: "sha256:blocked" },
      { id: "unknown", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 40 },
    ]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.exposures[0].candidateId, "unknown");
});

check("one review round diversifies shared aliases across binding beats", () => {
  const plan = planExpansion({
    bindingBeats: [
      { beat: "b1", deadEndCount: 0, contestedHashes: [] },
      { beat: "b2", deadEndCount: 0, contestedHashes: [] },
    ],
    pools: new Map([
      ["b1", [
        { id: "shared", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 100, contentIdentity: "sha256:shared" },
        { id: "b1-alt", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 40, contentIdentity: "sha256:b1" },
      ]],
      ["b2", [
        { id: "shared", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 100, contentIdentity: "sha256:shared" },
        { id: "b2-alt", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 40, contentIdentity: "sha256:b2" },
      ]],
    ]),
    reviewedCounts: new Map([["b1", 0], ["b2", 0]]),
  });
  assert.deepEqual(plan.exposures.map((e) => e.candidateId), ["shared", "b2-alt"]);
});

// ---------------------------------------------------------------- solver conflict evidence

check("only the beat that could place nothing is named binding", () => {
  // Two beats, one content identity between them. At MIN_REUSE_GAP 4 they are 1 apart, so exactly
  // one of them can have it. The beat that DID place a candidate was failed by its neighbour, and
  // blaming it would send the frontier shopping on somebody else's behalf.
  const verdicts = {
    b0: [{ id: "a", contentHash: "sha256:A", weighted: 90, passesFloor: true, passesTolerance: true }],
    b1: [{ id: "a", contentHash: "sha256:A", weighted: 90, passesFloor: true, passesTolerance: true }],
  };
  const result = assignGlobally(semanticPassGraph(verdicts, ["b0", "b1"]));
  assert.equal(result.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
  assert.deepEqual(result.bindingBeats.map((b) => b.beat), ["b1"]);
  assert.equal(result.bindingBeats[0].contestedHashes[0].contentHash, "sha256:A");
});

// ---------------------------------------------------------------- expansion planning

check("a zero-relevance candidate is not promoted while in positive-relevance mode", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [{ contentHash: "sha256:A", refusals: 1 }] }],
    pools: new Map([["b1", [
      { id: "zero", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 0 },
      { id: "some", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 30 },
    ]]]),
    reviewedCounts: new Map([["b1", 1]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXPANDABLE);
  assert.deepEqual(plan.exposures.map((e) => e.candidateId), ["some"]);
});

check("only zero-relevance candidates left reports RELEVANCE_FILTER_BLOCKING_EXPANSION and spends nothing", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [{ id: "zero", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 0 }]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.RELEVANCE_BLOCKED);
  assert.equal(plan.exposures.length, 0);
  assert.equal(plan.suppressedByRelevance, 1);
});

check("nothing unreviewed left at all reports REVIEW_FRONTIER_EXHAUSTED, not a relevance block", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [{ id: "done", state: CANDIDATE_STATE.REVIEWED_FAIL, relevance: 90 }]]]),
    reviewedCounts: new Map([["b1", 3]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXHAUSTED);
  assert.equal(plan.exposures.length, 0);
});

check("a beat already at the per-beat review cap is not expanded further", () => {
  const plan = planExpansion({
    bindingBeats: [{ beat: "b1", deadEndCount: 1, contestedHashes: [] }],
    pools: new Map([["b1", [{ id: "fresh", state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 90 }]]]),
    reviewedCounts: new Map([["b1", MAX_REVIEWED_PER_BEAT]]),
  });
  assert.equal(plan.status, FRONTIER_STATUS.BOUNDS_EXHAUSTED);
  assert.match(plan.bound, /per beat/);
});

check("the per-run judgement budget caps how many pairs one round may expose", () => {
  const many = Array.from({ length: MAX_NEW_JUDGMENTS + 4 }, (_, i) => ({
    beat: `b${i}`, deadEndCount: 1, contestedHashes: [],
  }));
  const plan = planExpansion({
    bindingBeats: many,
    pools: new Map(many.map((b) => [b.beat, [{ id: `${b.beat}-fresh`, state: CANDIDATE_STATE.UNREVIEWED_ELIGIBLE, relevance: 50 }]])),
    reviewedCounts: new Map(many.map((b) => [b.beat, 3])),
    spent: MAX_NEW_JUDGMENTS - 2,
  });
  assert.equal(plan.status, FRONTIER_STATUS.EXPANDABLE);
  assert.equal(plan.exposures.length, 2);
});

// ---------------------------------------------------------------- the bounded loop

await checkAsync("a feasible initial frontier triggers zero expansion and zero spend", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }, { id: "spare", hash: "sha256:S", relevance: 80 }] },
    { name: "b1", pool: [{ id: "b", hash: "sha256:B", relevance: 90, verdict: "pass" }, { id: "spare", hash: "sha256:S", relevance: 80 }] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  assert.equal(out.rounds, 0);
  assert.equal(out.judgments, 0);
  assert.deepEqual(w.calls, []);
});

await checkAsync("an infeasible frontier expands only the implicated beat, leaving the rest at the initial budget", async () => {
  const w = world([
    // b0 placed its candidate and was failed by its neighbour; it must not be expanded.
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }, { id: "u1", hash: "sha256:U", relevance: 50 }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      // Highest relevance in the pool, and already judged and failed: it must never be bought again.
      { id: "f1", hash: "sha256:F", relevance: 100, verdict: "fail" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
      { id: "z1", hash: "sha256:Z", relevance: 0 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
  assert.deepEqual(w.calls, ["b1<-u1"], "exactly one new candidate/beat pair may be bought");
  assert.deepEqual([...out.beatsExpanded], ["b1"]);
  assert.equal(out.judgments, 1);
});

await checkAsync("expansion stops the instant the graph becomes feasible", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
      { id: "u2", hash: "sha256:V", relevance: 40 },
      { id: "u3", hash: "sha256:W", relevance: 30 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(out.rounds, 1, "u2 and u3 were still available and must not have been bought");
  assert.deepEqual(w.calls, ["b1<-u1"]);
});

await checkAsync("already-reviewed verdicts are reused across rounds, never re-bought", async () => {
  // Every newly reviewed candidate fails, so the loop keeps going until a bound stops it. The
  // candidates judged in earlier rounds must not reappear in a later one.
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
      { id: "u2", hash: "sha256:V", relevance: 40 },
      { id: "u3", hash: "sha256:W", relevance: 30 },
      { id: "u4", hash: "sha256:X", relevance: 20 },
      { id: "u5", hash: "sha256:Y", relevance: 10 },
    ] },
  ], () => false);
  const out = await resolveByExpansion(w);
  assert.equal(new Set(w.calls).size, w.calls.length, `a pair was bought twice: ${w.calls.join(", ")}`);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_INFEASIBLE");
});

await checkAsync("an unrelievable conflict exhausts its bounds and stops with an explicit blocked status", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      ...Array.from({ length: 8 }, (_, i) => ({ id: `u${i}`, hash: `sha256:U${i}`, relevance: 50 - i })),
    ] },
  ], () => false);
  const out = await resolveByExpansion(w);
  assert.equal(out.rounds, MAX_EXPANSION_ROUNDS);
  assert.equal(out.frontier.status, FRONTIER_STATUS.BOUNDS_EXHAUSTED);
  assert.ok(out.judgments <= MAX_NEW_JUDGMENTS, `spent ${out.judgments}, bound ${MAX_NEW_JUDGMENTS}`);
  assert.notEqual(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE", "a blocked frontier must never report a schedulable video");
});

await checkAsync("SUPERSEDED BY TIER 2: a zero-relevance-only conflict is now put to the reviewer, not abandoned", async () => {
  // This check previously asserted the opposite -- that the loop stopped at RELEVANCE_BLOCKED and
  // bought nothing "without a deliberate decision". That decision has now been taken, on evidence:
  // 8 of 24 selected picks in the accepted fixture assignment scored lexical relevance 0 and the
  // semantic reviewer graded them as high as 96.3, so refusing to even ASK about a zero-scored
  // candidate was withholding likely-good media from a beat the solver had already dead-ended on.
  // The ordering is unchanged (positive first); only the hard stop is gone.
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "z1", hash: "sha256:Z", relevance: 0 },
      { id: "z2", hash: "sha256:Y", relevance: 0 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.equal(w.calls.length, 1, `exactly one zero-scored candidate should be bought, got ${w.calls.join(", ")}`);
  assert.ok(w.calls[0].startsWith("b1<-z"), "and only on the binding beat");
  assert.equal(out.frontier.exposures[0].tier, 2);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});

await checkAsync("a materialization-only round hands back instead of spinning, and materializes only the selected pair", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "u1", hash: "sha256:U", relevance: 50, unmaterialized: true },
      { id: "u2", hash: "sha256:V", relevance: 40, unmaterialized: true },
      { id: "u3", hash: "sha256:W", relevance: 30, unmaterialized: true },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["materialize:b1<-u1"], "only the conflict-selected pair may be materialized");
  assert.equal(out.rounds, 0, "preparing bytes is not a completed semantic-review round");
  assert.equal(out.judgments, 0, "materialization-only exposure consumes no semantic-judgment budget");
});

await checkAsync("a mixed frontier hands off every selected unmaterialized pair before planning another generation", async () => {
  let reviewedNow = false;
  const calls = [];
  const bindingBeats = [
    {beat:"b1",deadEndCount:1,contestedHashes:[]},
    {beat:"b2",deadEndCount:1,contestedHashes:[]},
  ];
  const solve = () => ({graph:[],schedulable:[],assignment:{status:"SEMANTIC_PASS_GRAPH_INFEASIBLE",bindingBeats}});
  const poolOf = (name) => name === "b1"
    ? [{id:"review-now",state:reviewedNow?CANDIDATE_STATE.REVIEWED_FAIL:CANDIDATE_STATE.UNREVIEWED_ELIGIBLE,relevance:80,contentIdentity:"sha256:B"}]
    : [{id:"materialize-first",state:CANDIDATE_STATE.UNMATERIALIZED_ELIGIBLE,relevance:70,materializationRequired:true,contentIdentity:"sha256:C"}];
  let planned = 0;
  const out = await resolveByExpansion({
    solve, poolOf, reviewedCountOf:(name)=>name==="b1"?(reviewedNow?4:3):3,
    reviewPair:async(exposure)=>{
      calls.push(`${exposure.materializationRequired?"materialize:":""}${exposure.beat}<-${exposure.candidateId}`);
      if(!exposure.materializationRequired)reviewedNow=true;
    },
    onRound:()=>{planned+=1;},
  });
  assert.equal(planned,1,"a selected materialization request is a generation barrier");
  assert.deepEqual(calls,["b1<-review-now","materialize:b2<-materialize-first"],"the materialized judgment may finish, but the pending pair is handed to S14 exactly once");
  assert.equal(out.rounds,1,"the completed semantic judgment still counts against the existing bound");
  assert.equal(out.judgments,1,"materialization itself still consumes no semantic budget");
});

await checkAsync("a deterministically ineligible candidate is never offered, however relevant it looks", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "norights", hash: "sha256:N", relevance: 100, ineligible: "rights not usable: none recorded" },
      { id: "u1", hash: "sha256:U", relevance: 50 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["b1<-u1"]);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});


// ------------------------------------------- tier 2: zero lexical relevance is not an eligibility gate
//
// Tier 2 changes what may be ASKED, never what may be CONCLUDED. It fires only when the
// positive-relevance frontier is exhausted on a beat the solver itself named as binding.

await checkAsync("tier 1 first: a positive-relevance candidate is bought before any zero-scored one", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "zero", hash: "sha256:Z", relevance: 0 },
      { id: "positive", hash: "sha256:P", relevance: 40 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["b1<-positive"], "the ranked signal still orders spend; zero is last, not first");
  assert.equal(out.frontier.exposures[0].tier, 1);
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});

await checkAsync("THE ADVERSARIAL CASE: a zero-scored candidate the reviewer likes is no longer withheld", async () => {
  // The live shape. The only unreviewed candidate left on the binding beat scores zero and turns out
  // to be perfectly good -- which is the semantic reviewer's call, not the lexical scorer's.
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "zero", hash: "sha256:Z", relevance: 0 },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["b1<-zero"]);
  assert.equal(out.frontier.exposures[0].tier, 2, "the exposure must record that it was bought at tier 2");
  assert.equal(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE");
});

await checkAsync("a zero-scored candidate is only REVIEWABLE -- a FAIL never becomes an edge", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "zero", hash: "sha256:Z", relevance: 0 },
    ] },
  ], () => false);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, ["b1<-zero"], "it was asked");
  assert.notEqual(out.assignment.status, "SEMANTIC_PASS_GRAPH_FEASIBLE",
    "and it was refused -- scheduling pressure does not manufacture a semantic pass");
  assert.equal(w.calls.filter((c) => c === "b1<-zero").length, 1, "a REVIEWED_FAIL is never re-bought");
});

await checkAsync("tier 2 never widens a beat the solver did not name as binding", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "zero", hash: "sha256:Z", relevance: 0 },
    ] },
    // A comfortable beat with its own unreviewed zero-scored candidate. Not in conflict, so it must
    // not be touched however much budget remains.
    { name: "calm", pool: [
      { id: "own", hash: "sha256:O", relevance: 70, verdict: "pass" },
      { id: "spare", hash: "sha256:S", relevance: 0 },
    ] },
  ]);
  await resolveByExpansion(w);
  assert.ok(!w.calls.some((c) => c.startsWith("calm<-")), `an unrelated beat was widened: ${w.calls.join(", ")}`);
});

await checkAsync("tier 2 relaxes the ranking signal, never a real eligibility gate", async () => {
  const w = world([
    { name: "b0", pool: [{ id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" }] },
    { name: "b1", pool: [
      { id: "a", hash: "sha256:A", relevance: 90, verdict: "pass" },
      { id: "undersized", hash: "sha256:U", relevance: 0, ineligible: "width 867px is below the 1200px minimum for this beat" },
    ] },
  ]);
  const out = await resolveByExpansion(w);
  assert.deepEqual(w.calls, [], "a deterministically ineligible candidate is never bought at any tier");
  assert.equal(out.frontier.status, FRONTIER_STATUS.EXHAUSTED,
    "with nothing buyable left this is exhaustion, not relevance-blocking");
});


console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
