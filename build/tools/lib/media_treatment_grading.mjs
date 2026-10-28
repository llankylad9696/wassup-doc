// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — media-treatment --capabilities, --capability and --grading --dry-run --json define grading controls and the data-color-grading value.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createNetworkIsolatedHyperFramesCli} from "./hyperframes_render_wrapper.mjs";
import {withHyperframesBinaryEnv} from "./hyperframes_binaries.mjs";
import {HYPERFRAMES_VERSION} from "./hyperframes_version.mjs";
import {reuseValueHash} from "./reuse_identity.mjs";
import {redactSecretText} from "./secret_redaction.mjs";

const SAFE_ID=/^[a-z0-9][a-z0-9:_-]{0,119}$/i;
const within=(base,target)=>{const rel=path.relative(base,target);return rel!==".."&&!rel.startsWith(`..${path.sep}`)&&!path.isAbsolute(rel);};
const esc=value=>String(value).replaceAll("&","&amp;").replaceAll('"',"&quot;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const gradingObject=value=>value&&typeof value==="object"&&!Array.isArray(value);
function leaves(value,prefix="") {const rows=[];for(const [key,child] of Object.entries(value||{})){const name=prefix?`${prefix}.${key}`:key;if(gradingObject(child))rows.push(...leaves(child,name));else rows.push(name);}return rows;}
function advertisedKeys(value){const keys=new Set();const visit=node=>{if(Array.isArray(node)){for(const row of node)visit(row);return;}if(node&&typeof node==="object"){if(Array.isArray(node.controls))for(const control of node.controls)if(typeof control?.key==="string")keys.add(control.key);for(const [key,child] of Object.entries(node))if(["controls","families","capabilities"].includes(key)||Array.isArray(child)||typeof child==="object")visit(child);}};visit(value);return keys;}
function runCli(root,args,run=spawnSync){const isolated=createNetworkIsolatedHyperFramesCli(root);return run(process.execPath,[isolated.cli,...args],{cwd:root,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:8*1024*1024,env:withHyperframesBinaryEnv({...process.env,CI:"1",HYPERFRAMES_NO_TELEMETRY:"1",HYPERFRAMES_NO_UPDATE_CHECK:"1",HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true"})});}
function parseSuccess(result,label){if(result?.error||result?.status!==0)throw new Error(`${label} CLI failed: ${redactSecretText(String(result?.stderr||result?.error?.message||"nonzero exit")).slice(-600)}`);let parsed;try{parsed=JSON.parse(result.stdout||"");}catch{throw new Error(`${label} returned invalid JSON`);}if(parsed?._meta?.version&&parsed._meta.version!==HYPERFRAMES_VERSION)throw new Error(`${label} CLI version differs from the pinned HyperFrames version`);return parsed;}

export function validateLookAgainstCapabilities(row,capabilityReports){
  if(!row||!SAFE_ID.test(row.id||"")||!gradingObject(row.grading)||!Array.isArray(row.capabilities)||!row.capabilities.length)throw new TypeError("media treatment look row is malformed");
  const keys=new Set();for(const family of row.capabilities){const report=capabilityReports[family];if(!report)throw new Error(`media treatment capability ${family} is unavailable`);for(const key of advertisedKeys(report))keys.add(key);}
  for(const key of leaves(row.grading))if(!keys.has(key.split(".").at(-1)))throw new Error(`media treatment look ${row.id} uses undocumented grading key ${key}`);
  if(row.timeline){const essential=capabilityReports.essentials?.capabilities,effect=essential?.effects?.find(item=>item.id==="blur"&&item.animatable===true),detail=capabilityReports.blur?.capabilities,animation=detail?.animation;if(!effect||animation?.property?.path!==row.timeline.selectorProperty||animation?.property?.name!==row.timeline.cssProperty||!String(animation?.tween||"").includes("timeline.to"))throw new Error(`media treatment look ${row.id} has no documented animatable essentials control`);}
  return true;
}

export function validateMediaTreatmentDryRun(report,lookId="fixture"){
  if(report?.ok!==true||report.count!==1||!(["img","video"].includes(String(report.tag||"").toLowerCase()))||report.attribute!=="data-color-grading"||report.dryRun!==true||report.lint?.ok!==true||!Array.isArray(report.lint?.findings)||report.lint.findings.length)throw new Error(`media treatment lint or target check failed for ${lookId}`);
  let value;try{value=typeof report.value==="string"?JSON.parse(report.value):report.value;}catch{throw new Error(`media treatment normalized grading is invalid for ${lookId}`);}
  if(!gradingObject(value))throw new Error(`media treatment normalized grading is missing for ${lookId}`);
  return {attribute:"data-color-grading",value:JSON.stringify(value)};
}

export function normalizeMediaTreatmentLooks({root=process.cwd(),lookIds=null,looks=null,run=spawnSync,cacheDir="build/cache/media-treatment-grading",cliVersion=HYPERFRAMES_VERSION,capabilitiesFixture=null}={}){
  const projectRoot=path.resolve(root),config=looks||JSON.parse(fs.readFileSync(path.join(projectRoot,"build/config/media_treatment_looks.json"),"utf8"));
  const allRows=config.looks||[],wanted=lookIds?new Set(lookIds):new Set(allRows.map(row=>row.id)),rows=allRows.filter(row=>wanted.has(row.id));
  for(const id of wanted)if(!rows.some(row=>row.id===id))throw new Error(`unmapped media treatment look ${id}`);
  if(!rows.length)return {};
  let caps=capabilitiesFixture;if(!caps){const report=parseSuccess(runCli(projectRoot,["media-treatment","--capabilities","--json"],run),"media-treatment capabilities");caps={all:report};for(const family of new Set(rows.flatMap(row=>row.capabilities))){caps[family]=parseSuccess(runCli(projectRoot,["media-treatment","--capability",family,"--json"],run),`media-treatment ${family} capability`);}}
  const cacheRoot=path.resolve(projectRoot,cacheDir);if(!within(projectRoot,cacheRoot))throw new TypeError("media treatment cache escapes project root");fs.mkdirSync(cacheRoot,{recursive:true});const result={};
  for(const row of rows){validateLookAgainstCapabilities(row,caps);const identity=reuseValueHash({look:row,cliVersion}),cacheFile=path.join(cacheRoot,`${identity}.json`);let normalized=null;
    try{const cached=JSON.parse(fs.readFileSync(cacheFile,"utf8"));if(cached.identity===identity&&cached.attribute==="data-color-grading"&&typeof cached.value==="string")normalized=cached;}catch{}
    if(!normalized){const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"w796-media-treatment-"));try{fs.writeFileSync(path.join(tmp,"index.html"),'<!doctype html><img id="w796-media" src="fixture.png" alt="">\n');const args=["media-treatment","--project",tmp,"--file","index.html","--selector","#w796-media","--grading",JSON.stringify(row.grading),"--dry-run","--json"],report=parseSuccess(runCli(projectRoot,args,run),`media-treatment dry-run ${row.id}`);normalized={identity,...validateMediaTreatmentDryRun(report,row.id)};const tmpCache=`${cacheFile}.${process.pid}.tmp`;fs.writeFileSync(tmpCache,`${JSON.stringify(normalized)}\n`,{flag:"wx"});fs.renameSync(tmpCache,cacheFile);}finally{const realTemp=fs.realpathSync(os.tmpdir()),realProject=fs.realpathSync(tmp);if(!within(realTemp,realProject))throw new Error("media treatment scratch escaped the OS temp root");fs.rmSync(realProject,{recursive:true,force:true});}}
    result[row.id]=`data-color-grading="${esc(normalized.value)}"`;
  }
  return result;
}

export function mediaGradeAttribute(grades,id,{required=false}={}){const value=grades?.[id];if(value===undefined){if(required)throw new Error(`normalized media treatment grade ${id} is missing`);return "";}if(typeof value!=="string"||!/^data-color-grading="[^"]+"$/.test(value))throw new TypeError(`normalized media treatment grade ${id} is malformed`);return value;}

export function requiredMediaLookIds(renderGraph){const ids=new Set();for(const node of renderGraph?.nodes||[]){if(node.kind!=="visual")continue;const treatment=String(node.treatmentId||"").replace(/^catalog:/,"");const params=node.treatmentParameters||{};
    if(params.lookLayer?.gradeTarget==="media"&&params.lookLayer.gradeId&&params.lookLayer.gradeId!=="neutral-documentary")ids.add(`look:${params.lookLayer.gradeId}`);
    if(treatment==="callout")ids.add("callout:media");if(treatment==="stat-callout")ids.add("stat-callout:media");if(treatment==="still-motion")ids.add("still-motion:foreground");
    const catalogId=params.catalogItemId||params.catalogItem?.id||treatment;if(catalogId==="grade-split-reveal"){ids.add("catalog:grade-split-before");ids.add("catalog:grade-split-after");}
    if(catalogId==="cut-the-curve")ids.add("catalog:curve-brightness");
    if(["directional-wipe","light-sweep-pass","fade-through","match-cut"].includes(catalogId))ids.add("catalog:seam-brightness");
    if(catalogId==="text-match-cut")ids.add("catalog:match-shot-brightness");
    if(catalogId==="rack-focus")ids.add("catalog:rack-focus:blur");
  }return [...ids].sort();}
