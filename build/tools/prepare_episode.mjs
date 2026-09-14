#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { verifyGateIntegrityForMode } from "./lib/gate_integrity.mjs";
import { prepareEpisodeIntake } from "./lib/episode_intake.mjs";

verifyGateIntegrityForMode("prepare_grocery_episode.mjs");
const ROOT=process.cwd(),args=process.argv.slice(2);
const value=name=>{const i=args.indexOf(name),next=args[i+1];return i<0||next===undefined||next.startsWith("--")?"":next;};
const fail=(message,code=2)=>{console.error(`PREPARE FAILED: ${message}`);process.exit(code);};
function channelProfile(){const relative="production/CHANNEL_PROFILE.md",file=path.join(ROOT,relative);let bytes;try{bytes=fs.readFileSync(file);}catch(error){fail(`cannot read ${relative} for the channel identity (${error.message})`);}const text=bytes.toString("utf8"),match=text.match(/^[-*]\s*Name:\s*(.+?)\s*$/m);if(!match)fail(`${relative} has no "- Name: <channel>" line -- the intake record must record a real channel`);return {channel:match[1],profile:{path:relative,sha256:crypto.createHash("sha256").update(bytes).digest("hex"),channel:match[1]}};}
const episode=String(args.find(entry=>/^EP\d{3}$/i.test(entry))||"").toUpperCase(),audioInput=value("--audio"),scriptInput=value("--script");
if(!episode||!audioInput||!scriptInput)fail('usage: npm.cmd run prepare:episode -- <EPxxx> --audio "C:\\path\\voice.mp3" --script "C:\\path\\script.md" [--replace] [--quarantine-unbound-audio] [--supervisor-job-id <id>]');
const audioSource=path.resolve(audioInput),scriptSource=path.resolve(scriptInput);
if(!fs.existsSync(audioSource)||!fs.statSync(audioSource).isFile())fail(`audio file not found: ${audioSource}`);
if(!fs.existsSync(scriptSource)||!fs.statSync(scriptSource).isFile())fail(`script file not found: ${scriptSource}`);
if(path.extname(audioSource).toLowerCase()!==".mp3")fail("audio must be a final MP3");
if(![".md",".txt"].includes(path.extname(scriptSource).toLowerCase()))fail("script must be Markdown (.md) or plain text (.txt)");
const jobId=value("--supervisor-job-id"),sourceAudio=value("--supervisor-source-audio"),sourceScript=value("--supervisor-source-script");
if(Boolean(jobId)||Boolean(sourceAudio)||Boolean(sourceScript)){if(!jobId||!sourceAudio||!sourceScript)fail("supervisor intake context requires --supervisor-job-id, --supervisor-source-audio, and --supervisor-source-script");}
try { const identity=channelProfile(),prepared=prepareEpisodeIntake({root:ROOT,episode,audioSource,scriptSource,channel:identity.channel,profile:identity.profile,replace:args.includes("--replace"),quarantineUnbound:args.includes("--quarantine-unbound-audio")||args.includes("--quarantine-unbound-input"),supervisor:jobId?{jobId,sourceAudio,sourceScript,engineIdentity:value("--engine-identity")||null}:null}); console.log(`${prepared.record.channel.toUpperCase()} INTAKE READY: ${episode}`);console.log(`audio  -> ${prepared.paths.audio}`);console.log(`script -> ${prepared.paths.script}`);console.log(`voice  -> ${prepared.paths.narration}`);console.log(`record -> ${prepared.paths.intake}`);if(prepared.quarantine)console.log(`quarantine -> ${prepared.quarantine.archivePath} (evidence ${prepared.quarantine.evidencePath})`);console.log("\nNEXT: the persistent autopilot continues from the verified S04 intake boundary."); } catch(error) { fail(error.message); }
