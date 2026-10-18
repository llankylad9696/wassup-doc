import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {extractRouteSymbols} from "./lib/route_implementation_identity.mjs";
import {geminiPAudioImplementationHashes} from "./lib/gemini_p_audio_qualification.mjs";
import {geminiActualMediaImplementationHashes} from "./lib/gemini_actual_media_qualification.mjs";
import {lunaImageWatchthroughImplementationHashes} from "./lib/luna_image_watchthrough_qualification.mjs";

const sourceRoot=process.cwd();
const files=["build/tools/lib/gemini_p_audio_qualification.mjs","build/tools/lib/gemini_p_audio_audition.mjs","build/tools/lib/gemini_actual_media_qualification.mjs","build/tools/lib/gemini_actual_media_observer.mjs","build/tools/lib/llm_client.mjs","build/tools/lib/luna_image_watchthrough_qualification.mjs","build/tools/lib/codex_bounded_response.mjs","build/tools/lib/codex_text_client.mjs","build/tools/lib/p_codex_admission_services.mjs","build/tools/lib/p_luna_routes.mjs","build/tools/lib/p_actual_media_review.mjs","build/config/llm_routing.json"];
function withSources(fn){
  const parent=path.join(sourceRoot,"build","runtime");fs.mkdirSync(parent,{recursive:true});
  const root=fs.mkdtempSync(path.join(parent,"w526-identity-"));
  try{for(const relative of files){const target=path.join(root,relative);fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync(path.join(sourceRoot,relative),target);}fn(root);}finally{fs.rmSync(root,{recursive:true,force:true});}
}
function mutate(root,relative,oldText,newText){const file=path.join(root,relative),source=fs.readFileSync(file,"utf8");assert.ok(source.includes(oldText),`expected source marker in ${relative}`);fs.writeFileSync(file,source.replace(oldText,newText));}
const p09=root=>geminiPAudioImplementationHashes(root);
const p12=root=>geminiActualMediaImplementationHashes(root);
const image=root=>lunaImageWatchthroughImplementationHashes(root);

test("unrelated shared declaration leaves both route identities current",()=>withSources(root=>{
  const before=[p09(root),p12(root)];
  fs.appendFileSync(path.join(root,"build/tools/lib/llm_client.mjs"),"\nconst unrelatedW526Marker = 1;\nfunction unrelatedW526Helper(){ return unrelatedW526Marker; }\n");
  assert.deepEqual([p09(root),p12(root)],before);
  mutate(root,"build/tools/lib/llm_client.mjs","export function creativeAuthorTaskRoute(root, taskName) {","export function creativeAuthorTaskRoute(root, taskName) { /* unrelated edit */");
  assert.deepEqual([p09(root),p12(root)],before);
}));

test("P12 schema pin changes only P12 identity",()=>withSources(root=>{
  const before=[p09(root),p12(root)];
  // Flip the first hex digit of whatever pin is current, so the test survives legitimate pin updates.
  const pin=/const GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA_SHA256 = "([0-9a-f])/.exec(fs.readFileSync(path.join(root,"build/tools/lib/llm_client.mjs"),"utf8"));
  assert.ok(pin,"llm_client.mjs declares the actual-media response schema pin");
  mutate(root,"build/tools/lib/llm_client.mjs",pin[0],pin[0].slice(0,-1)+(pin[1]==="0"?"1":"0"));
  assert.deepEqual(p09(root),before[0]);
  assert.notDeepEqual(p12(root),before[1]);
}));

test("Gemini request builder changes stale both identities",()=>withSources(root=>{
  const before=[p09(root),p12(root)];
  mutate(root,"build/tools/lib/llm_client.mjs","export function geminiGenerationConfig({","export function geminiGenerationConfig /* changed */ ({");
  assert.notDeepEqual(p09(root),before[0]);assert.notDeepEqual(p12(root),before[1]);
}));

test("route response schema changes stale only their own identity",()=>withSources(root=>{
  const before=[p09(root),p12(root)];
  mutate(root,"build/tools/lib/gemini_p_audio_audition.mjs","export const GEMINI_P_AUDIO_RESPONSE_SCHEMAS=","export const GEMINI_P_AUDIO_RESPONSE_SCHEMAS /* changed */ =");
  assert.notDeepEqual(p09(root),before[0]);assert.deepEqual(p12(root),before[1]);
  const after=[p09(root),p12(root)];
  mutate(root,"build/tools/lib/gemini_actual_media_observer.mjs","export const GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA = {","export const GEMINI_ACTUAL_MEDIA_RESPONSE_SCHEMA /* changed */ = {");
  assert.deepEqual(p09(root),after[0]);assert.notDeepEqual(p12(root),after[1]);
}));

test("route prompt and task spec changes stale their own identity",()=>withSources(root=>{
  const before=[p09(root),p12(root)];
  mutate(root,"build/tools/lib/gemini_p_audio_qualification.mjs","Describe only the attached audible evidence","Describe only the attached recorded evidence");
  assert.notDeepEqual(p09(root),before[0]);assert.deepEqual(p12(root),before[1]);
  const after=[p09(root),p12(root)];
  mutate(root,"build/tools/lib/gemini_actual_media_qualification.mjs","qualification countTokens invocation cap reached","qualification countTokens call cap reached");// W648: the prompt now lives in the observer
  assert.deepEqual(p09(root),after[0]);assert.notDeepEqual(p12(root),after[1]);
  const prior=p12(root),config=path.join(root,"build/config/llm_routing.json"),routing=JSON.parse(fs.readFileSync(config,"utf8"));
  routing.tasks["gemini-actual-media-observer"].maxTokens-=1;fs.writeFileSync(config,JSON.stringify(routing));
  assert.notDeepEqual(p12(root),prior);
}));

test("Luna image identity excludes the separate P12 actual-media transport",()=>withSources(root=>{
  const before=image(root);
  mutate(root,"build/tools/lib/p_actual_media_review.mjs","function createNativePActualMediaReviewTransport({","function createNativePActualMediaReviewTransport /* unrelated */ ({");
  assert.deepEqual(image(root),before);
  mutate(root,"build/tools/lib/p_actual_media_review.mjs","const questions=audioQuestions(sample)","const questions=audioQuestions /* audio only */ (sample)");
  assert.deepEqual(image(root),before);
  mutate(root,"build/tools/lib/p_actual_media_review.mjs","function imagePrompt(sample){","function imagePrompt /* changed */ (sample){");
  assert.notDeepEqual(image(root),before);
}));

test("source extraction is deterministic across line endings and fails closed",()=>{
  const source="const prompt = { text: 'one' };\nfunction request(){ return prompt.text; }\nconst unrelated = 4;\n";
  assert.deepEqual(extractRouteSymbols(source,["request"]),extractRouteSymbols(source.replaceAll("\n","\r\n"),["request"]));
  assert.throws(()=>extractRouteSymbols(source,["missing"]),/missing route symbol/);
});

test("full Gemini route identities are stable across CRLF and LF",()=>withSources(root=>{
  const before=[p09(root),p12(root)];
  const file=path.join(root,"build/tools/lib/llm_client.mjs"),source=fs.readFileSync(file,"utf8");
  fs.writeFileSync(file,source.replace(/\r\n?/g,"\n"));
  assert.deepEqual([p09(root),p12(root)],before);
}));
