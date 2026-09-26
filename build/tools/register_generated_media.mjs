#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

import {assertTransparentRaster, isTransparentImageArtifact, loadTransparentImagePolicy, transparentImageContract, transparentManifestFields} from "./lib/image_artifacts.mjs";
import {stampPlanBinding} from "./lib/plan_binding.mjs";
import {readJson as readSharedJson, flagValue, renameWithRetry} from "./lib/files.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>flagValue(args,flag);
const PLAN=path.resolve(ROOT,value("--plan")||"build/media_plan.json"),MANIFEST=path.join(ROOT,"assets","generated","generated_image_manifest.json"),POLICY=path.join(ROOT,"build","config","generated_image_profile.json"),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
const read=readSharedJson,sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),inside=file=>{const resolved=path.resolve(ROOT,file);if(resolved===ROOT||!resolved.startsWith(`${ROOT}${path.sep}`))throw new Error(`generated media path escapes project: ${file}`);return resolved;};

verifyGateIntegrity("register_generated_media.mjs");
if(!runId)throw new Error("generated media registration must run through stage_runner");
for(const file of [PLAN,MANIFEST,POLICY])if(!fs.existsSync(file))throw new Error(`missing ${path.relative(ROOT,file)}`);
const plan=read(PLAN),manifest=read(MANIFEST),policy=read(POLICY),transparentPolicy=loadTransparentImagePolicy(ROOT),items=plan.items?.filter(item=>item.outcome==="generated-selected")||[];
if(plan.schemaVersion!==3||!items.length||!Array.isArray(manifest.assets))throw new Error("schema-v3 plan with generated-selected items and a generated_image_manifest assets[] required");
// FAIL CLOSED on the policy itself. The floors below were read straight off the policy and compared
// against the real image dimensions -- a policy missing any of them yielded `undefined`, every
// comparison went false, and images of ANY size registered while the gate still printed nothing.
// Same for the prompt floor, which used to fall back to a lenient hardcoded 80. Missing gate DATA
// must stop the run, not quietly become "no floor".
const policyNumber=field=>{const n=Number(policy[field]);if(!Number.isFinite(n)||n<=0)throw new Error(`generated_image_profile.json is missing a usable ${field} -- the registration floor cannot be evaluated`);return n;};
const MIN_LANDSCAPE_W=policyNumber("minimumLandscapeWidth"),MIN_LANDSCAPE_H=policyNumber("minimumLandscapeHeight"),MIN_PORTRAIT_W=policyNumber("minimumPortraitWidth"),MIN_PORTRAIT_H=policyNumber("minimumPortraitHeight"),MIN_PROMPT_CHARS=policyNumber("minimumPromptCharacters");
const errors=[];
for(const item of items){
  // Match by name AND file when the plan item specifies both (2026-08-05, fixes a confirmed
  // stale-registration bug): matching by name OR file alone let a manifest row that still had a
  // different item's old file registered under the plan's requested manifestName, silently
  // applying the wrong artifact. Only fall back to a name-only or file-only match when the plan
  // item doesn't provide the other identifier to cross-check against.
  const entry=manifest.assets.find(row=>{
    const nameMatch=item.manifestName?row.name===item.manifestName:null;
    const fileMatch=item.file?path.resolve(ROOT,row.file||"")===path.resolve(ROOT,item.file):null;
    if(nameMatch!==null&&fileMatch!==null)return nameMatch&&fileMatch;
    return nameMatch===true||fileMatch===true;
  });
  if(!entry){errors.push(`${item.name}: manifest entry missing`);continue;}const file=inside(entry.file||"");if(!fs.existsSync(file)){errors.push(`${item.name}: file missing`);continue;}let metadata;try{metadata=await sharp(file).metadata();}catch(error){errors.push(`${item.name}: image decode failed: ${error.message}`);continue;}if(!policy.routes?.[entry.generationRoute])errors.push(`${item.name}: generationRoute must be an approved route declared in generated_image_profile.json`);if(String(entry.prompt||"").trim().length<MIN_PROMPT_CHARS)errors.push(`${item.name}: exact substantive prompt is required`);const transparent=isTransparentImageArtifact(entry),transparentContract=transparent?transparentImageContract(entry,transparentPolicy):null;if(transparent){try{const alpha=await assertTransparentRaster(file,transparentContract);if(entry.alpha?.alphaSha256&&entry.alpha.alphaSha256!==alpha.alphaSha256)throw new Error("registered alpha digest changed before stage registration");Object.assign(entry,transparentManifestFields(alpha,transparentContract));}catch(error){errors.push(`${item.name}: transparent alpha contract failed: ${error.message}`);}const longEdge=Math.max(metadata.width||0,metadata.height||0),shortEdge=Math.min(metadata.width||0,metadata.height||0);if(longEdge<Number(transparentPolicy.minimumLongEdge)||shortEdge<Number(transparentPolicy.minimumShortEdge))errors.push(`${item.name}: transparent artifact ${metadata.width}x${metadata.height} is below ${transparentPolicy.minimumLongEdge}x${transparentPolicy.minimumShortEdge} alpha-artifact floor`);}else{const landscape=(metadata.width||0)>=(metadata.height||0),widthFloor=landscape?MIN_LANDSCAPE_W:MIN_PORTRAIT_W,heightFloor=landscape?MIN_LANDSCAPE_H:MIN_PORTRAIT_H;if((metadata.width||0)<widthFloor||(metadata.height||0)<heightFloor)errors.push(`${item.name}: actual image ${metadata.width}x${metadata.height} is below the clear production floor ${widthFloor}x${heightFloor}`);}
  // Only rename when the plan actually asked for a name: a file-only plan item used to overwrite the
  // manifest row's real name with undefined, which JSON.stringify then dropped from the entry.
  if(item.manifestName)entry.name=item.manifestName;entry.file=path.relative(ROOT,file);entry.fileSha256=sha(file);entry.width=metadata.width;entry.height=metadata.height;entry.format=metadata.format;entry.producerAgent=agent;entry.producerRunId=runId;entry.registeredAt=new Date().toISOString();entry.status="registered-pending-independent-review";}
if(errors.length)throw new Error(`GENERATED MEDIA REGISTRATION REFUSED:\n- ${errors.join("\n- ")}`);
manifest.schemaVersion=2;
manifest.episode=plan.episode;
manifest.plan=path.relative(ROOT,PLAN);
Object.assign(manifest,stampPlanBinding(PLAN));
const temp=`${MANIFEST}.${process.pid}.${crypto.randomUUID()}.tmp`;
fs.writeFileSync(temp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});
renameWithRetry(temp,MANIFEST,{removeSourceOnFailure:true});
console.log(`GENERATED MEDIA REGISTERED: ${items.length} item(s) -> ${path.relative(ROOT,MANIFEST)}`);
