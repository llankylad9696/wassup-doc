#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {readJson, writeJson, safeName, timestamp} from "./lib/files.mjs";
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
const agent=process.env.PRODUCTION_AGENT||"unknown";
const route=value("--route")||(agent==="claude"?"ai33-api":agent==="codex"?"codex-in-house":"");
if(!profile.routes[route]) throw new Error("Image route is unresolved. Set PRODUCTION_AGENT=claude|codex or pass --route ai33-api|pollinations-api|codex-in-house.");
for(const [index,evidence] of brief.priorMissEvidence.entries()) {
  if(!evidence||typeof evidence!=="object") throw new Error(`priorMissEvidence[${index}] must be an evidence object, not a claim string`);
  if(!evidence.provider||!["searched-zero-candidates","candidates-rejected","designed-scene-rejected"].includes(evidence.outcome)) throw new Error(`priorMissEvidence[${index}] requires provider and an audited outcome`);
  if(!evidence.evidenceFile||!fs.existsSync(path.resolve(ROOT,evidence.evidenceFile))) throw new Error(`priorMissEvidence[${index}] evidenceFile does not exist`);
}
if(new Set(brief.priorMissEvidence.map(item=>item.provider)).size<2) throw new Error("Generated reconstruction requires evidence from at least two distinct attempted routes");
const realism=[
  "photoreal documentary reconstruction, candid observational photography, natural asymmetry and unposed body language",
  "physically coherent faces, hands, object geometry, shadows, reflections, scale, wear, and material texture",
  "plausible period camera lens and exposure, restrained depth of field, natural practical lighting, restrained color response",
  "lived-in detail and historically plausible imperfection; no glamour retouching"
];
const negatives=[
  "no glossy concept art, illustration, fantasy cinema grading, excessive haze, teal-orange look, plastic skin, perfect symmetry",
  "no floating objects, duplicated people, malformed hands, garbled writing, fake insignia, generic prop clutter, or anachronisms",
  "do not imitate a specific copyrighted photograph and do not render captions, labels, watermarks, or disclosure text"
];
const prompt=[
  `${brief.scene}.`,
  `Historical setting: ${brief.dateOrEra}, ${brief.location}.`,
  `Required factual constraints: ${brief.factualConstraints.join("; ")}.`,
  brief.requiredElements?.length?`Required visible elements: ${brief.requiredElements.join("; ")}.`:"",
  brief.camera?`Camera direction: ${brief.camera}.`:"",
  brief.weatherOrLighting?`Weather and lighting: ${brief.weatherOrLighting}.`:"",
  realism.join(". "),
  negatives.concat(brief.prohibitedElements||[]).join(". "),
  "Compose full-frame 16:9 at high quality for a 1920x1080 production master."
].filter(Boolean).join(" ");
const packet={schemaVersion:1,modelFamily:profile.modelFamily,generationRoute:route,routeProvider:profile.routes[route].provider,quality:profile.quality,target:profile.target,episode:brief.episode,beatId:brief.beatId,intendedUse:brief.intendedUse,sourceType:"ai-reconstruction",historicalConstraints:brief.factualConstraints,sourceNotes:brief.sourceNotes,priorMissEvidence:brief.priorMissEvidence,prompt,disclosure:profile.disclosure,preparedAt:timestamp(),preparedBy:agent,status:"ready-for-generation"};
const out=path.join(ROOT,"build","image_prompts",`${safeName(brief.episode)}_${safeName(brief.beatId)}.json`);
writeJson(out,packet);
fs.writeFileSync(out.replace(/\.json$/, ".txt"),`${prompt}\n`);
console.log(`Prompt packet: ${path.relative(ROOT,out)}`);
console.log(route==="codex-in-house"?"NEXT: Codex invokes the in-house GPT Image 2 generator with this packet, then runs image:register.":route==="pollinations-api"?"NEXT: run npm run image:generate:pollinations -- --packet <packet path>, then image:register.":"NEXT: run npm run image:generate:ai33 -- --packet <packet path>, then image:register.");
