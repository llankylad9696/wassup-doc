import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,writePArtifact} from "./lib/p_stage_runtime.mjs";
import {convertRetainedScript,validateScriptPackage,writeScriptPackageAtomic} from "./lib/script_package.mjs";
import {scriptAuthoringIdentityStatus,scriptAuthoringPaths} from "./validate_script_package.mjs";
import {adaptS06ScriptPackage} from "./lib/p_retained_adapters.mjs";
import {validateSpokenText} from "./lib/spoken_text.mjs";
import {repairMojibake,repairJsonStrings} from "./lib/text_repair.mjs";

const read=(root,rel)=>repairJsonStrings(JSON.parse(fs.readFileSync(path.join(root,rel),"utf8")));
export async function produceP01(context){
  const paths=scriptAuthoringPaths({root:context.root,episode:context.episode}), identity=scriptAuthoringIdentityStatus({root:context.root,episode:context.episode,legacyOnly:true});if(!identity.current)throw new Error(`retained script authoring evidence is stale: ${identity.errors.join("; ")}`);
  const scriptDir=`scripts/${context.episode}/`,required=["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"],fileByName=Object.fromEntries([...paths.legacyInputs,...required.map(name=>scriptDir+name)].map(rel=>[path.basename(rel).toLowerCase(),rel]));
  for(const name of required)if(!fileByName[name])throw new Error(`required retained script input is not declared: ${name}`);
  const scriptText=repairMojibake(fs.readFileSync(path.join(context.root,fileByName["script.md"]),"utf8")),narrationText=repairMojibake(fs.readFileSync(path.join(context.root,fileByName["narration.txt"]),"utf8"));const spokenFindings=validateSpokenText(narrationText,{locale:"en-GB"});if(spokenFindings.length)throw new Error(`retained spoken narration contains numeric or invalid notation: ${spokenFindings.map(x=>x.token||x.type).join(",")}`);
  const beats=read(context.root,fileByName["beats.json"]),sources=read(context.root,fileByName["sources.json"]),pronunciations=read(context.root,fileByName["pronunciations.json"]),standards=read(context.root,fileByName["standards_preflight.json"]);if(standards.status!=="PASS")throw new Error("retained standards preflight is not PASS");const claimsPath=fileByName["claims.json"],claims=claimsPath?read(context.root,claimsPath):[];
  const authoring=await adaptS06ScriptPackage({context,retained:{scriptText,beats,claims,sources,pronunciations,paths,lunaClient:context.services?.lunaClient,opusClient:context.services?.opusClient}});
  const beatRows=Array.isArray(beats)?beats:beats?.beats;
  if(!Array.isArray(beatRows))throw Object.assign(new Error("retained beats must be an array"),{code:"SCHEMA_MISMATCH"});
  const beatIds=beatRows.map(row=>row?.id);if(beatIds.some(id=>typeof id!=="string"||!id.trim())||new Set(beatIds).size!==beatIds.length)throw Object.assign(new Error("retained beats contain duplicate or missing beat IDs"),{code:"SCHEMA_MISMATCH"});
  if(!Array.isArray(authoring.beatContext)||authoring.beatContext.length!==beatRows.length)throw Object.assign(new Error("P01 beatContext must map every retained beat exactly once"),{code:"SCHEMA_MISMATCH"});
  const contextByBeat=new Map();for(const row of authoring.beatContext){if(!row||typeof row.beatId!=="string"||!beatIds.includes(row.beatId)||contextByBeat.has(row.beatId))throw Object.assign(new Error("P01 beatContext contains a missing, unknown, or duplicate beat ID"),{code:"SCHEMA_MISMATCH"});contextByBeat.set(row.beatId,row);}
  const contextFields=["claimIds","entityIds","dateIds","placeIds","actionIds","sourceRefIds","negativeContextIds"];
  const contextualBeats={...(Array.isArray(beats)?{}:beats),beats:beatRows.map(beat=>{const extracted=contextByBeat.get(beat.id);if(!extracted)throw Object.assign(new Error(`P01 beatContext is missing ${beat.id}`),{code:"SCHEMA_MISMATCH"});const merged={...beat};for(const key of contextFields){const retained=key==="sourceRefIds"?(beat.sourceRefIds||beat.sourceIds):beat[key];if(Array.isArray(retained)&&retained.length){merged[key]=retained;continue;}const addition=extracted[key];if(addition?.status==="NOT_APPLICABLE"&&typeof addition.reason==="string"&&addition.reason.trim()) {merged[key]=[];continue;}if(!Array.isArray(addition))throw Object.assign(new Error(`P01 chapter context ${key} is missing`),{code:"SCHEMA_MISMATCH"});merged[key]=addition;}return merged;})};
  // The package carries the claims the script makes (beat claimIds). The retained research ledger also holds unverifiable
  // research questions with no source (EP001: 12 of 97, cited by no beat), which the final-claim source rule rightly refuses.
  const citedClaimIds=new Set(contextualBeats.beats.flatMap(beat=>Array.isArray(beat.claimIds)?beat.claimIds:[]));
  const scriptClaims=authoring.claims.filter(claim=>citedClaimIds.has(claim.claimId??claim.id));
  const pkg=convertRetainedScript({scriptText,beats:contextualBeats,chapters:authoring.extractionReceipt?.retainedGraph?.chapters,claims:scriptClaims,entities:authoring.entities,aliases:authoring.aliases,dates:authoring.dates,places:authoring.places,actions:authoring.actions,sourceRefs:authoring.sourceRefs,pronunciations:pronunciations.pronunciations||pronunciations.entries||pronunciations,negativeContext:authoring.negativeContext,standards});
  const valid=validateScriptPackage(pkg,{episodeId:context.episode,requireStandards:true});if(!valid.valid)throw new Error(`retained script package failed validation: ${valid.errors.slice(0,20).map(x=>`${x.code} ${x.path}: ${x.message}`).join("; ")}${valid.errors.length>20?`; +${valid.errors.length-20} more`:""}`);
  const outputPath=writeScriptPackageAtomic({root:context.root,episode:context.episode,package:pkg});const rel=path.relative(context.root,outputPath).replaceAll("\\","/");
  const p00=JSON.parse(fs.readFileSync(path.join(context.paths.receipts,"P00.json"),"utf8"));const boundaryHash=p00.outputs.find(x=>x.role==="retained-boundary")?.sha256;const inputSet=JSON.parse(fs.readFileSync(path.join(context.paths.run,"inputs.json"),"utf8"));const narrationHash=inputSet.files.find(x=>x.role==="audio")?.sha256;
  const validation={schemaVersion:"PScriptValidationV1",episodeId:context.episode,runId:context.runId,retainedBoundaryHash:boundaryHash,packageHash:`sha256:${crypto.createHash("sha256").update(fs.readFileSync(outputPath)).digest("hex")}`,proseHash:`sha256:${pkg.scriptHash}`,narrationHash,evidenceHashes:authoring.evidenceHashes,status:"PASS"};
  return {outputs:[{role:"script-package",relativePath:rel,payload:pkg,schema:"ScriptPackageV2"},{role:"script-context",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/script_context.json`,payload:authoring,schema:"RetainedScriptContextV1"},{role:"script-validation",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/script_validation.json`,payload:validation,schema:"PScriptValidationV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const r=await runPStage({stageId:"P01",argv,produce:produceP01});return r.status==="COMPLETE"?0:r.status==="DEFERRED"||r.status==="BACKOFF"?75:1;}
// No top-level await: libraries import helpers from stage entry files (p_stage_gates <- p03/p08/p09/p11, p_delivery_adapters <- p12/p13);
// a pending entry-module evaluation deadlocked any later dynamic import of those libraries (P03 exit 13, 2026-10-11).
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)main().then(code=>{process.exitCode=code;},error=>{console.error(error);process.exitCode=1;});
