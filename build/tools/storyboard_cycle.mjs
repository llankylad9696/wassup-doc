#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>{const i=args.indexOf(flag);return i>=0?args[i+1]:"";};verifyGateIntegrity("storyboard_cycle.mjs");
const SB=path.join(ROOT,"build","storyboard"),REV=path.join(SB,"revisions"),REVIEWS=path.join(SB,"reviews"),CENSUS=path.join(SB,"media_census.json"),FINAL=path.join(SB,"final.json"),LOCK=path.join(ROOT,"build","storyboard_cycle_lock.json"),POLICY=path.join(ROOT,"build","config","storyboard_intelligence.json");
const read=file=>JSON.parse(fs.readFileSync(file,"utf8")),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),hash=value=>crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"),sub=(v,n=24)=>typeof v==="string"&&v.trim().length>=n;
const numbered=dir=>fs.existsSync(dir)?fs.readdirSync(dir).filter(name=>/^\d{3}\.json$/.test(name)).sort().map(name=>path.join(dir,name)):[];
const assertCensus=()=>{if(!fs.existsSync(CENSUS))throw new Error("media census missing; storyboard drafting is blocked");const c=read(CENSUS),payload={...c};delete payload.generatedAt;delete payload.censusHash;if(c.censusHash!==hash(payload))throw new Error("media census content hash is invalid");if(c.schemaVersion!==3||c.status!=="ready"||!Number.isFinite(c.durationSec))throw new Error("media census is not a ready schema-v3 exact-timeline census");for(const key of ["plan","providerPreflight","registry","contracts"])if(!fs.existsSync(path.resolve(ROOT,c[key]))||sha(path.resolve(ROOT,c[key]))!==c[`${key}Sha256`])throw new Error(`media census stale: ${key} changed`);for(const m of c.manifestBindings||[])if(!fs.existsSync(path.resolve(ROOT,m.file))||sha(path.resolve(ROOT,m.file))!==m.sha256)throw new Error(`media census stale: ${m.file} changed`);return c;};
const revisionPayload=d=>({schemaVersion:d.schemaVersion,episode:d.episode,censusHash:d.censusHash,parentRevisionHash:d.parentRevisionHash,sceneGraphHash:d.sceneGraphHash,authorAgent:d.authorAgent,authorRunId:d.authorRunId,revisionSummary:d.revisionSummary,resolvesFindingIds:d.resolvesFindingIds,skillsInvoked:d.skillsInvoked,storyboard:d.storyboard});
const reviewPayload=d=>({schemaVersion:d.schemaVersion,episode:d.episode,censusHash:d.censusHash,revisionHash:d.revisionHash,reviewerAgent:d.reviewerAgent,reviewerRunId:d.reviewerRunId,reviewerRole:d.reviewerRole,skillsInvoked:d.skillsInvoked,verdict:d.verdict,beatVerdicts:d.beatVerdicts,sequenceVerdict:d.sequenceVerdict,coverageVerdict:d.coverageVerdict,pacingVerdict:d.pacingVerdict,findings:d.findings});
const activeAgent=()=>String(process.env.PRODUCTION_AGENT||(process.env.CODEX_THREAD_ID||process.env.CODEX_SHELL?"codex":process.env.CLAUDE_CODE||process.env.CLAUDECODE||process.env.ANTHROPIC_API_KEY?"claude":"user-shell")).toLowerCase(),activeRun=()=>String(process.env.STAGE_RUN_ID||"");
const revisions=()=>numbered(REV).map(file=>{const d=read(file);if(d.revisionHash!==hash(revisionPayload(d)))throw new Error(`${file} revision hash invalid`);return {...d,_file:file};});
const reviews=()=>numbered(REVIEWS).map(file=>{const d=read(file);if(d.reviewHash!==hash(reviewPayload(d)))throw new Error(`${file} review hash invalid`);return {...d,_file:file};});
const collectRefs=storyboard=>[...(storyboard.beats||[]).flatMap(beat=>[beat.media,...(beat.segments||[]).map(segment=>segment.media)].filter(Boolean).map(media=>({beatId:beat.id,...media}))),...(storyboard.audioAllocations||[]).map(media=>({beatId:media.beatId,...media}))];
function censusErrors(storyboard,census){const errors=[];if(storyboard.durationSec!==census.durationSec)errors.push(`storyboard durationSec must equal census ${census.durationSec}`);const refs=collectRefs(storyboard);for(const allocation of census.allocations||[]){const matches=refs.filter(ref=>ref.allocationId===allocation.allocationId);if(matches.length!==1){errors.push(`allocation ${allocation.allocationId} must appear exactly once in storyboard media/audio references`);continue;}const ref=matches[0];if(ref.beatId!==allocation.beatId||String(ref.file||"").replaceAll("\\","/")!==String(allocation.selectedFile||"").replaceAll("\\","/")||ref.mediaType!==allocation.selectedMediaType||!Number.isFinite(Number(ref.timelineStartSec))||!Number.isFinite(Number(ref.timelineEndSec))||Math.abs(Number(ref.timelineStartSec)-allocation.timelineStartSec)>.05||Math.abs(Number(ref.timelineEndSec)-allocation.timelineEndSec)>.05)errors.push(`allocation ${allocation.allocationId} storyboard binding differs from census beat/file/type/timing`);}for(const ref of refs)if(!census.allocations.some(allocation=>allocation.allocationId===ref.allocationId))errors.push(`storyboard reference has no census allocation: ${ref.beatId||"audio"} ${ref.file||"missing file"}`);return errors;}

function submitRevision(source){
  if(fs.existsSync(LOCK))throw new Error("storyboard cycle already locked");const census=assertCensus(),input=read(path.resolve(ROOT,source)),prior=revisions().at(-1)||null,priorReview=prior&&reviews().find(r=>r.revisionHash===prior.revisionHash),storyboard=input.storyboard,authorAgent=activeAgent(),authorRunId=activeRun();
  const errors=[],policy=read(POLICY),requiredSkills=policy.workflow.requiredRevisionSkills||[];if(!authorRunId)errors.push("revision must run inside stage_runner so STAGE_RUN_ID is machine-issued");if(input.authorAgent&&String(input.authorAgent).toLowerCase()!==authorAgent)errors.push(`input authorAgent claims ${input.authorAgent}, but active agent is ${authorAgent}`);if(input.authorRunId&&input.authorRunId!==authorRunId)errors.push("input authorRunId conflicts with the machine-issued active stage run");if(!storyboard||storyboard.episode!==census.episode||!Array.isArray(storyboard.beats)||!storyboard.beats.length)errors.push("storyboard must contain current episode and beats[]");else errors.push(...censusErrors(storyboard,census));if(!sub(input.revisionSummary,30)||!Array.isArray(input.skillsInvoked)||requiredSkills.some(skill=>!input.skillsInvoked.includes(skill)))errors.push(`revisionSummary must be substantive and skillsInvoked must include ${requiredSkills.join(", ")}`);
  if(prior){if(!priorReview)errors.push("previous revision lacks independent review");const required=(priorReview?.findings||[]).map(f=>f.id),resolved=new Set(input.resolvesFindingIds||[]);for(const id of required)if(!resolved.has(id))errors.push(`prior finding not resolved: ${id}`);if(authorRunId===prior.authorRunId)errors.push("new revision requires a new machine-issued stage run");}
  if(errors.length)throw new Error(`REVISION REFUSED:\n- ${errors.join("\n- ")}`);const graph=hash({durationSec:storyboard.durationSec,beats:storyboard.beats.map(b=>({id:b.id,type:b.type,timelineStartSec:b.timelineStartSec,timelineEndSec:b.timelineEndSec,heroMoment:b.heroMoment,media:b.media,segments:b.segments,treatment:b.treatment,transition:b.transition})),audioAllocations:storyboard.audioAllocations,pacingPlan:storyboard.pacingPlan});
  if(prior?.sceneGraphHash===graph)throw new Error("scene graph unchanged; metadata-only revision refused");const doc={schemaVersion:1,episode:census.episode,censusHash:census.censusHash,parentRevisionHash:prior?.revisionHash||null,sceneGraphHash:graph,authorAgent,authorRunId,revisionSummary:input.revisionSummary,resolvesFindingIds:input.resolvesFindingIds||[],skillsInvoked:input.skillsInvoked,storyboard,submittedAt:new Date().toISOString()};doc.revisionHash=hash(revisionPayload(doc));fs.mkdirSync(REV,{recursive:true});const target=path.join(REV,`${String(revisions().length+1).padStart(3,"0")}.json`);fs.writeFileSync(target,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});console.log(`STORYBOARD REVISION RECORDED ${doc.revisionHash} -> ${path.relative(ROOT,target)}`);
}

function submitReview(source){
  if(fs.existsSync(LOCK))throw new Error("storyboard cycle already locked");const census=assertCensus(),rev=revisions().at(-1);if(!rev)throw new Error("no revision to review");if(reviews().some(r=>r.revisionHash===rev.revisionHash))throw new Error("current revision already reviewed");const input=read(path.resolve(ROOT,source)),errors=[],reviewerAgent=activeAgent(),reviewerRunId=activeRun();
  const requiredSkills=read(POLICY).workflow.requiredReviewSkills||[];if(!reviewerRunId)errors.push("review must run inside stage_runner so STAGE_RUN_ID is machine-issued");if(input.reviewerAgent&&String(input.reviewerAgent).toLowerCase()!==reviewerAgent)errors.push(`input reviewerAgent claims ${input.reviewerAgent}, but active agent is ${reviewerAgent}`);if(input.reviewerRunId&&input.reviewerRunId!==reviewerRunId)errors.push("input reviewerRunId conflicts with the machine-issued active stage run");if(input.revisionHash!==rev.revisionHash||input.reviewerRole!=="independent-storyboard-critic"||reviewerRunId===rev.authorRunId||!Array.isArray(input.skillsInvoked)||requiredSkills.some(skill=>!input.skillsInvoked.includes(skill)))errors.push(`review must bind the current revision, run independently, and invoke ${requiredSkills.join(", ")}`);if(!["pass","fail"].includes(input.verdict)||!sub(input.sequenceVerdict,30)||!sub(input.coverageVerdict,30)||!sub(input.pacingVerdict,30))errors.push("verdict plus substantive sequence, coverage, and pacing verdicts required");
  const ids=new Set(rev.storyboard.beats.map(b=>b.id)),beatVerdicts=input.beatVerdicts||[];if(beatVerdicts.length!==ids.size||new Set(beatVerdicts.map(v=>v.beatId)).size!==ids.size||beatVerdicts.some(v=>!ids.has(v.beatId)||!["pass","fail"].includes(v.status)||!sub(v.notes,20)))errors.push("beatVerdicts must cover each current beat exactly once with substantive notes");const findings=input.findings||[];if(input.verdict==="fail"&&!findings.length)errors.push("failed review needs findings");if(input.verdict==="pass"&&(findings.length||beatVerdicts.some(v=>v.status!=="pass")))errors.push("passing review must be clean");const findingIds=new Set();for(const f of findings){if(!f.id||findingIds.has(f.id)||!ids.has(f.beatId)||!sub(f.problem)||!sub(f.requiredChange))errors.push("findings need unique id, current beat, problem, and required change");findingIds.add(f.id);}if(errors.length)throw new Error(`REVIEW REFUSED:\n- ${errors.join("\n- ")}`);
  const doc={schemaVersion:1,episode:census.episode,censusHash:census.censusHash,revisionHash:rev.revisionHash,reviewerAgent,reviewerRunId,reviewerRole:input.reviewerRole,skillsInvoked:input.skillsInvoked,verdict:input.verdict,beatVerdicts,sequenceVerdict:input.sequenceVerdict,coverageVerdict:input.coverageVerdict,pacingVerdict:input.pacingVerdict,findings,submittedAt:new Date().toISOString()};doc.reviewHash=hash(reviewPayload(doc));fs.mkdirSync(REVIEWS,{recursive:true});const target=path.join(REVIEWS,`${String(revisions().length).padStart(3,"0")}.json`);fs.writeFileSync(target,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});console.log(`INDEPENDENT REVIEW ${doc.verdict.toUpperCase()} ${doc.reviewHash} -> ${path.relative(ROOT,target)}`);
}

function lock(){
  // 2026-07-18: a lock file whose censusHash no longer matches the CURRENT census is stale by
  // definition -- the underlying content has moved on since it was written (a new revision was
  // submitted, sourcing changed, etc). Previously this hard-refused unconditionally and required
  // the user to manually `rm` the file every time, exactly the kind of leftover-stale-state
  // cleanup this project wants automatic. Only a lock that STILL matches current content (i.e.
  // genuinely, currently locked) is left in place and refused; anything else is recognized as
  // stale and removed automatically before proceeding.
  if(fs.existsSync(LOCK)){
    // "Cannot read it" is NOT "it is stale" (2026-08-06). The catch used to set stale=true for any
    // failure, so a transient I/O error while reading the lock (or the census) deleted a lock that
    // was in force, letting a second process proceed concurrently. Only a lock that is provably
    // stale -- readable, with a censusHash that no longer matches -- is removed; an unreadable lock
    // is a refusal the operator must look at.
    let stale=false;
    try{
      const existing=read(LOCK),currentCensusHash=fs.existsSync(CENSUS)?read(CENSUS).censusHash:null;
      stale=existing.censusHash!==currentCensusHash;
    }catch(error){
      throw new Error(`storyboard cycle lock exists but could not be read to decide whether it is stale (${error.message}); inspect build/storyboard_cycle_lock.json rather than proceeding -- refusing to delete a lock that may still be in force`);
    }
    if(!stale)throw new Error("storyboard cycle lock already exists and matches current content");
    fs.rmSync(LOCK,{force:true});
  }
  const census=assertCensus(),policy=read(POLICY),rs=revisions(),vs=reviews(),errors=[];const min=policy.workflow.minimumDistinctRevisions;if(rs.length<min||vs.length<min)errors.push(`requires at least ${min} distinct revisions and reviews`);if(new Set(rs.map(r=>r.sceneGraphHash)).size!==rs.length)errors.push("scene graphs are not distinct");for(let i=0;i<rs.length;i++){const review=vs.find(v=>v.revisionHash===rs[i].revisionHash);if(!review)errors.push(`revision ${i+1} missing review`);if(i&&rs[i].parentRevisionHash!==rs[i-1].revisionHash)errors.push(`revision ${i+1} breaks parent chain`);
    if(i<rs.length-1&&review?.verdict!=="fail"){
      // 2026-07-17/18 user-approved fix (widened); 2026-07-19 widened again (EP001
      // video-duration-overflow incident): a revision following an already-CLEAN review is only
      // legitimate if the NEXT revision provably changes real media bindings this revision didn't
      // have -- a new census allocationId (new sourced/generated content), a changed
      // file/mediaType/motionTreatment on an EXISTING allocation, OR a changed timelineStartSec/
      // EndSec on an existing allocation (e.g. fixing a beat whose duration exceeded its real
      // source-clip length -- a genuine, gen.mjs-render-blocking defect, not cosmetic). Any of
      // these is a genuine, machine-checkable change to what gets rendered -- not an agent padding
      // the cycle with a cosmetic no-op (identical scene graphs are separately hard-blocked below
      // by the scene-graph-uniqueness check, so this exception can never accept a true no-op). A
      // change to prose fields alone (rationale text, cue wording) does NOT qualify -- only
      // allocationId/file/mediaType/motionTreatment/timelineStartSec/timelineEndSec differences
      // count.
      const next=rs[i+1];
      const refKey=r=>`${r.allocationId}|${r.file}|${r.mediaType}|${r.motionTreatment||""}|${r.timelineStartSec}|${r.timelineEndSec}`;
      const curRefs=next?new Set(collectRefs(rs[i].storyboard).map(refKey)):null,nextRefs=next?new Set(collectRefs(next.storyboard).map(refKey)):null;
      const changesRealMediaBinding=next&&([...nextRefs].some(k=>!curRefs.has(k))||[...curRefs].some(k=>!nextRefs.has(k)));
      if(!changesRealMediaBinding)errors.push(`revision ${i+1} must expose findings that drive the next revision, or the next revision must provably change a real media binding (allocationId/file/mediaType/motionTreatment/timelineStartSec/timelineEndSec)`);
    }
  }const last=rs.at(-1),lastReview=last&&vs.find(v=>v.revisionHash===last.revisionHash);if(!lastReview||lastReview.verdict!=="pass"||lastReview.findings.length)errors.push("final review must be clean PASS");if(!last||!fs.existsSync(FINAL)||hash(read(FINAL).beats)!==hash(last.storyboard?.beats))errors.push("final revision scene graph does not exactly match build/storyboard/final.json");if(errors.length)throw new Error(`CYCLE LOCK REFUSED:\n- ${errors.join("\n- ")}`);
  // editorialScenes joined this equality check on 2026-08-09 (Phase 3.0 slice B). The revision
  // payload already carries the whole storyboard object, so the editorial layer was hash-bound into
  // each revision -- but this final-vs-last-revision comparison named four fields explicitly and
  // editorialScenes was not among them. That left the episode's entire authored card copy swappable
  // AFTER the independent review that approved it, with the cycle still locking clean: exactly the
  // mutate-and-relock class this check exists to prevent, applied to the one layer no downstream
  // stage is allowed to re-derive.
  const finalStoryboard=read(FINAL);if(hash({durationSec:finalStoryboard.durationSec,beats:finalStoryboard.beats,audioAllocations:finalStoryboard.audioAllocations,pacingPlan:finalStoryboard.pacingPlan,editorialScenes:finalStoryboard.editorialScenes})!==hash({durationSec:last.storyboard.durationSec,beats:last.storyboard.beats,audioAllocations:last.storyboard.audioAllocations,pacingPlan:last.storyboard.pacingPlan,editorialScenes:last.storyboard.editorialScenes}))errors.push("final revision does not exactly match build/storyboard/final.json including duration, audio, pacing plan, and the authored editorial layer");errors.push(...censusErrors(finalStoryboard,census));
  if(errors.length)throw new Error(`CYCLE LOCK REFUSED:\n- ${errors.join("\n- ")}`);
  const doc={schemaVersion:1,episode:census.episode,censusHash:census.censusHash,censusFile:path.relative(ROOT,CENSUS),censusFileSha256:sha(CENSUS),policyFile:path.relative(ROOT,POLICY),policyFileSha256:sha(POLICY),revisions:rs.map(r=>({file:path.relative(ROOT,r._file),fileSha256:sha(r._file),revisionHash:r.revisionHash,sceneGraphHash:r.sceneGraphHash})),reviews:vs.map(v=>({file:path.relative(ROOT,v._file),fileSha256:sha(v._file),reviewHash:v.reviewHash,revisionHash:v.revisionHash})),finalFile:path.relative(ROOT,FINAL),finalFileSha256:sha(FINAL),lockedAt:new Date().toISOString()};fs.writeFileSync(LOCK,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});console.log(`STORYBOARD CYCLE LOCKED -> ${path.relative(ROOT,LOCK)}`);
}

if(args.includes("--submit-revision"))submitRevision(value("--submit-revision"));else if(args.includes("--submit-review"))submitReview(value("--submit-review"));else if(args.includes("--lock"))lock();else throw new Error("usage: storyboard_cycle.mjs --submit-revision <input.json> | --submit-review <input.json> | --lock");
