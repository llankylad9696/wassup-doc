import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {safeProjectFile, sha256File, FINAL_WATCHTHROUGH_PASS, FINAL_WATCHTHROUGH_REVIEW} from "./final_watchthrough.mjs";
import {DELIVERY_FILES, atomicJson, readJson} from "./delivery_integrity.mjs";
import {writeDisputePacket} from "./clip_credits.mjs";
import {validatePackagingPatterns, validatePatternBoundTitles} from "./youtube_packaging.mjs";
import {loadChannelStandards} from "./channel_standards.mjs";
import {readPArtifact} from "./p_stage_runtime.mjs";
import {readFrozenChannelProfile, configuredThumbnailImageModels} from "./p12_delivery_supplier.mjs";
import {parsePModelJson} from "./p_model_json.mjs";
import {resolveHyperframesBinaries} from "./hyperframes_binaries.mjs";
import {renameWithRetry} from "./files.mjs";
import {composeThumbnail} from "./thumbnail_compose.mjs";
import {resolveThumbnailLook} from "../package_thumbnails.mjs";
import {generateCodexImage} from "../generate_image_codex.mjs";
import {scoreTitleCandidates} from "./title_scoring.mjs";
import {redactSecretText} from "./secret_redaction.mjs";

const digest=value=>crypto.createHash("sha256").update(value).digest("hex");
const fail=(code,message,extra={})=>{throw Object.assign(new Error(message),{code,errorClass:code,...extra});};
const jsonFile=(root,relative)=>JSON.parse(fs.readFileSync(safeProjectFile(root,relative,"P12 input"),"utf8"));
const writeText=(root,relative,value)=>{const file=safeProjectFile(root,relative,"P12 output");fs.mkdirSync(path.dirname(file),{recursive:true});const temp=`${file}.${process.pid}.${crypto.randomUUID()}.tmp`;fs.writeFileSync(temp,value,{flag:"wx"});renameWithRetry(temp,file,{removeSourceOnFailure:true});};
const bind=(root,role,relative)=>({role,path:relative,sha256:sha256File(safeProjectFile(root,relative,`P12 ${role}`))});
const patternRows=doc=>{const {binding:_binding,...plain}=doc||{};return plain;};

export function selectP12ThumbnailPatterns(patternsDoc){
  const concepts=["object-hero","contrast-versus","text-led-curiosity"],patterns=patternsDoc?.patterns||[];
  return concepts.map(composition=>{const rows=patterns.filter(row=>row.thumbnailAnatomy?.composition===composition).sort((a,b)=>Math.max(...b.sourceVideos.map(s=>Number(s.outlierScore)||0))-Math.max(...a.sourceVideos.map(s=>Number(s.outlierScore)||0))||a.id.localeCompare(b.id));if(!rows.length)fail("MISSING_FIELD",`measured research lacks a ${composition} outlier thumbnail pattern`);return rows[0];});
}

export async function draftP12YouTubeMetadata({context,routeClients,patterns,patternBinding,scriptPackage,renderedChapters,locale}={}){
  const {root,episode,runId}=context||{};if(!root||!episode||!runId)fail("MISSING_FIELD","P12 metadata draft requires current context");
  const binding=patternBinding||patterns?.binding;if(!binding?.path||!binding?.sha256||!binding?.nicheId)fail("MISSING_FIELD","P12 measured packaging pattern binding is missing");
  const authoringRelative=`scripts/${episode}/authoring_manifest.json`,authoringFile=safeProjectFile(root,authoringRelative,"P12 retained authoring record");
  if(!fs.existsSync(authoringFile)||!fs.lstatSync(authoringFile).isFile()||fs.lstatSync(authoringFile).isSymbolicLink())fail("QA_BLOCK","P12 package brief missing");
  let authoringManifest;try{authoringManifest=JSON.parse(fs.readFileSync(authoringFile,"utf8"));}catch{fail("QA_BLOCK","P12 package brief missing");}
  const packageBrief=authoringManifest?.packageBrief;
  if(!packageBrief||typeof packageBrief!=="object"||!Array.isArray(packageBrief.promiseTerms)||!Array.isArray(packageBrief.titleDirections)||!packageBrief.thumbnailConcepts||typeof packageBrief.sha256!=="string"||!(/^(?:sha256:)?[a-f0-9]{64}$/i).test(packageBrief.sha256))fail("QA_BLOCK","P12 package brief missing");
  const p00=readPArtifact({context,stageId:"P00",role:"input-set",schema:"PipelineInputSetV1"}),authoringRows=(p00.files||[]).filter(row=>row.path===authoringRelative);
  if(authoringRows.length!==1||authoringRows[0].sha256!==`sha256:${sha256File(authoringFile)}`)fail("STALE_CHECKPOINT",`P12 retained authoring record is not bound by P00: ${authoringRelative}`);
  const chapters=(renderedChapters||[]).map(({id,title,durationSec})=>({id,title,durationSec}));
  const inputHash=digest(JSON.stringify({patterns:binding.sha256,script:digest(scriptPackage?.scriptText||""),chapters,locale,packageBriefSha256:packageBrief.sha256}));
  const cacheRelative=`build/runtime/pipeline/${episode}/runs/${runId}/delivery/metadata_draft.json`,cacheFile=safeProjectFile(root,cacheRelative,"P12 metadata draft cache");
  if(fs.existsSync(cacheFile)){try{const cached=JSON.parse(fs.readFileSync(cacheFile,"utf8"));if(cached.schemaVersion==="P12MetadataDraftV1"&&cached.episodeId===episode&&cached.runId===runId&&cached.inputHash===inputHash&&cached.packageBriefSha256===packageBrief.sha256&&cached.routeEvidence?.taskName==="youtube-metadata-draft")return cached;}catch{}}
  const patternsDoc=patternRows(patterns),{patterns:rows,keywordSet}=validatePackagingPatterns(patternsDoc,{nicheId:binding.nicheId});
  const briefPayload={promise:packageBrief.promise,promiseTerms:packageBrief.promiseTerms,titleDirections:packageBrief.titleDirections,thumbnailConcepts:packageBrief.thumbnailConcepts};
  const systemText="You draft YouTube packaging that copies proven competitor patterns from measured research and follows the retained package brief. Use only the supplied measured title formulas, source video IDs, measured keywords, and brief. Do not invent facts, numbers, names, sources, or claims beyond the supplied script. Return strict JSON with exactly 12 titleVariants objects {text, patternId, formulaId, sourceVideoIds}; description (at least forty characters, using at least one measured keyword), tags (measured keywords only), hashtags (measured keywords only, as #words), thumbnailCopy (an object with keys object-hero, contrast-versus and text-led-curiosity, each two to four words drawn from the script or a title variant, no more words than that concept's measured textWordCountMax), and locale.";
  const measuredKeywords=(patternsDoc.keywordResearch?.keywords||[]).map(row=>({keyword:row.keyword,monthlySearches:row.monthlySearches,competitionScore:row.competitionScore}));
  const userText=JSON.stringify({episodeId:episode,scriptText:scriptPackage?.scriptText,chapters:chapters.map(({id,title})=>({id,title})),packageBrief:briefPayload,patterns:rows.map(row=>({id:row.id,titleFormula:row.titleFormula,sourceVideoIds:row.sourceVideos.map(source=>source.videoId),sourceVideos:row.sourceVideos.map(source=>({videoId:source.videoId,title:source.title,titleCharacters:String(source.title||"").length}))})),measuredKeywords,locale});
  let response;try{response=await routeClients?.opusClient?.complete({task:"youtube-metadata-draft",systemText,userText,jsonMode:true,requestedOutputTokens:2000,reasoningEffort:"high"});}catch(error){fail("AUTH_UNAVAILABLE",`P12 youtube-metadata-draft route is unavailable: ${error.message}`,{action:"DEFER"});}
  if(response?.transportStatus!=="complete")fail("AUTH_UNAVAILABLE","P12 youtube-metadata-draft route is unavailable",{action:"DEFER"});
  if(response.provider!=="claude-local"||response.model!=="claude-opus-5-5"||!response.requestId||!response.sessionId)fail("QA_BLOCK","P12 metadata draft must come from the Opus youtube-metadata-draft route");
  let value;try{value=parsePModelJson(response,{root,taskName:"youtube-metadata-draft"}).value;}catch(error){fail("QA_BLOCK",`P12 metadata draft is invalid JSON: ${error.message}`);}
  if(!Array.isArray(value.titleVariants)||value.titleVariants.length<10)fail("QA_BLOCK","P12 metadata draft must return at least 10 of the 12 requested title variants");
  const patternsById=new Map(rows.map(row=>[row.id,row])),validTitles=[];
  for(const candidate of value.titleVariants){
    const pattern=patternsById.get(candidate?.patternId),text=String(candidate?.text||"").trim();
    const sourceIds=candidate?.sourceVideoIds,allowedSources=new Set((pattern?.sourceVideos||[]).map(source=>source.videoId));
    if(!pattern||candidate?.formulaId!==pattern.titleFormula.id||!text||text.length>Number(pattern.titleFormula.maxCharacters)||text.length>100||!Array.isArray(sourceIds)||!sourceIds.length||sourceIds.some(id=>!allowedSources.has(id)))continue;
    validTitles.push({text,patternId:pattern.id,formulaId:pattern.titleFormula.id,sourceVideoIds:[...sourceIds]});
  }
  if(validTitles.length<10)fail("QA_BLOCK","P12 metadata draft has fewer than 10 valid title variants");
  const titleScores=scoreTitleCandidates({titles:value.titleVariants,patternsDoc,brief:packageBrief,thumbnailCopy:value.thumbnailCopy,externalScores:context.services?.p12?.titleExternalScores||{}});
  const validKeys=new Set(validTitles.map(row=>`${row.text}\u0000${row.patternId}\u0000${row.formulaId}`)),titleByKey=new Map();
  for(const candidate of validTitles){const key=`${candidate.text}\u0000${candidate.patternId}\u0000${candidate.formulaId}`;if(!titleByKey.has(key))titleByKey.set(key,candidate);}
  const kept=[],patternCounts=new Map(),keptTexts=new Set();
  for(const score of titleScores){
    const key=`${score.text}\u0000${score.patternId}\u0000${score.formulaId}`;
    if(!validKeys.has(key)||keptTexts.has(score.text)||(patternCounts.get(score.patternId)||0)>=2)continue;
    kept.push(titleByKey.get(key));keptTexts.add(score.text);patternCounts.set(score.patternId,(patternCounts.get(score.patternId)||0)+1);
    if(kept.length===5)break;
  }
  if(kept.length!==5)fail("QA_BLOCK","P12 metadata draft has fewer than five distinct title variants after pattern caps");
  let titleVariants;try{titleVariants=validatePatternBoundTitles(kept,patternsDoc);}catch(error){fail("QA_BLOCK",error.message);}
  const copy=value.thumbnailCopy,concepts=selectP12ThumbnailPatterns(patternsDoc);if(!copy||Object.keys(copy).sort().join(",")!==["contrast-versus","object-hero","text-led-curiosity"].sort().join(","))fail("QA_BLOCK","P12 metadata draft thumbnail copy concepts are incomplete");
  for(let i=0;i<concepts.length;i++){const concept=concepts[i].thumbnailAnatomy.composition,words=String(copy[concept]||"").trim().split(/\s+/u).filter(Boolean);if(words.length<2||words.length>4||words.length>Number(concepts[i].thumbnailAnatomy.textWordCountMax)||words.some(word=>!new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}([^\\p{L}\\p{N}]|$)`,"iu").test(`${scriptPackage.scriptText} ${titleVariants.map(row=>row.text).join(" ")}`)))fail("QA_BLOCK",`P12 thumbnail copy is not script-bound for ${concept}`);}
  const description=String(value.description||"").trim(),tags=Array.isArray(value.tags)?value.tags:[],hashtags=Array.isArray(value.hashtags)?value.hashtags:[];
  if(description.length<40||![...keywordSet].some(word=>description.toLowerCase().includes(word.toLowerCase()))||tags.some(tag=>!keywordSet.has(String(tag).toLowerCase()))||hashtags.some(tag=>!keywordSet.has(String(tag).replace(/^#/u,"").toLowerCase())))fail("QA_BLOCK","P12 metadata draft contains unsupported measured keywords or an inadequate description");
  const result={schemaVersion:"P12MetadataDraftV1",episodeId:episode,runId,inputHash,packageBrief,packageBriefSha256:packageBrief.sha256,titleVariants,titleScores,titleSelection:{kept:titleVariants.map(row=>row.text),rule:"finalScore desc, <=2 per pattern"},description,tags,hashtags,thumbnailCopy:copy,locale:value.locale||locale,routeEvidence:{taskName:"youtube-metadata-draft",provider:response.provider,model:response.model,requestId:response.requestId,responseId:response.responseId||null,sessionId:response.sessionId}};
  atomicJson(root,cacheRelative,result);return result;
}

export async function collectP12StandardsInputs({context,packageInput}={}){
  const {root,episode}=context||{},profile=readFrozenChannelProfile(context).profile,standards=loadChannelStandards(root,profile,{required:true});
  const p00=readPArtifact({context,stageId:"P00",role:"input-set",schema:"PipelineInputSetV1"});
  const retained={};for(const name of ["narration.txt","beats.json","sources.json"]){const relative=`scripts/${episode}/${name}`,file=safeProjectFile(root,relative,"P12 retained authoring record");if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())fail("MISSING_FIELD",`P12 retained authoring record is missing: ${relative}`);const row=(p00.files||[]).filter(item=>item.path===relative);if(row.length!==1||row[0].sha256!==`sha256:${sha256File(file)}`)fail("STALE_CHECKPOINT",`P12 retained authoring record is not bound by P00: ${relative}`);retained[name]=fs.readFileSync(file,"utf8");}
  return {root,episode,standards,scriptText:packageInput.scriptText,narrationText:retained["narration.txt"],beatsDoc:JSON.parse(retained["beats.json"]),sourcesDoc:JSON.parse(retained["sources.json"]),title:packageInput.metadataDraft.titleVariants[0].text,plan:{durationSec:packageInput.finalDurationSec},storyboard:{durationSec:packageInput.finalDurationSec,beats:[]},inputHashes:{...Object.fromEntries(Object.keys(retained).map(name=>[`scripts/${episode}/${name}`,sha256File(safeProjectFile(root,`scripts/${episode}/${name}`))])),[standards.__file]:standards.__sha256}};
}

export async function produceP12Thumbnails({context,patterns,patternBinding,metadataDraft,selectedAssets,allocation}={}){
  const {root,episode,runId,stageRunId}=context,patternsDoc=patternRows(patterns),chosen=selectP12ThumbnailPatterns(patternsDoc),concepts=["object-hero","contrast-versus","text-led-curiosity"],variantIds=["A-object-hero","B-contrast-versus","C-text-led-curiosity"],candidateCount=6;
  if(!metadataDraft?.titleVariants?.[0]?.text||!metadataDraft?.packageBriefSha256)fail("QA_BLOCK","P12 package brief missing");
  const selected=new Map((selectedAssets?.assets||[]).slice().sort((a,b)=>{const order=new Map((allocation?.beats||[]).map((row,i)=>[row.candidateId,i]));return (order.get(a.candidateId)??1e9)-(order.get(b.candidateId)??1e9);}).filter(row=>/\.(?:jpe?g|png|webp)$/i.test(row.path||"")).map(row=>[row.candidateId,row]));let reference=null;
  for(const row of selected.values()){try{const file=safeProjectFile(root,row.path,"P12 thumbnail reference");if(fs.existsSync(file)&&sha256File(file)===row.sourceHash){reference={path:row.path,sha256:row.sourceHash};break;}}catch{}}
  const inputHash=digest(JSON.stringify({patterns:patternBinding.sha256,copy:metadataDraft.thumbnailCopy,reference:reference?.sha256||null,packageBriefSha256:metadataDraft.packageBriefSha256,candidateCount}));
  const outputRelative=`videos/${episode}/thumbnails/p12_thumbnails.json`,outputFile=safeProjectFile(root,outputRelative,"P12 thumbnail manifest");
  if(fs.existsSync(outputFile)){try{const old=JSON.parse(fs.readFileSync(outputFile,"utf8"));if(old.inputHash===inputHash&&old.runId===runId&&old.feedTest&&old.variants?.length===3&&old.variants.every(row=>sha256File(safeProjectFile(root,row.path))===row.sha256&&sha256File(safeProjectFile(root,row.source))===row.generation.backgroundSha256))return old;}catch{}}
  const directory=`build/runtime/pipeline/${episode}/runs/${runId}/delivery/thumbnails`,feedRefsRelative=`build/runtime/pipeline/${episode}/runs/${runId}/delivery/feed_refs`,feedRefsDirectory=safeProjectFile(root,feedRefsRelative,"P12 thumbnail feed references"),passing=[],droppedCandidates=[];
  const look=resolveThumbnailLook({root,packageData:{}}).look,imageModels=configuredThumbnailImageModels(root);
  for(let conceptIndex=0;conceptIndex<concepts.length;conceptIndex++){
    const concept=concepts[conceptIndex],pattern=chosen[conceptIndex],anatomy=pattern.thumbnailAnatomy,briefConcept=metadataDraft.packageBrief.thumbnailConcepts?.[concept]||{};
    for(let candidateNumber=1;candidateNumber<=2;candidateNumber++){
      const candidateId=`T${conceptIndex+1}C${candidateNumber}`,candidate=candidateNumber,composeVariant=conceptIndex+(candidateNumber-1)*3;
      const packet={schemaVersion:1,episode,beatId:`thumbnail-${concept}`,candidate,generationRoute:"codex-in-house",purpose:"youtube-thumbnail-background",concept,patternId:pattern.id,sourceVideoIds:pattern.sourceVideos.map(s=>s.videoId),patternAnatomy:anatomy,referenceImage:reference,constraints:["no rendered text or letters; title text is composited later","16:9 landscape","depict only subjects present in the episode script and reference"],briefConcept,prompt:`Documentary YouTube thumbnail background for ${episode}. Composition ${concept}: ${JSON.stringify(anatomy)}. Brief subject and copy idea: ${JSON.stringify(briefConcept)}. Subject: ${metadataDraft.titleVariants[0].text}. Candidate ${candidate} of 2.`};
      const packetRelative=`${directory}/${candidateId}.packet.json`,backgroundRelative=`${directory}/${candidateId}.background.png`;atomicJson(root,packetRelative,packet);
      const result=await (context.services?.p12?.generateThumbnailImage||generateCodexImage)({root,packetFile:safeProjectFile(root,packetRelative),outputFile:safeProjectFile(root,backgroundRelative)});
      if(result?.ok!==true)fail("AUTH_UNAVAILABLE","P12 thumbnail generation deferred",{action:"DEFER",nextEligibleAt:result?.nextEligibleAt||null});
      if(result.provider!=="codex-subscription"||!imageModels.includes(result.model)||!result.threadId||result.sha256!==sha256File(safeProjectFile(root,backgroundRelative)))fail("QA_BLOCK","P12 generated thumbnail lacks registered route evidence");
      const candidatePath=`${directory}/${candidateId}.jpg`;
      try{
        const composed=await composeThumbnail({root,background:backgroundRelative,text:metadataDraft.thumbnailCopy[concept],output:candidatePath,look,variant:composeVariant});
        const qa={width:composed.width,height:composed.height,format:composed.format,legibleAt168x94:composed.legibleAt168x94,keyWordContrast:composed.keyWordContrast,textWidthRatio:composed.textWidthRatio,subjectTextOverlap:composed.subjectTextOverlap,textGraphicOverlap:composed.textGraphicOverlap};
        const pass=qa.width===1280&&qa.height===720&&qa.format==="jpeg"&&qa.legibleAt168x94===true&&qa.keyWordContrast>=4.5&&qa.textWidthRatio>=.4&&qa.textWidthRatio<=.55&&!qa.subjectTextOverlap&&!qa.textGraphicOverlap;
        if(!pass){droppedCandidates.push({candidateId,concept,reason:"thumbnail composition QA failed",checks:qa});continue;}
        passing.push({candidateId,candidate,concept,variantId:variantIds[conceptIndex],path:candidatePath,sha256:sha256File(safeProjectFile(root,candidatePath)),width:qa.width,height:qa.height,format:qa.format,legibleAt168x94:qa.legibleAt168x94,patternId:pattern.id,sourceVideoIds:pattern.sourceVideos.map(s=>s.videoId),patternAnatomy:anatomy,outlierScore:Math.max(...pattern.sourceVideos.map(s=>Number(s.outlierScore)||0)),layout:composed.layout,text:composed.text,keyWordContrast:qa.keyWordContrast,textWidthRatio:qa.textWidthRatio,subjectTextOverlap:qa.subjectTextOverlap,textGraphicOverlap:qa.textGraphicOverlap,source:backgroundRelative,pairedTitle:metadataDraft.titleVariants[0].text,generation:{provider:result.provider,model:result.model,threadId:result.threadId,controller:result.controller||null,packet:{path:packetRelative,sha256:sha256File(safeProjectFile(root,packetRelative))},backgroundSha256:sha256File(safeProjectFile(root,backgroundRelative))}});
      }catch(error){droppedCandidates.push({candidateId,concept,reason:redactSecretText(error?.message||"thumbnail composition failed",{root})});}
    }
  }
  for(const concept of concepts)if(!passing.some(row=>row.concept===concept)){const failures=droppedCandidates.filter(row=>row.concept===concept).map(row=>row.reason||JSON.stringify(row.checks)).join("; ");fail("QA_BLOCK",`P12 thumbnail composition has no passing candidate for ${concept}: ${failures}`);}

  const p12Services=context.services?.p12||{},feedModule=(p12Services.rankThumbnails&&p12Services.competitorFeedRefs&&p12Services.cleanupFeedRefs)?null:await import("./thumbnail_feed_test.mjs");
  const rankThumbnails=p12Services.rankThumbnails||(feedModule?.rankThumbnailCandidates),competitorFeedRefs=p12Services.competitorFeedRefs||(feedModule?.competitorFeedRefs),cleanupFeedRefs=p12Services.cleanupFeedRefs||(feedModule?.cleanupFeedRefs);
  const judgeDeferred=value=>value?.action==="DEFER"||value?.status==="DEFERRED"||value?.code==="AUTH_UNAVAILABLE"||value?.errorClass==="AUTH_UNAVAILABLE"||/\bAUTH_UNAVAILABLE\b|\bDEFER(?:RED)?\b/i.test(String(value?.reason||value?.message||""));
  let feedResult=null,competitorRefs=null,referenceFailure=null;
  const patternPath=String(patternBinding.path||"").replaceAll("\\","/"),channelMatch=patternPath.match(/^research\/channels\/([^/]+)\//),channelSlug=channelMatch?.[1]||context.channelSlug||context.profile?.channel_id||context.profile?.channel_slug||context.profile?.slug;
  const competitorSetRelative=channelSlug?`research/channels/${channelSlug}/benchmark/competitor_set.json`:null;
  let competitorSet=null;
  if(competitorSetRelative){try{const competitorSetFile=safeProjectFile(root,competitorSetRelative,"P12 competitor set");if(fs.existsSync(competitorSetFile)){if(!fs.lstatSync(competitorSetFile).isFile()||fs.lstatSync(competitorSetFile).isSymbolicLink())throw new Error("competitor set is not a regular file");competitorSet=JSON.parse(fs.readFileSync(competitorSetFile,"utf8"));}}catch(error){referenceFailure=redactSecretText(error?.message||"competitor set unavailable",{root});}}
  try{
    try{competitorRefs=await competitorFeedRefs({patternsDoc,competitorSet,dir:feedRefsDirectory});}catch(error){referenceFailure=redactSecretText(error?.message||"competitor feed references unavailable",{root});competitorRefs={ok:false,reason:referenceFailure};}
    let channelProfile=null;try{channelProfile=readFrozenChannelProfile(context).profile;}catch{}
    // The feed tile label only; build/intelligence/channel_profile.json carries channel_name ("Titanic Works").
    const channelName=String(channelProfile?.channel_name||channelProfile?.channel_id||"");
    const candidates=passing.map(({candidateId,candidate,concept,variantId,path:relative,patternId,pairedTitle})=>({candidateId,candidate,concept,variantId,path:safeProjectFile(root,relative,"P12 thumbnail candidate"),patternId,title:pairedTitle,pairedTitle,channel:channelName}));
    // competitorFeedRefs returns {ok, refs, skipped, reason}; the ranker takes the refs array. An unset judge must stay undefined so the
    // ranker keeps its default Claude judge (null would override it).
    feedResult=await rankThumbnails({root,candidates,competitorRefs:Array.isArray(competitorRefs?.refs)?competitorRefs.refs:[],...((p12Services.judgeThumbnailCandidate||p12Services.thumbnailFeedJudge)?{judge:p12Services.judgeThumbnailCandidate||p12Services.thumbnailFeedJudge}:{}),...(p12Services.thumbnailFeedTrials?{trials:p12Services.thumbnailFeedTrials}:{}),seed:runId,niche:patternsDoc.nicheId,externalScores:p12Services.thumbnailExternalScores||{},workDir:feedRefsDirectory});
    if(judgeDeferred(feedResult))fail("AUTH_UNAVAILABLE","P12 thumbnail feed judge deferred",{action:"DEFER",nextEligibleAt:feedResult?.nextEligibleAt||null});
  }catch(error){
    if(judgeDeferred(error))fail("AUTH_UNAVAILABLE","P12 thumbnail feed judge deferred",{action:"DEFER",nextEligibleAt:error?.nextEligibleAt||null});
    throw error;
  }finally{await cleanupFeedRefs(feedRefsDirectory);}

  if(feedResult?.ok!==true&&feedResult?.ok!==false)fail("QA_BLOCK","P12 thumbnail feed test returned a malformed result");
  const feedOk=feedResult?.ok===true,feedTest=feedOk
    ?{ok:true,ranking:feedResult.ranking,evidence:feedResult.evidence??null,reason:null}
    :{ok:false,ranking:Array.isArray(feedResult?.ranking)?feedResult.ranking:[],evidence:feedResult?.evidence??competitorRefs?.evidence??null,reason:`P12 feed test unavailable at ${feedRefsRelative}: ${redactSecretText(feedResult?.reason||referenceFailure||competitorRefs?.reason||"competitor feed references unavailable",{root})}`};
  const byCandidateId=new Map(passing.map(row=>[row.candidateId,row]));let selectedCandidates=[];
  if(feedTest.ok){
    if(!Array.isArray(feedTest.ranking))fail("QA_BLOCK","P12 thumbnail feed ranking is malformed");
    const bestByConcept=new Map();
    for(const rank of feedTest.ranking){
      const candidate=byCandidateId.get(rank?.candidateId);
      if(!candidate||rank.concept!==candidate.concept||!Number.isFinite(Number(rank.finalScore)))fail("QA_BLOCK","P12 thumbnail feed ranking does not bind a composed candidate");
      if(!bestByConcept.has(candidate.concept))bestByConcept.set(candidate.concept,{...candidate,feedRank:rank});
    }
    if(concepts.some(concept=>!bestByConcept.has(concept)))fail("QA_BLOCK","P12 thumbnail feed ranking omitted a concept");
    selectedCandidates=concepts.map(concept=>bestByConcept.get(concept)).sort((left,right)=>Number(right.feedRank.finalScore)-Number(left.feedRank.finalScore)||concepts.indexOf(left.concept)-concepts.indexOf(right.concept));
  }else selectedCandidates=concepts.map(concept=>passing.find(row=>row.concept===concept));

  const variants=selectedCandidates.map(row=>{
    const conceptIndex=concepts.indexOf(row.concept),relative=`videos/${episode}/thumbnails/${episode.toLowerCase()}-thumbnail-${conceptIndex+1}.jpg`,destination=safeProjectFile(root,relative,"P12 selected thumbnail");
    fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(safeProjectFile(root,row.path,"P12 composed thumbnail candidate"),destination);
    const finalHash=sha256File(destination);if(finalHash!==row.sha256)fail("STALE_CHECKPOINT","P12 selected thumbnail bytes changed while packaging");
    const {feedRank,...candidate}=row;
    return {...candidate,path:relative,sha256:finalHash,...(feedRank?{feedScore:feedRank.score,clickShare:feedRank.clickShare,ranks:feedRank.ranks,external:feedRank.external,finalScore:feedRank.finalScore}:{})};
  });
  const observedMediaHashes=variants.map(row=>row.sha256),checks=variants.map(row=>({candidateId:row.candidateId,variantId:row.variantId,width:row.width,height:row.height,format:row.format,legibleAt168x94:row.legibleAt168x94,keyWordContrast:row.keyWordContrast,textWidthRatio:row.textWidthRatio,subjectTextOverlap:row.subjectTextOverlap,textGraphicOverlap:row.textGraphicOverlap,pass:row.width===1280&&row.height===720&&row.format==="jpeg"&&row.legibleAt168x94===true&&row.keyWordContrast>=4.5&&row.textWidthRatio>=.4&&row.textWidthRatio<=.55&&!row.subjectTextOverlap&&!row.textGraphicOverlap}));
  if(checks.some(row=>!row.pass)||new Set(variants.map(row=>row.sha256)).size!==3||new Set(variants.map(row=>row.generation.backgroundSha256)).size!==3)fail("QA_BLOCK","P12 generated thumbnail composition QA failed");
  const review={kind:"p12-thumbnail-composition-qa-v1",verdict:"PASS",checkedAt:new Date().toISOString(),observedMediaHashes,checks,droppedCandidates};
  const manifest={schemaVersion:"P12GeneratedThumbnailsV1",episode,runId,stageRunId,inputHash,patternBinding,variants,selectedVariantId:feedTest.ok?variants[0].variantId:"A-object-hero",feedTest,review};atomicJson(root,outputRelative,manifest);return manifest;
}

export function buildP12ThumbnailPackage({episode,runId,stageRunId,finalSha256,thumbnailManifest,patternBinding}={}){
  const variants=thumbnailManifest.variants.map(row=>({variantId:row.variantId,concept:row.concept,path:row.path,sha256:row.sha256,width:row.width,height:row.height,format:row.format,legibleAt168x94:row.legibleAt168x94,patternId:row.patternId,sourceVideoIds:row.sourceVideoIds,patternAnatomy:row.patternAnatomy,patternRef:patternBinding,layout:row.layout,text:row.text,keyWordContrast:row.keyWordContrast,textWidthRatio:row.textWidthRatio,subjectTextOverlap:row.subjectTextOverlap,textGraphicOverlap:row.textGraphicOverlap,source:row.source,heroBeatId:null,generation:row.generation}));
  const generatedBackgrounds=variants.map(row=>({file:row.source,sha256:row.generation.backgroundSha256,provider:"codex-subscription",model:row.generation.model,threadId:row.generation.threadId,packet:row.generation.packet,reviewAttestation:thumbnailManifest.review}));
  return {schemaVersion:3,episode,runId,producerRunId:stageRunId,finalSha256,packagingPatterns:patternBinding,episodeHeroFrames:[],generatedBackgrounds,generatedBackground:generatedBackgrounds[0],selectedVariantId:thumbnailManifest.selectedVariantId,thumbnailTest:"YouTube Test & compare",feedTest:thumbnailManifest.feedTest,review:thumbnailManifest.review,thumbnails:variants};
}

export async function writeQualifiedP12DeliveryArtifacts(input={}){
  const {context,assembly,input:pkg,caption,chapters,endScreen,rightsPacket,rightsMarkdown,deterministicMetadata,creditsDocuments,standardsArtifact}=input,{root,episode,runId,stageRunId}=context;
  if (!input.platformComplianceReceipt || !input.episodeSignature) fail("PLATFORM_COMPLIANCE_MISSING", "P12 delivery requires its current platform compliance receipt and episode signature");
  const finalRelative=`videos/${episode}/${episode}_FINAL.mp4`,finalFile=safeProjectFile(root,finalRelative,"P12 final video");if(!fs.existsSync(finalFile)||sha256File(finalFile)!==assembly.finalHash)fail("STALE_CHECKPOINT","P12 final bytes differ from assembly identity");
  const complianceReceiptRelative=`videos/${episode}/delivery/platform_compliance_receipt.json`,episodeSignatureRelative=`videos/${episode}/delivery/episode_signature.json`;
  atomicJson(root,complianceReceiptRelative,input.platformComplianceReceipt);
  atomicJson(root,episodeSignatureRelative,{schemaVersion:"EpisodeSignatureV1",episodeId:episode,runId,signature:input.episodeSignature});
  const captionRelSrt=`videos/${episode}/${episode}.srt`,captionRelVtt=`videos/${episode}/${episode}.vtt`;writeText(root,captionRelSrt,caption.srt);writeText(root,captionRelVtt,caption.vtt);
  const chapterDoc={...chapters,episode,episodeId:episode,runId,finalSha256:assembly.finalHash};atomicJson(root,`videos/${episode}/chapters.json`,chapterDoc);atomicJson(root,`videos/${episode}/end_screen.json`,endScreen);atomicJson(root,`videos/${episode}/cards.json`,{schemaVersion:1,episode,finalSha256:assembly.finalHash,...endScreen.cardsPlan});atomicJson(root,`videos/${episode}/youtube_metadata.json`,deterministicMetadata);
  writeDisputePacket({root,episode,records:pkg.clipUseRecords});atomicJson(root,`videos/${episode}/rights/rights_packet.json`,rightsPacket);writeText(root,`videos/${episode}/rights/rights_packet.md`,rightsMarkdown);
  writeText(root,`videos/${episode}/delivery/pinned_comment_draft.md`,deterministicMetadata.sourceCredits.pinnedCommentDraft||"No source credits overflow the YouTube description limit.\n");
  const patternBinding={path:pkg.patterns.binding.path,sha256:pkg.patterns.binding.sha256,nicheId:pkg.profile.niche_id};const thumbnailPackage=buildP12ThumbnailPackage({episode,runId,stageRunId,finalSha256:assembly.finalHash,thumbnailManifest:pkg.thumbnailManifest,patternBinding});atomicJson(root,`videos/${episode}/thumbnails/package.json`,thumbnailPackage);
  const lines=chapters.chapters.map(row=>`${row.timestamp} ${row.title}`),captionState=deterministicMetadata.captionDelivery.burnedInCaptions?"ON by channel profile":"OFF by default";
  const youtube=[
    "# "+episode+" — YouTube packaging","","## Title variants (Test & Compare)",
    ...deterministicMetadata.titleVariants.map((row,i)=>(i+1)+". "+row.text+" — formula "+row.formulaId+" ("+row.patternId+"; sources "+row.sourceVideoIds.join(", ")+")"),
    "","## Description (paste into YouTube)",deterministicMetadata.description,"","## Hashtags",deterministicMetadata.hashtags.join(" "),
    "","## Tags",deterministicMetadata.tags.join(", "),"","## Chapters",...lines,"","## End screen",
    "Reserved window: "+endScreen.window.startSec.toFixed(3)+"–"+endScreen.window.endSec.toFixed(3)+" seconds (last twenty seconds).",
    "Visual safe-zone review is required; bind the destination elements in YouTube Studio.","","## Cards",
    endScreen.cardsPlan.recommended.length ? endScreen.cardsPlan.recommended.map(row=>"- "+row.atSec.toFixed(3)+"s after “"+row.anchorChapter+"”: bind a related video or playlist destination.").join("\n") : "No chapter anchor qualifies; add destinations only after an editor selects a relevant target.",
    "","## Caption delivery","SRT and VTT sidecars are attached. Burned-in full captions: "+captionState+".",
    "On-screen key-term emphasis uses "+deterministicMetadata.captionDelivery.keyTermEmphasis+".",
    "","## Rights packet","Status: "+rightsPacket.status+"; publishability from recorded rights: "+(rightsPacket.publishable?"yes":"human review required")+".",
    "See videos/"+episode+"/rights/rights_packet.md and its hash-bound JSON ledger.","","## Sources & credits",
    ...pkg.clipUseRecords.map(row=>"- "+row.used.startSec.toFixed(3)+" "+row.source.owner+" — "+row.source.url),""
  ].join("\n");
  writeText(root,"videos/"+episode+"/YOUTUBE.md",youtube);
  const media=readJson(root,DELIVERY_FILES.media),uploadRelative=`videos/${episode}/${episode}_UPLOAD_1440P.mp4`,uploadFile=safeProjectFile(root,uploadRelative,"P12 upload master");if(media.finalSha256!==assembly.finalHash||media.uploadMaster?.path!==uploadRelative||!fs.existsSync(uploadFile)||sha256File(uploadFile)!==media.uploadMaster.sha256)fail("MISSING_FIELD","P12 current upload master is unavailable or stale");
  if(!pkg.alignmentArtifact?.path||!pkg.alignmentArtifact?.sha256)fail("MISSING_FIELD","P12 narration alignment artifact binding is missing");
  const pass={schemaVersion:2,episode,finalSha256:assembly.finalHash,transcript:pkg.alignmentArtifact.path,transcriptSha256:pkg.alignmentArtifact.sha256,youtubeSha256:sha256File(safeProjectFile(root,`videos/${episode}/YOUTUBE.md`)),srtSha256:sha256File(safeProjectFile(root,captionRelSrt)),vttSha256:sha256File(safeProjectFile(root,captionRelVtt)),packaging:{schemaVersion:1,packagingPatterns:patternBinding,captions:{srt:bind(root,"captionsSrt",captionRelSrt),vtt:bind(root,"captionsVtt",captionRelVtt),accuracy:caption.accuracy,cueCount:caption.cueCount,averageCps:caption.averageCps,burnedIn:deterministicMetadata.captionDelivery.burnedInCaptions},chapters:bind(root,"chapters",`videos/${episode}/chapters.json`),endScreen:bind(root,"endScreen",`videos/${episode}/end_screen.json`),cards:bind(root,"cards",`videos/${episode}/cards.json`),youtubeMetadata:bind(root,"youtubeMetadata",`videos/${episode}/youtube_metadata.json`),thumbnailPackage:bind(root,"thumbnails",`videos/${episode}/thumbnails/package.json`),creditsDocuments:{markdown:bind(root,"creditsMarkdown",`videos/${episode}/delivery/credits.md`),docx:bind(root,"creditsDocx",`videos/${episode}/delivery/credits.docx`),pinnedCommentDraft:bind(root,"pinnedCommentDraft",`videos/${episode}/delivery/pinned_comment_draft.md`),clipCount:pkg.clipUseRecords.length,inDescription:deterministicMetadata.sourceCredits.includedCount,inPinnedComment:deterministicMetadata.sourceCredits.overflowCount},rightsPacket:{json:bind(root,"rightsJson",`videos/${episode}/rights/rights_packet.json`),markdown:bind(root,"rightsMarkdown",`videos/${episode}/rights/rights_packet.md`),assetCount:rightsPacket.assets.length,status:rightsPacket.status,publishable:rightsPacket.publishable}},createdAt:new Date().toISOString(),runId:stageRunId,stageRunId,pipelineRunId:runId,status:"PASS"};atomicJson(root,DELIVERY_FILES.metadata,pass);
  atomicJson(root,FINAL_WATCHTHROUGH_PASS,input.watchthrough.pass);atomicJson(root,FINAL_WATCHTHROUGH_REVIEW,input.watchthrough.review);
  const rows=[bind(root,"metadata",DELIVERY_FILES.metadata),bind(root,"chapters",`videos/${episode}/chapters.json`),bind(root,"thumbnails",`videos/${episode}/thumbnails/package.json`),standardsArtifact,bind(root,"captionsSrt",captionRelSrt),bind(root,"captionsVtt",captionRelVtt),bind(root,"endScreen",`videos/${episode}/end_screen.json`),bind(root,"cards",`videos/${episode}/cards.json`),bind(root,"youtubeMetadata",`videos/${episode}/youtube_metadata.json`),bind(root,"platformComplianceReceipt",complianceReceiptRelative),bind(root,"rightsJson",`videos/${episode}/rights/rights_packet.json`),bind(root,"rightsMarkdown",`videos/${episode}/rights/rights_packet.md`),bind(root,"creditsMarkdown",`videos/${episode}/delivery/credits.md`),bind(root,"creditsDocx",`videos/${episode}/delivery/credits.docx`),bind(root,"pinnedCommentDraft",`videos/${episode}/delivery/pinned_comment_draft.md`),bind(root,"finalWatchthrough",FINAL_WATCHTHROUGH_PASS),bind(root,"finalWatchthroughReview",FINAL_WATCHTHROUGH_REVIEW),bind(root,"uploadMaster",uploadRelative)];
  return {artifacts:rows,metadata:pass,youtubeMetadata:deterministicMetadata};
}
