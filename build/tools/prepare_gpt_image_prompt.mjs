#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {readJson, writeJson, safeName, timestamp} from "./lib/files.mjs";
import {assertTransparentRouteSupported, isTransparentImageArtifact, loadTransparentImagePolicy, transparentImageContract} from "./lib/image_artifacts.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";

const ROOT=process.cwd();
requireProductionReady(ROOT,"full");
const args=process.argv.slice(2);
const value=name=>{const i=args.indexOf(name);return i>=0&&args[i+1]!==undefined?args[i+1]:"";};
if(!value("--brief")) throw new Error("Usage: npm run image:prepare -- --brief build/image_brief.json");
const briefFile=path.resolve(ROOT,value("--brief"));
if(!fs.existsSync(briefFile)) throw new Error("Usage: npm run image:prepare -- --brief build/image_brief.json");
const brief=readJson(briefFile);
const required=["episode","beatId","scene","dateOrEra","location","factualConstraints","sourceNotes","intendedUse","priorMissEvidence"];
for(const key of required) if(!brief[key]||(Array.isArray(brief[key])&&!brief[key].length)) throw new Error(`Image brief missing ${key}`);
if(!Array.isArray(brief.factualConstraints)) throw new Error("Image brief factualConstraints must be an array of strings");
if(/\b(TBD|TODO|PLACEHOLDER)\b/i.test(JSON.stringify(brief))) throw new Error("Image brief contains unresolved placeholders");
if(!Array.isArray(brief.priorMissEvidence)||brief.priorMissEvidence.length<2) throw new Error("Generated reconstruction is last-resort: priorMissEvidence must record at least two completed relevant retrieval/designed-scene attempts");
const profile=readJson(path.join(ROOT,"build","config","generated_image_profile.json"));
const transparentPolicy=loadTransparentImagePolicy(ROOT);
const agent=process.env.PRODUCTION_AGENT||"unknown";
const route=value("--route")||(agent==="claude"?"ai33-api":agent==="codex"?"codex-in-house":"");
if(!profile.routes[route]) throw new Error("Image route is unresolved. Set PRODUCTION_AGENT=claude|codex or pass --route ai33-api|pollinations-api|codex-in-house.");
const transparent=isTransparentImageArtifact(brief);
if(transparent) assertTransparentRouteSupported(route,transparentPolicy);
for(const [index,evidence] of brief.priorMissEvidence.entries()) {
  if(!evidence||typeof evidence!=="object") throw new Error(`priorMissEvidence[${index}] must be an evidence object, not a claim string`);
  if(!evidence.provider||!["searched-zero-candidates","candidates-rejected","designed-scene-rejected"].includes(evidence.outcome)) throw new Error(`priorMissEvidence[${index}] requires provider and an audited outcome`);
  if(!evidence.evidenceFile||!fs.existsSync(path.resolve(ROOT,evidence.evidenceFile))) throw new Error(`priorMissEvidence[${index}] evidenceFile does not exist`);
}
if(new Set(brief.priorMissEvidence.map(item=>item.provider)).size<2) throw new Error("Generated reconstruction requires evidence from at least two distinct attempted routes");
// The house style and its prompt requirements live in generated_image_profile.json, not here: this
// tool used to hardcode a "photoreal documentary reconstruction ... no illustration" block that had
// already drifted from the profile it stamps into every packet (the profile's own style permits a
// designed explanatory illustration and mandates real branded packaging), and it made the tool
// unusable for any channel whose profile declares a different look. Fail closed if the profile is
// missing the fields -- an unstyled prompt is not a safe default.
const style=String(profile.style||"").trim();
const promptRequirements=Array.isArray(profile.promptRequirements)?profile.promptRequirements.filter(Boolean):[];
if(!style||!promptRequirements.length) throw new Error("generated_image_profile.json must declare style and a non-empty promptRequirements[]");
const target=transparent?(brief.target||transparentPolicy.defaultTarget||{}):(profile.target||{});
if(!target.aspectRatio||!(Number(target.width)>0)||!(Number(target.height)>0)) throw new Error("generated_image_profile.json target must declare aspectRatio, width, and height");
const transparentInstruction=transparent
  ? "Generate a reusable floating overlay/cutout with a real decoded transparent alpha channel. Do not draw a checkerboard, gray matte, white matte, border, or background color into the pixels; the background must be transparent in the delivered PNG/WebP bytes. Preserve fine subject edges and internal semi-transparent edges."
  : "";
const prompt=[
  `${brief.scene}.`,
  `Historical setting: ${brief.dateOrEra}, ${brief.location}.`,
  `Required factual constraints: ${brief.factualConstraints.join("; ")}.`,
  brief.requiredElements?.length?`Required visible elements: ${brief.requiredElements.join("; ")}.`:"",
  brief.camera?`Camera direction: ${brief.camera}.`:"",
  brief.weatherOrLighting?`Weather and lighting: ${brief.weatherOrLighting}.`:"",
  `House style: ${style}.`,
  promptRequirements.join(" "),
  transparentInstruction,
  (brief.prohibitedElements||[]).join(". "),
  transparent
    ? `Compose an isolated subject for a ${target.width}x${target.height} reusable overlay artifact at ${target.aspectRatio}.`
    : `Compose full-frame ${target.aspectRatio} at ${profile.quality||"high"} quality for a ${target.width}x${target.height} production master.`
].filter(Boolean).join(" ");
const packet={schemaVersion:1,modelFamily:profile.modelFamily,generationRoute:route,routeProvider:profile.routes[route].provider,quality:profile.quality,target,episode:brief.episode,beatId:brief.beatId,intendedUse:brief.intendedUse,sourceType:"ai-reconstruction",historicalConstraints:brief.factualConstraints,sourceNotes:brief.sourceNotes,priorMissEvidence:brief.priorMissEvidence,prompt,disclosure:profile.disclosure,preparedAt:timestamp(),preparedBy:agent,status:"ready-for-generation",...(transparent?{artifactType:"transparent-image",artifactContract:transparentImageContract({artifactType:"transparent-image"},transparentPolicy)}:{})};
const out=path.join(ROOT,"build","image_prompts",`${safeName(brief.episode)}_${safeName(brief.beatId)}.json`);
writeJson(out,packet);
fs.writeFileSync(out.replace(/\.json$/, ".txt"),`${prompt}\n`);
console.log(`Prompt packet: ${path.relative(ROOT,out)}`);
console.log(route==="codex-in-house"?"NEXT: Codex invokes the in-house GPT Image 2 generator with this packet, then runs image:register.":route==="pollinations-api"?"NEXT: run npm run image:generate:pollinations -- --packet <packet path>, then image:register.":"NEXT: run npm run image:generate:ai33 -- --packet <packet path>, then image:register.");
