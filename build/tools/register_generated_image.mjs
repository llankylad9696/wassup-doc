#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import {readJson, writeJson, safeName, timestamp} from "./lib/files.mjs";
import {assertAlphaPreserved, assertTransparentRaster, isTransparentImageArtifact, loadTransparentImagePolicy, transparentImageContract, transparentManifestFields} from "./lib/image_artifacts.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {build1QualificationGeneratedMediaContext} from "./lib/build1_qualification_fixture_generated_media.mjs";

const ROOT=process.cwd();
requireProductionReady(ROOT,"full");
const args=process.argv.slice(2);
const value=name=>{const i=args.indexOf(name);return i>=0?args[i+1]:"";};
const input=path.resolve(ROOT,value("--file"));
const packetFile=path.resolve(ROOT,value("--packet"));
if(!value("--file")||!value("--packet")||!fs.existsSync(input)||!fs.existsSync(packetFile)) throw new Error("Usage: npm run image:register -- --file <generated image> --packet <prompt packet>");
const packet=readJson(packetFile), profile=readJson(path.join(ROOT,"build","config","generated_image_profile.json")), transparentPolicy=loadTransparentImagePolicy(ROOT);
if(packet.modelFamily!=="gpt-image-2"||packet.sourceType!=="ai-reconstruction"||!profile.routes[packet.generationRoute]) throw new Error("Only an approved GPT Image 2 route packet can register a documentary reconstruction");
const qualificationContext=build1QualificationGeneratedMediaContext({root:ROOT,env:process.env,episode:packet.episode});
if(packet.qualificationFixture===true&&!qualificationContext) throw new Error("Build-1 qualification fixture packet cannot register outside the exact no-egress seeded context");
if(qualificationContext&&packet.qualificationFixture!==true) throw new Error("Build-1 qualification registration requires the exact synthetic route marker");
const metadata=await sharp(input).metadata();
const width=metadata.width||0,height=metadata.height||0;
const transparentContract=isTransparentImageArtifact(packet)?transparentImageContract(packet,transparentPolicy):null;
if(!["png","jpeg","webp"].includes(metadata.format)) throw new Error(`Generated master must be a PNG, JPEG, or WebP raster; received ${metadata.format||"unknown"}`);
let alphaBefore=null;
if(transparentContract){
  if(!transparentContract.formats.includes(metadata.format)) throw new Error(`Transparent image artifact must be encoded as ${transparentContract.formats.join(" or ")}; received ${metadata.format||"unknown"}`);
  alphaBefore=await assertTransparentRaster(input,transparentContract);
} else {
  if(Math.max(width,height)<profile.target.minimumLongEdge) throw new Error(`Generated master is ${width}x${height}; production visibility policy requires long edge >= ${profile.target.minimumLongEdge}px`);
  if(Math.abs(width/height-16/9)>0.03) throw new Error(`Generated master is ${width}x${height}; expected 16:9 full frame`);
}
// Validate every packet field the manifest entry below depends on BEFORE the file copy (a side
// effect) runs -- otherwise a packet missing e.g. "prompt" copies the image, then throws while
// building the entry, leaving an orphaned, unregistered file in assets/generated/images with no
// manifest record and no indication it needs cleanup.
for(const field of ["episode","beatId","prompt","quality"]) if(typeof packet[field]!=="string"||!packet[field]) throw new Error(`packet is missing required field "${field}"`);
// sourceNotes may be authored as prose or as a list of notes (prepare_gpt_image_prompt.mjs accepts
// either); only emptiness is a defect.
if(!packet.sourceNotes||(Array.isArray(packet.sourceNotes)?!packet.sourceNotes.length:typeof packet.sourceNotes!=="string")) throw new Error(`packet is missing required field "sourceNotes"`);
// historicalConstraints/priorMissEvidence are the provenance the manifest entry carries forward
// (and the generated-review stage reads); an unvalidated packet wrote them as undefined, which
// JSON.stringify silently DROPS from the manifest entry -- an asset registered with no factual
// constraints and no last-resort evidence, indistinguishable from one that never needed them.
for(const field of ["historicalConstraints","priorMissEvidence"]) if(!Array.isArray(packet[field])||!packet[field].length) throw new Error(`packet field "${field}" must be a non-empty array`);
const outDir=path.join(ROOT,"assets","generated","images");fs.mkdirSync(outDir,{recursive:true});
const formatExt={jpeg:".jpg",png:".png",webp:".webp"};
const ext=formatExt[metadata.format]||path.extname(input)||`.${metadata.format||"png"}`;
const dest=path.join(outDir,`${safeName(packet.episode)}_${safeName(packet.beatId)}${ext}`);
fs.copyFileSync(input,dest);
let alphaAfter=null;
if(transparentContract){
  try {
    alphaAfter=await assertTransparentRaster(dest,transparentContract);
    assertAlphaPreserved(alphaBefore,alphaAfter);
  } catch(error){
    try { fs.rmSync(dest,{force:true}); } catch {}
    throw error;
  }
}
const manifestFile=path.join(ROOT,"assets","generated","generated_image_manifest.json");
const manifest=fs.existsSync(manifestFile)?readJson(manifestFile):{schemaVersion:1,assets:[]};
const entry={name:packet.manifestName||packet.beatId,episode:packet.episode,beatId:packet.beatId,file:path.relative(ROOT,dest),fileSha256:crypto.createHash("sha256").update(fs.readFileSync(dest)).digest("hex"),engine:"gpt-image-2",modelFamily:"gpt-image-2",provider:profile.routes[packet.generationRoute].provider,generationRoute:packet.generationRoute,quality:packet.quality,prompt:packet.prompt,width,height,sourceType:"ai-reconstruction",promptPacket:path.relative(ROOT,packetFile),promptPacketSha256:crypto.createHash("sha256").update(fs.readFileSync(packetFile)).digest("hex"),promptSha256:crypto.createHash("sha256").update(packet.prompt).digest("hex"),historicalConstraints:packet.historicalConstraints,sourceNotes:packet.sourceNotes,priorMissEvidence:packet.priorMissEvidence,disclosure:profile.disclosure.required?"Recreated with AI":null,disclosureDuration:profile.disclosure.required?"entire beat":null,status:"intake-pending-schema-v3-registration",registeredAt:timestamp(),registeredBy:process.env.PRODUCTION_AGENT||"unknown",...(alphaAfter?transparentManifestFields(alphaAfter,transparentContract):{})};
if(qualificationContext){entry.provider="build1-qualification-fixture";entry.qualificationFixture=true;entry.fixtureProvenance="deterministic-synthetic-qualification-raster";}
if(process.env.STAGE_RUN_ID) entry.producerRunId=String(process.env.STAGE_RUN_ID);
manifest.assets=manifest.assets.filter(asset=>!(asset.episode===entry.episode&&asset.beatId===entry.beatId));manifest.assets.push(entry);writeJson(manifestFile,manifest);
console.log(`REGISTERED ${path.relative(ROOT,dest)} ${width}x${height}`);
console.log("NEXT: bind this beat's build/media_plan.json item to this file (outcome generated-selected), then run media:generated-register and separate media:generated-review before media:census.");
