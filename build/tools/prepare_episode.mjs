#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrityForMode } from "./lib/gate_integrity.mjs";
import { prepareEpisodeIntake } from "./lib/episode_intake.mjs";

verifyGateIntegrityForMode("prepare_episode.mjs");
const ROOT=process.cwd(),args=process.argv.slice(2);
const value=name=>{const i=args.indexOf(name),next=args[i+1];return i<0||next===undefined||next.startsWith("--")?"":next;};
const fail=(message,code=2)=>{console.error(`PREPARE FAILED: ${message}`);process.exit(code);};
function channelName(){const file=path.join(ROOT,"production","CHANNEL_PROFILE.md");let text="";try{text=fs.readFileSync(file,"utf8");}catch(error){fail(`cannot read production/CHANNEL_PROFILE.md for the channel name (${error.message})`);}const match=text.match(/^[-*]\s*Name:\s*(.+?)\s*$/m);if(!match)fail('production/CHANNEL_PROFILE.md has no "- Name: <channel>" line -- the intake record must record a real channel');return match[1];}
const episode=String(args.find(entry=>/^EP\d{3}$/i.test(entry))||"").toUpperCase(),audioInput=value("--audio"),scriptInput=value("--script"),sotInput=value("--sot"),structureInput=value("--structure"),transcriptInput=value("--transcript");
if(!episode||!audioInput||!scriptInput)fail('usage: npm.cmd run prepare:episode -- <EPxxx> --audio "C:\\path\\voice.mp3" --script "C:\\path\\script.md" [--sot "C:\\path\\sot.json"] [--replace] [--supervisor-job-id <id>]');
const audioSource=path.resolve(audioInput),scriptSource=path.resolve(scriptInput);
if(!fs.existsSync(audioSource)||!fs.statSync(audioSource).isFile())fail(`audio file not found: ${audioSource}`);
if(!fs.existsSync(scriptSource)||!fs.statSync(scriptSource).isFile())fail(`script file not found: ${scriptSource}`);
if(path.extname(audioSource).toLowerCase()!==".mp3")fail("audio must be a final MP3");
if(![".md",".txt"].includes(path.extname(scriptSource).toLowerCase()))fail("script must be Markdown (.md) or plain text (.txt)");
const sotSource=sotInput?path.resolve(sotInput):null;
if(sotSource&&(!fs.existsSync(sotSource)||!fs.statSync(sotSource).isFile()))fail(`SOT JSON file not found: ${sotSource}`);
const structureSource=structureInput?path.resolve(structureInput):null;
if(structureSource&&(!fs.existsSync(structureSource)||!fs.statSync(structureSource).isFile()))fail(`structure JSON file not found: ${structureSource}`);
const transcriptSource=transcriptInput?path.resolve(transcriptInput):null;
if(transcriptSource&&(!fs.existsSync(transcriptSource)||!fs.statSync(transcriptSource).isFile()))fail(`ASR transcript file not found: ${transcriptSource}`);
const jobId=value("--supervisor-job-id"),sourceAudio=value("--supervisor-source-audio"),sourceScript=value("--supervisor-source-script"),sourceSot=value("--supervisor-source-sot"),sourceStructure=value("--supervisor-source-structure"),sourceTranscript=value("--supervisor-source-transcript");
if(Boolean(jobId)||Boolean(sourceAudio)||Boolean(sourceScript)||Boolean(sourceSot)||Boolean(sourceStructure)||Boolean(sourceTranscript)){if(!jobId||!sourceAudio||!sourceScript)fail("supervisor intake context requires --supervisor-job-id, --supervisor-source-audio, and --supervisor-source-script");if(Boolean(sourceSot)!==Boolean(sotSource))fail("supervisor SOT intake requires both --sot and --supervisor-source-sot");if(Boolean(sourceStructure)!==Boolean(structureSource))fail("supervisor structure intake requires both --structure and --supervisor-source-structure");if(Boolean(sourceTranscript)!==Boolean(transcriptSource))fail("supervisor transcript intake requires both --transcript and --supervisor-source-transcript");}
try { const prepared=prepareEpisodeIntake({root:ROOT,episode,audioSource,scriptSource,sotSource,structureSource,transcriptSource,channel:channelName(),replace:args.includes("--replace"),supervisor:jobId?{jobId,sourceAudio,sourceScript,sourceSot,sourceStructure,sourceTranscript,revision:args.includes("--supervisor-revision")?true:false,revisionNumber:Number(value("--supervisor-revision-number")||0),engineIdentity:value("--engine-identity")||null}:null}); console.log(`${prepared.record.channel.toUpperCase()} INTAKE READY: ${episode}`);console.log(`audio  -> ${prepared.paths.audio}`);console.log(`script -> ${prepared.paths.script}`);console.log(`voice  -> ${prepared.paths.narration}`);if(prepared.record.inputs.sot)console.log(`SOT    -> ${prepared.paths.sot}`);if(prepared.record.inputs.structure)console.log(`structure -> ${prepared.paths.structure}`);console.log(`record -> ${prepared.paths.intake}`);console.log("\nNEXT: the persistent autopilot establishes its globally configured mode and preflight."); } catch(error) { fail(error.message); }
