import path from "node:path";
import {fileURLToPath,pathToFileURL} from "node:url";
import {planQualificationMigrationRoot} from "../../build/tools/lib/provider_qualification_migration_root.mjs";

function parseArgs(argv){
  if(argv[0]!=="plan")throw new Error("usage: plan --engine-root <root> --target-root <root> --target-slug <slug> --episode <episode> --release-tag <tag> --output -");
  const values={};for(let i=1;i<argv.length;i+=2){const key=argv[i],value=argv[i+1];if(!["--engine-root","--target-root","--target-slug","--episode","--release-tag","--output"].includes(key)||typeof value!=="string"||value.startsWith("--")||Object.hasOwn(values,key))throw new Error("migration plan arguments are invalid");values[key]=value;}
  if(Object.keys(values).length!==6||values["--output"]!=="-")throw new Error("plan mode accepts only the exact read-only output route");return values;
}

export function main(argv=process.argv.slice(2),deps={}){
  const args=parseArgs(argv),match=args["--release-tag"].match(/^engine-release-([0-9a-f]{64})-([0-9a-f]{64})$/);if(!match)throw new Error("release tag name is invalid");
  const plan=(deps.planQualificationMigrationRoot||planQualificationMigrationRoot)({engineRoot:path.resolve(args["--engine-root"]),targetRoot:path.resolve(args["--target-root"]),targetSlug:args["--target-slug"],targetEpisode:args["--episode"],releaseTag:args["--release-tag"],engineTreeHash:deps.engineTreeHash||match[1],projectionDigest:deps.projectionDigest||match[2]});
  const output=JSON.stringify(plan.manifest,null,2);(deps.stdout||process.stdout).write(`${output}\n`);return plan.manifest;
}

if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url){
  try{main();}catch(error){console.error(`REFUSED: ${error.message}`);process.exitCode=1;}
}
