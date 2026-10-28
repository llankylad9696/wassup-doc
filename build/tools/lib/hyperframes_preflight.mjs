// UPSTREAM-DOCS: https://hyperframes.heygen.com/packages/cli — doctor --json reports machine prerequisites; required gates are evaluated individually.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {createNetworkIsolatedHyperFramesCli} from "./hyperframes_render_wrapper.mjs";
import {resolveHyperframesBinaries,withHyperframesBinaryEnv} from "./hyperframes_binaries.mjs";
import {HYPERFRAMES_VERSION} from "./hyperframes_version.mjs";
import {redactSecretText} from "./secret_redaction.mjs";

const REQUIRED = Object.freeze({browser:["chrome","browser"],ffmpeg:["ffmpeg"],ffprobe:["ffprobe"],disk:["disk"]});
const canonical = value => String(value||"").trim().toLowerCase();
const within = (base,target) => { const rel=path.relative(base,target); return rel!==".."&&!rel.startsWith(`..${path.sep}`)&&!path.isAbsolute(rel); };
const sha = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function evaluateHyperFramesDoctor(report) {
  if (!report || typeof report!=="object" || !Array.isArray(report.checks)) return {ok:false,required:Object.keys(REQUIRED).map(id=>({id,ok:false,reason:"doctor-json-malformed"})),optional:[]};
  const required=[], used=new Set();
  for (const [id,aliases] of Object.entries(REQUIRED)) {
    const matches=report.checks.filter(row=>aliases.includes(canonical(row?.name)));
    for (const row of matches) used.add(row);
    required.push({id,ok:matches.length===1&&matches[0]?.ok===true,check:matches.length===1?matches[0]:null,reason:matches.length!==1?"required-check-missing-or-ambiguous":matches[0]?.ok===true?null:"required-check-not-ok"});
  }
  const optional=report.checks.filter(row=>!used.has(row)).map(row=>({name:String(row?.name||"unknown"),ok:row?.ok===true,detail:redactSecretText(String(row?.detail||"" )).slice(0,300),...(row?.ok===true?{}:{hint:redactSecretText(String(row?.hint||"")).slice(0,200)})}));
  return {ok:required.every(row=>row.ok),required,optional};
}

export function requireHyperFramesPreflight(preflight) {
  if(preflight?.ok===true)return preflight;
  const failed=(preflight?.required||[]).filter(row=>row.ok!==true).map(row=>row.id);
  throw Object.assign(new Error(`P11 required HyperFrames doctor checks failed: ${failed.join(",")||preflight?.reason||"doctor-unavailable"}`),{code:"CAPABILITY_BLOCK",action:"BLOCK_RUN",retryable:false,reason:{kind:"hyperframes-preflight",cause:"check",failedRequired:failed,identitySha256:preflight?.identitySha256||null}});
}

export function hyperframesDoctorIdentity({root,env=process.env,cliVersion=HYPERFRAMES_VERSION,hardwarePosture=null}={}) {
  const bins=resolveHyperframesBinaries(env);
  const hardware=hardwarePosture||{platform:process.platform,arch:process.arch,cpuCount:os.cpus().length,cpuModel:String(os.cpus()[0]?.model||"unknown").slice(0,100),totalMemoryBytes:os.totalmem(),gpuMode:"gpu-required",browserGpuArgs:env.HYPERFRAMES_BROWSER_GPU_ARGS||"managed"};
  return {cliVersion,binaryPaths:{browser:bins.browserPath,ffmpeg:bins.ffmpegPath,ffprobe:bins.ffprobePath},hardwarePosture:hardware,identitySha256:sha({cliVersion,binaryPaths:{browser:bins.browserPath,ffmpeg:bins.ffmpegPath,ffprobe:bins.ffprobePath},hardwarePosture:hardware})};
}

export function runHyperFramesDoctor({root=process.cwd(),env=process.env,run=spawnSync,hardwarePosture=null,cachePath=null}={}) {
  const projectRoot=path.resolve(root),identity=hyperframesDoctorIdentity({root:projectRoot,env,hardwarePosture});
  const safeCache=cachePath?path.resolve(projectRoot,cachePath):null;
  if(safeCache){if(!within(projectRoot,safeCache))throw new TypeError("HyperFrames doctor cache escapes the project root");try{const cached=JSON.parse(fs.readFileSync(safeCache,"utf8"));if(cached.identitySha256===identity.identitySha256&&cached.ok===true)return {...cached,reused:true};}catch{}}
  const isolated=createNetworkIsolatedHyperFramesCli(projectRoot),result=run(process.execPath,[isolated.cli,"doctor","--json"],{
    cwd:projectRoot,shell:false,windowsHide:true,encoding:"utf8",timeout:120000,maxBuffer:8*1024*1024,
    env:withHyperframesBinaryEnv({...env,CI:"1",HYPERFRAMES_NO_TELEMETRY:"1",HYPERFRAMES_NO_UPDATE_CHECK:"1",HTTP_PROXY:"http://127.0.0.1:9",HTTPS_PROXY:"http://127.0.0.1:9",ALL_PROXY:"http://127.0.0.1:9",NO_PROXY:"localhost,127.0.0.1,::1",npm_config_offline:"true",npm_config_ignore_scripts:"true"}),
  });
  let report=null,parseError=null;try{report=JSON.parse(result?.stdout||"");}catch{parseError="doctor-json-invalid";}
  const assessed=evaluateHyperFramesDoctor(report),versionOk=!report?false:report?._meta?.version===HYPERFRAMES_VERSION,doc={schemaVersion:1,cliVersion:HYPERFRAMES_VERSION,identitySha256:identity.identitySha256,binaryPaths:identity.binaryPaths,hardwarePosture:identity.hardwarePosture,ok:!result?.error&&result?.status===0&&assessed.ok&&versionOk,required:assessed.required,optional:assessed.optional,reused:false,cliSha256:isolated.sha256,...(!report?{reason:parseError||"doctor-json-missing"}:!versionOk?{reason:"doctor-cli-version-mismatch"}:{})};
  if(safeCache&&doc.ok){fs.mkdirSync(path.dirname(safeCache),{recursive:true});const tmp=`${safeCache}.${process.pid}.tmp`;fs.writeFileSync(tmp,`${JSON.stringify(doc,null,2)}\n`,{flag:"wx"});fs.renameSync(tmp,safeCache);}
  return doc;
}
