#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE,verifyArchiveAtlasPortabilityAcceptance,writeArchiveAtlasPortabilityAcceptance} from "./lib/archive_atlas_portability_acceptance.mjs";
function argValue(args,name){const i=args.indexOf(name);return i>=0?args[i+1]:null;}
export function runArchiveAtlasAcceptanceCli(operation,{root=process.cwd(),args=[]}={}){
 if(operation==="accept")return writeArchiveAtlasPortabilityAcceptance({canonicalRoot:root,archiveWorkspace:argValue(args,"--workspace")});
 if(operation!=="verify")throw new Error("usage: archive_atlas_portability_acceptance.mjs accept --workspace <path> | verify");
 const file=path.join(root,...ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE.split("/"));if(!fs.existsSync(file))return{ok:false,failures:[`${ARCHIVE_ATLAS_ACCEPTANCE_RELATIVE} is missing`]};return verifyArchiveAtlasPortabilityAcceptance(root);
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){try{const r=runArchiveAtlasAcceptanceCli(process.argv[2]||"verify",{args:process.argv.slice(3)});process.stdout.write(`${JSON.stringify(r,null,2)}\n`);if(!r.ok)process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=2;}}