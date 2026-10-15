// W602: a route that opts into Google's recommended request format (ai.google.dev image-understanding, media-resolution,
// gemini-3 guides, 2026-10) sends its system prompt as systemInstruction, each image after its own label with a per-part
// media_resolution, the instruction after the media, structured JSON output and an explicit thinkingLevel. Routes without the
// opt-in keep the legacy body byte-for-byte.
import assert from "node:assert/strict";
import fs from "node:fs";
import {buildGeminiRequestBody} from "./lib/llm_client.mjs";

const media=[{mimeType:"image/jpeg",base64:"AAAA",label:"Candidate 1 (candidateId a; still image):"},{mimeType:"image/jpeg",base64:"BBBB",label:"Candidate 2 (candidateId b; still image):"}];
const schema={type:"object",properties:{verdicts:{type:"array"}},required:["verdicts"]};
const format={mediaResolution:"MEDIA_RESOLUTION_HIGH",thinkingLevel:"low"};

const body=buildGeminiRequestBody({models:["gemini-3.5-flash-lite"],userText:"Based on the candidate images above, judge.",media,systemText:"You are the visual editor.",googleRequestFormat:format,jsonMode:true,maxTokens:4000,responseJsonSchema:schema});
assert.deepEqual(body.systemInstruction,{parts:[{text:"You are the visual editor."}]},"the system prompt is sent, not dropped");
const parts=body.contents[0].parts;
assert.deepEqual(parts.map(part=>part.text?"text":"image"),["text","image","text","image","text"],"label, image, label, image, then the instruction");
assert.equal(parts[0].text,media[0].label);assert.equal(parts.at(-1).text,"Based on the candidate images above, judge.","the instruction comes after the media");
assert.deepEqual(parts[1].media_resolution,{level:"MEDIA_RESOLUTION_HIGH"},"per-part high resolution for image analysis");
assert.equal(body.generationConfig.responseMimeType,"application/json");assert.deepEqual(body.generationConfig.responseJsonSchema,schema);
assert.deepEqual(body.generationConfig.thinkingConfig,{thinkingLevel:"low"});
assert.equal(body.generationConfig.temperature,undefined,"default temperature (Google: keep 1.0 for Gemini 3)");

const legacy=buildGeminiRequestBody({models:["gemini-3.5-flash-lite"],userText:"review",media,systemText:"ignored on legacy routes",jsonMode:true,maxTokens:3000});
assert.equal(legacy.systemInstruction,undefined,"routes without the opt-in keep the legacy body");
assert.deepEqual(legacy.contents[0].parts.map(part=>part.text??part.inline_data.data),["review","AAAA","BBBB"]);
assert(legacy.contents[0].parts.every(part=>!part.media_resolution)&&!legacy.generationConfig.thinkingConfig);

assert.throws(()=>buildGeminiRequestBody({models:["gemma-4-31b-it"],userText:"x",media,googleRequestFormat:format}),error=>error.errorClass==="route-config-invalid","Gemma cannot take the Gemini 3 format: fail closed, never a silent legacy body");

const route=JSON.parse(fs.readFileSync(new URL("../config/llm_routing.json",import.meta.url),"utf8")).tasks["p05-gemini-judge"];
assert.equal(route.model,"gemini-3.5-flash-lite");assert.deepEqual(route.fallbackModels,[]);assert.equal(route.allowModelFallback,false);
assert.deepEqual(route.googleRequestFormat,{...format,thinkingLevel:"high"},"the P05 judge route uses the bake-off request format with thinking high (user 2026-10-15)");
assert.equal(route.maxTokens,48000,"the largest request that fits Google outputTokenLimit 65536 with the 35% admission headroom");
console.log("test_w602_gemini_request_format: PASS");
