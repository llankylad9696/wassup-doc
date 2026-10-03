import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {pathToFileURL} from "node:url";
import {runPStage,writePArtifact} from "./lib/p_stage_runtime.mjs";
import {convertRetainedScript,validateScriptPackage,writeScriptPackageAtomic} from "./lib/script_package.mjs";
import {scriptAuthoringIdentityStatus,scriptAuthoringPaths} from "./validate_script_package.mjs";
import {adaptS06ScriptPackage} from "./lib/p_retained_adapters.mjs";
import {validateSpokenText} from "./lib/spoken_text.mjs";

const read=(root,rel)=>JSON.parse(fs.readFileSync(path.join(root,rel),"utf8"));
export async function produceP01(context){
  const paths=scriptAuthoringPaths({root:context.root,episode:context.episode}), identity=scriptAuthoringIdentityStatus({root:context.root,episode:context.episode});if(!identity.current)throw new Error(`retained script authoring evidence is stale: ${identity.errors.join("; ")}`);
  const scriptDir=`scripts/${context.episode}/`,required=["script.md","narration.txt","beats.json","sources.json","pronunciations.json","authoring_manifest.json","standards_preflight.json"],fileByName=Object.fromEntries([...paths.inputs,...required.map(name=>scriptDir+name)].map(rel=>[path.basename(rel).toLowerCase(),rel]));
  for(const name of required)if(!fileByName[name])throw new Error(`required retained script input is not declared: ${name}`);
  const scriptText=fs.readFileSync(path.join(context.root,fileByName["script.md"]),"utf8"),narrationText=fs.readFileSync(path.join(context.root,fileByName["narration.txt"]),"utf8");const spokenFindings=validateSpokenText(narrationText,{locale:"en-GB"});if(spokenFindings.length)throw new Error(`retained spoken narration contains numeric or invalid notation: ${spokenFindings.map(x=>x.token||x.type).join(",")}`);
  const beats=read(context.root,fileByName["beats.json"]),sources=read(context.root,fileByName["sources.json"]),pronunciations=read(context.root,fileByName["pronunciations.json"]),standards=read(context.root,fileByName["standards_preflight.json"]);if(standards.status!=="PASS")throw new Error("retained standards preflight is not PASS");const claimsPath=fileByName["claims.json"],claims=claimsPath?read(context.root,claimsPath):[];
  const authoring=await adaptS06ScriptPackage({context,retained:{scriptText,beats,claims,sources,pronunciations,paths}});
  const pkg=convertRetainedScript({scriptText,beats,claims:authoring.claims,entities:authoring.entities,aliases:authoring.aliases,dates:authoring.dates,places:authoring.places,actions:authoring.actions,sourceRefs:authoring.sourceRefs,pronunciations:pronunciations.pronunciations||pronunciations.entries||pronunciations,negativeContext:authoring.negativeContext,standards});
  const valid=validateScriptPackage(pkg,{episodeId:context.episode});if(!valid.valid)throw new Error(`retained script package failed validation: ${valid.errors.map(x=>x.code).join(",")}`);
  const outputPath=writeScriptPackageAtomic({root:context.root,episode:context.episode,package:pkg});const rel=path.relative(context.root,outputPath).replaceAll("\\","/");
  const p00=JSON.parse(fs.readFileSync(path.join(context.paths.receipts,"P00.json"),"utf8"));const boundaryHash=p00.outputs.find(x=>x.role==="retained-boundary")?.sha256;const inputSet=JSON.parse(fs.readFileSync(path.join(context.paths.run,"inputs.json"),"utf8"));const narrationHash=inputSet.files.find(x=>x.role==="audio")?.sha256;
  const validation={schemaVersion:"PScriptValidationV1",episodeId:context.episode,runId:context.runId,retainedBoundaryHash:boundaryHash,packageHash:`sha256:${crypto.createHash("sha256").update(fs.readFileSync(outputPath)).digest("hex")}`,proseHash:`sha256:${pkg.scriptHash}`,narrationHash,evidenceHashes:authoring.evidenceHashes,status:"PASS"};
  return {outputs:[{role:"script-package",relativePath:rel,payload:pkg,schema:"ScriptPackageV2"},{role:"script-context",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/script_context.json`,payload:authoring,schema:"RetainedScriptContextV1"},{role:"script-validation",relativePath:`build/runtime/pipeline/${context.episode}/runs/${context.runId}/script_validation.json`,payload:validation,schema:"PScriptValidationV1"}],workUnits:[]};
}
export async function main(argv=process.argv.slice(2)){const r=await runPStage({stageId:"P01",argv,produce:produceP01});return r.status==="COMPLETE"?0:r.status==="DEFERRED"||r.status==="BACKOFF"?75:1;}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href)process.exitCode=await main();
