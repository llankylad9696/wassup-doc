import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {reviewTreatmentFrames} from "./treatment_qa_review.mjs";
import {FIXTURE_RANGE_LABEL} from "./fixture_episode.mjs";
import {qualificationInputsHash} from "./qualification_identity.mjs";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");

function fixtureEpisodeForItem(item) {
  const range = /^(EP)(\d+)-(EP)(\d+)$/i.exec(FIXTURE_RANGE_LABEL);
  if (!range) throw new Error("catalog-visual-review-fixture-range-invalid");
  const first = Number(range[2]), last = Number(range[4]);
  const width = last-first+1;
  const offset = Number.parseInt(String(item?.itemHash||"0").slice(0,8),16) % width;
  return `${range[1]}${String(first+offset).padStart(range[2].length,"0")}`;
}

async function composeReviewFrame({root, destination, frameBytes, contactSheetPath, posterPath}) {
  const sharp = (await import("sharp")).default;
  const frame = await sharp(frameBytes).resize(1280,720,{fit:"contain",background:"#1b1230"}).jpeg({quality:86}).toBuffer();
  const contextWidth=400, contextHeight=225;
  const sheet=await sharp(contactSheetPath).resize(contextWidth,contextHeight,{fit:"contain",background:"#1b1230"}).jpeg({quality:82}).toBuffer();
  const parts=[{input:frame,left:0,top:0},{input:sheet,left:1280,top:0}];
  if (posterPath && fs.existsSync(posterPath)) {
    const poster=await sharp(posterPath).resize(contextWidth,contextHeight,{fit:"contain",background:"#1b1230"}).jpeg({quality:82}).toBuffer();
    parts.push({input:poster,left:1280,top:245});
  }
  // The canvas holds the 1280x720 frame on the left; the contact sheet and poster stack in the 400 px column beside it.
  const output=await sharp({create:{width:1680,height:720,channels:3,background:"#1b1230"}}).composite(parts).jpeg({quality:84}).toBuffer();
  fs.mkdirSync(path.dirname(destination),{recursive:true});fs.writeFileSync(destination,output);
  return {path:destination,sha256:digest(output),width:1680,height:720,bytes:output.length};
}

/** One routed semantic review for a mounted catalog item. Unavailable review stays UNREVIEWED. */
export async function reviewCatalogVisual({root=process.cwd(),item,contactSheet,contactSheetSha256,frames=[],posterPath=null,ground,criteria={},temporaryDirectory=null,runTask,sleep}={}) {
  const base={schemaVersion:1,reviewer:"treatment_qa_review",checks:["F1","F3","F4"],contactSheetSha256:contactSheetSha256||null,posterSha256:null,ground:ground||null,renderIdentitySha256:null};
  try {
    if (!item?.id || !contactSheet || !Array.isArray(frames) || frames.length<3) return {...base,status:"UNREVIEWED",reason:"visual-review-input-incomplete"};
    const sheetFile=path.resolve(root,contactSheet);
    if (!sheetFile.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(sheetFile)) return {...base,status:"UNREVIEWED",reason:"contact-sheet-missing"};
    const posterFile=posterPath?path.resolve(root,posterPath):null;
    const posterBytes=posterFile&&posterFile.startsWith(`${path.resolve(root)}${path.sep}`)&&fs.existsSync(posterFile)?fs.readFileSync(posterFile):null;
    base.posterSha256=posterBytes?digest(posterBytes):null;
    const reviewDir=temporaryDirectory?path.resolve(temporaryDirectory):path.join(path.dirname(sheetFile),".catalog-review",digest(item.id).slice(0,12));
    if(!reviewDir.startsWith(`${path.resolve(root)}${path.sep}`))return {...base,status:"UNREVIEWED",reason:"visual-review-temp-path-outside-root"};
    const selected=[frames[0],frames[Math.floor((frames.length-1)/2)],frames.at(-1)];
    const labels=["10%","50%","90%"],reviewFrames=[];
    for(let index=0;index<selected.length;index++){
      const frame=selected[index];
      const file=path.join(reviewDir,`${labels[index]}.jpg`);
      const composed=await composeReviewFrame({root,destination:file,frameBytes:frame.bytes,contactSheetPath:sheetFile,posterPath:posterBytes?posterFile:null});
      reviewFrames.push({label:labels[index],file:composed.path,timeSec:frame.timeSec,sha256:composed.sha256,width:composed.width,height:composed.height,bytes:composed.bytes});
    }
    const checks=[
      `F1: The installed item is named ${item.id}. Description: ${String(item.description||item.title||"No description was supplied.")}. Confirm the rendered subject is specific to this description; the contact sheet is shown beside each sample and the official registry poster is the lower reference panel when available.`,
      `F3: Confirm the item renders visible subject matter on its recorded ground ${ground?.color||"(unknown)"}; do not call a deliberate static style or environment set dead only because it is calm. Mechanical candidates: ${JSON.stringify(criteria.X1||{})}; ground source: ${ground?.source||"unknown"}.`,
      `F4: Compare the 10%, 50%, and 90% rendered samples and decide whether the event shown matches this description: ${String(item.description||item.title||"No description was supplied.")}. The official registry poster is reference material, not a substitute for the installed render.`,
    ];
    const profile={checks,completenessFrame:"every",legibilityFrames:["10%","50%","90%"]};
    const identity={rendererSourceSha256:String(item.implementationHash||item.itemHash),params:{shape:criteria.shape||null,ground:ground||null},fixturePayload:{itemHash:item.itemHash||null,contactSheetSha256:base.contactSheetSha256,posterSha256:base.posterSha256,description:String(item.description||item.title||"")},hyperframesVersion:JSON.parse(fs.readFileSync(path.join(root,"node_modules/hyperframes/package.json"),"utf8")).version,engineTreeSha256:qualificationInputsHash(root),sampleTimesSec:selected.map(row=>Number(row.timeSec))};
    base.renderIdentitySha256=digest(JSON.stringify(identity));
    const result=await reviewTreatmentFrames({root,episode:fixtureEpisodeForItem(item),treatmentId:item.id,qaProfile:"catalog-item-visual-v1",profile,frames:reviewFrames,deterministicSummary:"HyperFrames lint, check, and two independent GPU renders are recorded in the catalog qualification evidence.",renderIdentity:identity,useCache:true,...(runTask?{runTask}:{}),...(sleep?{sleep}:{}),evidence:{contactSheet:contactSheet.replaceAll("\\","/"),contactSheetSha256:base.contactSheetSha256,posterSha256:base.posterSha256,ground}});
    const frameEvidence=reviewFrames.map(({label,sha256,timeSec,width,height,bytes})=>({label,sha256,timeSec,width,height,bytes}));
    if (result.outcome==="PASS"||result.verdict==="PASS") return {...base,status:"PASS",verdict:result.verdict,outcome:result.outcome,votes:result.votes||[],tiebreak:result.tiebreak||null,majority:result.majority||null,retryCount:result.retryCount??null,reviewInputSha256:result.reviewInputSha256||null,reviewerFingerprint:result.reviewerFingerprint||null,usage:result.usage||[],requestId:result.requestId||null,frames:result.frames||frameEvidence,frameAttachments:frameEvidence};
    if (result.outcome==="FAIL"||result.verdict==="FAIL") return {...base,status:"FAIL",verdict:result.verdict,outcome:result.outcome,reason:result.reason||result.note||"visual review failed a named F criterion",votes:result.votes||[],tiebreak:result.tiebreak||null,majority:result.majority||null,retryCount:result.retryCount??null,reviewInputSha256:result.reviewInputSha256||null,reviewerFingerprint:result.reviewerFingerprint||null,usage:result.usage||[],requestId:result.requestId||null,frames:result.frames||frameEvidence,frameAttachments:frameEvidence};
    return {...base,status:"UNREVIEWED",reason:result.reason||result.errorClass||"visual-review-unavailable",errorClass:result.errorClass||null,votes:result.votes||[],tiebreak:result.tiebreak||null,majority:result.majority||null,retryCount:result.retryCount??null,usage:result.usage||[],reviewInputSha256:result.reviewInputSha256||null,reviewerFingerprint:result.reviewerFingerprint||null,requestId:result.requestId||null,frames:result.frames||frameEvidence,frameAttachments:frameEvidence};
  } catch(error) {
    return {...base,status:"UNREVIEWED",reason:String(error?.message||error).slice(0,500),errorClass:error?.errorClass||"review-unavailable"};
  }
}
