#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {stampPlanBinding} from "./lib/plan_binding.mjs";

const ROOT=process.cwd(),args=process.argv.slice(2),value=flag=>{const index=args.indexOf(flag);return index>=0?args[index+1]:"";};
const PLAN=path.resolve(ROOT,value("--plan")||"build/media_plan.json"),MANIFEST=path.join(ROOT,"assets","illus","ai_manifest.json"),POLICY=path.join(ROOT,"build","config","generated_image_policy.json"),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
const read=file=>JSON.parse(fs.readFileSync(file,"utf8")),sha=file=>crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex"),inside=file=>{const resolved=path.resolve(ROOT,file);if(resolved===ROOT||!resolved.startsWith(`${ROOT}${path.sep}`))throw new Error(`generated media path escapes project: ${file}`);return resolved;};

verifyGateIntegrity("register_generated_media.mjs");
if(!runId)throw new Error("generated media registration must run through stage_runner");
for(const file of [PLAN,MANIFEST,POLICY])if(!fs.existsSync(file))throw new Error(`missing ${path.relative(ROOT,file)}`);
const plan=read(PLAN),manifest=read(MANIFEST),policy=read(POLICY),items=plan.items?.filter(item=>item.outcome==="generated-selected")||[];
if(plan.schemaVersion!==3||!items.length||!Array.isArray(manifest.assets))throw new Error("schema-v3 plan with generated-selected items and ai_manifest assets[] required");
const errors=[];
for(const item of items){const entry=manifest.assets.find(row=>row.name===item.manifestName||path.resolve(ROOT,row.file||"")===path.resolve(ROOT,item.file||""));if(!entry){errors.push(`${item.name}: manifest entry missing`);continue;}const file=inside(entry.file||"");if(!fs.existsSync(file)){errors.push(`${item.name}: file missing`);continue;}let metadata;try{metadata=await sharp(file).metadata();}catch(error){errors.push(`${item.name}: image decode failed: ${error.message}`);continue;}const engine=String(entry.engine||entry.model||"").toLowerCase(),accepted=(policy.acceptedEngines||[]).map(value=>String(value).toLowerCase()),requiredAccess=policy.engineAccess?.[engine];if(!accepted.includes(engine)||!requiredAccess)errors.push(`${item.name}: engine must be an approved Codex-connected or AI33 generator route`);if(entry.generatorAccess&&entry.generatorAccess!==requiredAccess)errors.push(`${item.name}: generatorAccess does not match the approved route for ${engine}`);if(String(entry.prompt||"").trim().length<Number(policy.minimumPromptCharacters||80))errors.push(`${item.name}: exact substantive prompt is required`);const landscape=(metadata.width||0)>=(metadata.height||0),widthFloor=landscape?policy.minimumLandscapeWidth:policy.minimumPortraitWidth,heightFloor=landscape?policy.minimumLandscapeHeight:policy.minimumPortraitHeight;if((metadata.width||0)<widthFloor||(metadata.height||0)<heightFloor)errors.push(`${item.name}: actual image ${metadata.width}x${metadata.height} is below the clear production floor ${widthFloor}x${heightFloor}`);entry.name=item.manifestName;entry.file=path.relative(ROOT,file);entry.fileSha256=sha(file);entry.width=metadata.width;entry.height=metadata.height;entry.format=metadata.format;entry.generatorAccess=requiredAccess;entry.producerAgent=agent;entry.producerRunId=runId;entry.registeredAt=new Date().toISOString();entry.status="registered-pending-independent-review";}
if(errors.length)throw new Error(`GENERATED MEDIA REGISTRATION REFUSED:\n- ${errors.join("\n- ")}`);
manifest.schemaVersion=2;manifest.episode=plan.episode;manifest.plan=path.relative(ROOT,PLAN);Object.assign(manifest,stampPlanBinding(PLAN));const temp=`${MANIFEST}.${process.pid}.tmp`;fs.writeFileSync(temp,`${JSON.stringify(manifest,null,2)}\n`,{flag:"wx"});fs.renameSync(temp,MANIFEST);console.log(`GENERATED MEDIA REGISTERED: ${items.length} item(s) -> ${path.relative(ROOT,MANIFEST)}`);
