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
  const chapters=(renderedChapters||[]).map(({id,title,durationSec})=>({id,title,durationSec}));
  const inputHash=digest(JSON.stringify({patterns:binding.sha256,script:digest(scriptPackage?.scriptText||""),chapters,locale}));
  const cacheRelative=`build/runtime/pipeline/${episode}/runs/${runId}/delivery/metadata_draft.json`,cacheFile=safeProjectFile(root,cacheRelative,"P12 metadata draft cache");
  if(fs.existsSync(cacheFile)){try{const cached=JSON.parse(fs.readFileSync(cacheFile,"utf8"));if(cached.schemaVersion==="P12MetadataDraftV1"&&cached.episodeId===episode&&cached.runId===runId&&cached.inputHash===inputHash&&cached.routeEvidence?.taskName==="youtube-metadata-draft")return cached;}catch{}}
  const patternsDoc=patternRows(patterns),{patterns:rows,keywordSet}=validatePackagingPatterns(patternsDoc,{nicheId:binding.nicheId});
  const systemText="You draft YouTube packaging that copies proven competitor patterns from measured research. Use only the supplied measured title formulas, source video IDs, and measured keywords. Do not invent facts, numbers, names, sources, or claims beyond the supplied script. Return strict JSON with titleVariants (at least five objects {text, patternId, formulaId, sourceVideoIds}), description (at least forty characters, using at least one measured keyword), tags (measured keywords only), hashtags (measured keywords only, as #words), thumbnailCopy (an object with keys object-hero, contrast-versus and text-led-curiosity, each two to four words drawn from the script or a title variant, no more words than that concept's measured textWordCountMax), and locale.";
  const userText=JSON.stringify({episodeId:episode,scriptText:scriptPackage?.scriptText,chapters:chapters.map(({id,title})=>({id,title})),patterns:rows.map(row=>({id:row.id,titleFormula:row.titleFormula,sourceVideoIds:row.sourceVideos.map(source=>source.videoId)})),measuredKeywords:[...keywordSet],locale});
  let response;try{response=await routeClients?.opusClient?.complete({task:"youtube-metadata-draft",systemText,userText,jsonMode:true,requestedOutputTokens:2000,reasoningEffort:"high"});}catch(error){fail("AUTH_UNAVAILABLE",`P12 youtube-metadata-draft route is unavailable: ${error.message}`,{action:"DEFER"});}
  if(response?.transportStatus!=="complete")fail("AUTH_UNAVAILABLE","P12 youtube-metadata-draft route is unavailable",{action:"DEFER"});
  if(response.provider!=="claude-local"||response.model!=="claude-opus-5-5"||!response.requestId||!response.sessionId)fail("QA_BLOCK","P12 metadata draft must come from the Opus youtube-metadata-draft route");
  let value;try{value=parsePModelJson(response,{root,taskName:"youtube-metadata-draft"}).value;}catch(error){fail("QA_BLOCK",`P12 metadata draft is invalid JSON: ${error.message}`);}
  let titleVariants;try{titleVariants=validatePatternBoundTitles(value.titleVariants,patternsDoc);}catch(error){fail("QA_BLOCK",error.message);}
  const copy=value.thumbnailCopy,concepts=selectP12ThumbnailPatterns(patternsDoc);if(!copy||Object.keys(copy).sort().join(",")!==["contrast-versus","object-hero","text-led-curiosity"].sort().join(","))fail("QA_BLOCK","P12 metadata draft thumbnail copy concepts are incomplete");
  for(let i=0;i<concepts.length;i++){const concept=concepts[i].thumbnailAnatomy.composition,words=String(copy[concept]||"").trim().split(/\s+/u).filter(Boolean);if(words.length<2||words.length>4||words.length>Number(concepts[i].thumbnailAnatomy.textWordCountMax)||words.some(word=>!new RegExp(`(^|[^\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}([^\\p{L}\\p{N}]|$)`,"iu").test(`${scriptPackage.scriptText} ${titleVariants.map(row=>row.text).join(" ")}`)))fail("QA_BLOCK",`P12 thumbnail copy is not script-bound for ${concept}`);}
  const description=String(value.description||"").trim(),tags=Array.isArray(value.tags)?value.tags:[],hashtags=Array.isArray(value.hashtags)?value.hashtags:[];
  if(description.length<40||![...keywordSet].some(word=>description.toLowerCase().includes(word.toLowerCase()))||tags.some(tag=>!keywordSet.has(String(tag).toLowerCase()))||hashtags.some(tag=>!keywordSet.has(String(tag).replace(/^#/u,"").toLowerCase())))fail("QA_BLOCK","P12 metadata draft contains unsupported measured keywords or an inadequate description");
  const result={schemaVersion:"P12MetadataDraftV1",episodeId:episode,runId,inputHash,titleVariants,description,tags,hashtags,thumbnailCopy:copy,locale:value.locale||locale,routeEvidence:{taskName:"youtube-metadata-draft",provider:response.provider,model:response.model,requestId:response.requestId,responseId:response.responseId||null,sessionId:response.sessionId}};
  atomicJson(root,cacheRelative,result);return result;
}

export async function collectP12StandardsInputs({context,packageInput}={}){
  const {root,episode}=context||{},profile=readFrozenChannelProfile(context).profile,standards=loadChannelStandards(root,profile,{required:true});
  const p00=readPArtifact({context,stageId:"P00",role:"input-set",schema:"PipelineInputSetV1"});
  const retained={};for(const name of ["narration.txt","beats.json","sources.json"]){const relative=`scripts/${episode}/${name}`,file=safeProjectFile(root,relative,"P12 retained authoring record");if(!fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.lstatSync(file).isSymbolicLink())fail("MISSING_FIELD",`P12 retained authoring record is missing: ${relative}`);const row=(p00.files||[]).filter(item=>item.path===relative);if(row.length!==1||row[0].sha256!==`sha256:${sha256File(file)}`)fail("STALE_CHECKPOINT",`P12 retained authoring record is not bound by P00: ${relative}`);retained[name]=fs.readFileSync(file,"utf8");}
  return {root,episode,standards,scriptText:packageInput.scriptText,narrationText:retained["narration.txt"],beatsDoc:JSON.parse(retained["beats.json"]),sourcesDoc:JSON.parse(retained["sources.json"]),title:packageInput.metadataDraft.titleVariants[0].text,plan:{durationSec:packageInput.finalDurationSec},storyboard:{durationSec:packageInput.finalDurationSec,beats:[]},inputHashes:{...Object.fromEntries(Object.keys(retained).map(name=>[`scripts/${episode}/${name}`,sha256File(safeProjectFile(root,`scripts/${episode}/${name}`))])),[standards.__file]:standards.__sha256}};
}

export async function produceP12Thumbnails({context,patterns,patternBinding,metadataDraft,selectedAssets,allocation}={}){
  const {root,episode,runId,stageRunId}=context,patternsDoc=patternRows(patterns),chosen=selectP12ThumbnailPatterns(patternsDoc),concepts=["object-hero","contrast-versus","text-led-curiosity"];
  const selected=new Map((selectedAssets?.assets||[]).slice().sort((a,b)=>{const order=new Map((allocation?.beats||[]).map((row,i)=>[row.candidateId,i]));return (order.get(a.candidateId)??1e9)-(order.get(b.candidateId)??1e9);}).filter(row=>/\.(?:jpe?g|png|webp)$/i.test(row.path||"")).map(row=>[row.candidateId,row]));let reference=null;
  for(const row of selected.values()){try{const file=safeProjectFile(root,row.path,"P12 thumbnail reference");if(fs.existsSync(file)&&sha256File(file)===row.sourceHash){reference={path:row.path,sha256:row.sourceHash};break;}}catch{}}
  const refFile=reference?safeProjectFile(root,reference.path):null,inputHash=digest(JSON.stringify({patterns:patternBinding.sha256,copy:metadataDraft.thumbnailCopy,reference:reference?.sha256||null}));
  const outputRelative=`videos/${episode}/thumbnails/p12_thumbnails.json`,outputFile=safeProjectFile(root,outputRelative,"P12 thumbnail manifest");
  if(fs.existsSync(outputFile)){try{const old=JSON.parse(fs.readFileSync(outputFile,"utf8"));if(old.inputHash===inputHash&&old.runId===runId&&old.variants?.every(row=>sha256File(safeProjectFile(root,row.path))===row.sha256&&sha256File(safeProjectFile(root,row.source))===row.generation.backgroundSha256))return old;}catch{}}
  const directory=`build/runtime/pipeline/${episode}/runs/${runId}/delivery/thumbnails`,variants=[];
  const look=resolveThumbnailLook({root,packageData:{}}).look;
  for(let i=0;i<3;i++){
    const concept=concepts[i],pattern=chosen[i],anatomy=pattern.thumbnailAnatomy,packet={schemaVersion:1,episode,beatId:`thumbnail-${concept}`,generationRoute:"codex-in-house",purpose:"youtube-thumbnail-background",concept,patternId:pattern.id,sourceVideoIds:pattern.sourceVideos.map(s=>s.videoId),patternAnatomy:anatomy,referenceImage:reference,constraints:["no rendered text or letters; title text is composited later","16:9 landscape","depict only subjects present in the episode script and reference"],prompt:`Documentary YouTube thumbnail background for ${episode}. Composition ${concept}: ${JSON.stringify(anatomy)}. Subject: ${metadataDraft.titleVariants[0].text}.`};
    const packetRelative=`${directory}/${concept}.packet.json`,backgroundRelative=`${directory}/${concept}.background.png`;atomicJson(root,packetRelative,packet);
    const result=await (context.services?.p12?.generateThumbnailImage||generateCodexImage)({root,packetFile:safeProjectFile(root,packetRelative),outputFile:safeProjectFile(root,backgroundRelative)});
    if(result?.ok!==true)fail("AUTH_UNAVAILABLE",`P12 thumbnail generation deferred: ${result?.reason||"generation unavailable"}`,{action:"DEFER",nextEligibleAt:result?.nextEligibleAt||null});
    if(result.provider!=="codex-subscription"||!configuredThumbnailImageModels(root).includes(result.model)||!result.threadId||result.sha256!==sha256File(safeProjectFile(root,backgroundRelative)))fail("QA_BLOCK","P12 generated thumbnail lacks registered route evidence");
    const relative=`videos/${episode}/thumbnails/${episode.toLowerCase()}-thumbnail-${i+1}.jpg`,composed=await composeThumbnail({root,background:backgroundRelative,text:metadataDraft.thumbnailCopy[concept],output:relative,look,variant:i});
    const row={variantId:["A-object-hero","B-contrast-versus","C-text-led-curiosity"][i],concept,path:relative,sha256:sha256File(safeProjectFile(root,relative)),width:composed.width,height:composed.height,format:"jpeg",legibleAt168x94:composed.legibleAt168x94,patternId:pattern.id,sourceVideoIds:pattern.sourceVideos.map(s=>s.videoId),patternAnatomy:anatomy,outlierScore:Math.max(...pattern.sourceVideos.map(s=>Number(s.outlierScore)||0)),layout:composed.layout,text:composed.text,keyWordContrast:composed.keyWordContrast,textWidthRatio:composed.textWidthRatio,subjectTextOverlap:composed.subjectTextOverlap,textGraphicOverlap:composed.textGraphicOverlap,source:backgroundRelative,generation:{provider:result.provider,model:result.model,threadId:result.threadId,controller:result.controller||null,packet:{path:packetRelative,sha256:sha256File(safeProjectFile(root,packetRelative))},backgroundSha256:sha256File(safeProjectFile(root,backgroundRelative))}};
    if(row.width!==1280||row.height!==720||row.format!=="jpeg"||row.legibleAt168x94!==true)fail("QA_BLOCK","P12 thumbnail composition failed its size or legibility check");variants.push(row);
  }
  const observedMediaHashes=variants.map(row=>row.sha256),checks=variants.map(row=>({variantId:row.variantId,width:row.width,height:row.height,format:row.format,legibleAt168x94:row.legibleAt168x94,keyWordContrast:row.keyWordContrast,textWidthRatio:row.textWidthRatio,subjectTextOverlap:row.subjectTextOverlap,textGraphicOverlap:row.textGraphicOverlap,pass:row.width===1280&&row.height===720&&row.format==="jpeg"&&row.legibleAt168x94===true&&row.keyWordContrast>=4.5&&row.textWidthRatio>=.4&&row.textWidthRatio<=.55&&!row.subjectTextOverlap&&!row.textGraphicOverlap}));
  if(checks.some(row=>!row.pass)||new Set(variants.map(row=>row.sha256)).size!==3||new Set(variants.map(row=>row.generation.backgroundSha256)).size!==3)fail("QA_BLOCK","P12 generated thumbnail composition QA failed");
  const review={kind:"p12-thumbnail-composition-qa-v1",verdict:"PASS",checkedAt:new Date().toISOString(),observedMediaHashes,checks};const manifest={schemaVersion:"P12GeneratedThumbnailsV1",episode,runId,stageRunId,inputHash,patternBinding,variants,selectedVariantId:"A-object-hero",review};atomicJson(root,outputRelative,manifest);return manifest;
}

export function buildP12ThumbnailPackage({episode,runId,stageRunId,finalSha256,thumbnailManifest,patternBinding}={}){
  const variants=thumbnailManifest.variants.map(row=>({variantId:row.variantId,concept:row.concept,path:row.path,sha256:row.sha256,width:row.width,height:row.height,format:row.format,legibleAt168x94:row.legibleAt168x94,patternId:row.patternId,sourceVideoIds:row.sourceVideoIds,patternAnatomy:row.patternAnatomy,patternRef:patternBinding,layout:row.layout,text:row.text,keyWordContrast:row.keyWordContrast,textWidthRatio:row.textWidthRatio,subjectTextOverlap:row.subjectTextOverlap,textGraphicOverlap:row.textGraphicOverlap,source:row.source,heroBeatId:null,generation:row.generation}));
  const generatedBackgrounds=variants.map(row=>({file:row.source,sha256:row.generation.backgroundSha256,provider:"codex-subscription",model:row.generation.model,threadId:row.generation.threadId,packet:row.generation.packet,reviewAttestation:thumbnailManifest.review}));
  return {schemaVersion:3,episode,runId,producerRunId:stageRunId,finalSha256,packagingPatterns:patternBinding,episodeHeroFrames:[],generatedBackgrounds,generatedBackground:generatedBackgrounds[0],selectedVariantId:thumbnailManifest.selectedVariantId,thumbnailTest:"YouTube Test & compare",review:thumbnailManifest.review,thumbnails:variants};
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
