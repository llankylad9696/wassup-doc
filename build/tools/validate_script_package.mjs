#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {readJson} from "./lib/files.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {isAuthorizedBuild1QualificationSyntheticSources} from "./lib/build1_qualification_fixture_reasoning.mjs";

const ROOT=process.cwd();verifyGateIntegrity("validate_script_package.mjs");
const episode=String(process.argv[2]||"").toUpperCase();if(!/^EP\d{3}$/.test(episode)) throw new Error("Usage: npm.cmd run script:validate -- <EPxxx>");
const dir=path.join(ROOT,"scripts",episode);const required=["script.md","narration.txt","beats.json","sources.json","pronunciations.json"];
const errors=[];for(const name of required) if(!fs.existsSync(path.join(dir,name))) errors.push(`missing scripts/${episode}/${name}`);
if(errors.length) throw new Error(`SCRIPT PACKAGE FAIL:\n- ${errors.join("\n- ")}`);
// The angle-bracket arm used to be a bare `<[^>]+>`, i.e. ANY tag-like token -- so a script.md
// containing ordinary markdown/HTML (`<br>`, `<em>`, an autolinked `<https://example.com>`, an
// email in angle brackets) was rejected as "unresolved placeholder text" and the whole package was
// blocked over legitimate prose (2026-08-06). Match placeholder-shaped brackets only: exclude
// common inline HTML tags (opening or closing) and bracketed URLs/emails, keep everything else
// (`<insert the brand>`, `<NAME>`, `<EPxxx>`) failing as before.
const PLACEHOLDER_RE=/\[(?:PLACEHOLDER|Host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<(?!\/?(?:a|b|br|code|div|em|hr|i|img|li|ol|p|pre|span|strong|sub|sup|u|ul)\b)(?!https?:\/\/)(?!mailto:)(?![^>\r\n]*@)[^>\r\n]{2,60}>/i;
for(const name of required){const text=fs.readFileSync(path.join(dir,name),"utf8");if(PLACEHOLDER_RE.test(text)) errors.push(`${name} contains unresolved placeholder text`)}
const beats=readJson(path.join(dir,"beats.json")),sources=readJson(path.join(dir,"sources.json")),pronunciations=readJson(path.join(dir,"pronunciations.json"));
const syntheticQualificationSources=isAuthorizedBuild1QualificationSyntheticSources({root:ROOT,env:process.env,episode,sources});
if(!Array.isArray(beats.beats)||!beats.beats.length) errors.push("beats.json requires beats[]");
if(!Array.isArray(sources.sources)||!sources.sources.length) errors.push("sources.json requires sources[]");
// beats.beats / sources.sources may be present but the wrong shape (object, string, number) --
// `||[]` only guards absence, not wrong-type, and .map()/for-of on a non-array throws and aborts
// before the aggregated errors above are ever reported. Normalize to [] for any non-array shape;
// the isArray checks above already recorded the real error.
const beatsList=Array.isArray(beats.beats)?beats.beats:[];
const sourcesList=Array.isArray(sources.sources)?sources.sources:[];
const sourceIds=new Set(sourcesList.map(source=>source.id));const beatIds=new Set();
const seenSourceIds=new Set();
for(const beat of beatsList){if(!beat.id||beatIds.has(beat.id)) errors.push(`invalid/duplicate beat id ${beat.id}`);beatIds.add(beat.id);if(String(beat.narration||"").length<10) errors.push(`${beat.id}: narration too thin`);if(!Number.isFinite(beat.approxDurationSec)||beat.approxDurationSec<=0) errors.push(`${beat.id}: invalid approxDurationSec`);if(!Array.isArray(beat.visualAnchors)||beat.visualAnchors.length<2) errors.push(`${beat.id}: at least two concrete visualAnchors required`);if(!Array.isArray(beat.queryFamilies)||beat.queryFamilies.length<2) errors.push(`${beat.id}: at least two queryFamilies required`);if(!Array.isArray(beat.sourceIds)||!beat.sourceIds.length) errors.push(`${beat.id}: sourceIds missing`);for(const id of beat.sourceIds||[]) if(!sourceIds.has(id)) errors.push(`${beat.id}: unknown source ${id}`)}
for(const source of sourcesList){if(!source.id||!source.url||!source.title||!source.accessedAt) errors.push(`source ${source.id||"?"}: requires id,url,title,accessedAt`);if(syntheticQualificationSources){if(!String(source.url||"").startsWith(`fixture://build1-qualification/${episode.toLowerCase()}/`)||source.evidenceAuthority!=="synthetic-fixture-scenario-only") errors.push(`source ${source.id}: invalid synthetic qualification source`)}else if(!/^https?:\/\//i.test(source.url||"")) errors.push(`source ${source.id}: invalid URL`);if(source.id){if(seenSourceIds.has(source.id)) errors.push(`source ${source.id}: duplicate source id`);seenSourceIds.add(source.id);}}
if(!Array.isArray(pronunciations.entries)) errors.push("pronunciations.json requires entries[] (may be empty)");
if(errors.length) throw new Error(`SCRIPT PACKAGE FAIL:\n- ${errors.join("\n- ")}`);
console.log(`SCRIPT PACKAGE PASS: ${beats.beats.length} beats, ${sources.sources.length} sources, placeholder-free.`);
