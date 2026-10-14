#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {writeClearAuthorization} from "./lib/episode_clear_gate.mjs";
import {resolveEpisodeAuthority} from "./lib/episode_arbitration.mjs";

const args=process.argv.slice(2),episode=args[0],statementIndex=args.indexOf("--statement");
if(!/^EP\d{3}$/.test(episode||"")||statementIndex!==1||typeof args[2]!=="string"||args.length!==3){
  console.error('usage: npm run episode:clear -- EP### --statement "<verbatim user safe to clear statement>"');
  process.exit(2);
}
const root=process.cwd(),planRelative=`build/runtime/episode_clear/${episode}.preview.json`,planFile=path.resolve(root,planRelative);
const active=resolveEpisodeAuthority(root,{source:"stage"}).episode;
if(active&&active!==episode)throw new Error(`NOT_AUTHORIZED: ${active} is active; clear ${episode} before starting another episode`);
const read=relative=>{try{const file=path.resolve(root,relative),stat=fs.lstatSync(file);if(!stat.isFile()||stat.isSymbolicLink())throw new Error("unsafe metadata file");return JSON.parse(fs.readFileSync(file,"utf8"));}catch(error){throw Object.assign(new Error(`NOT_AUTHORIZED: current ${relative} is missing or invalid: ${error.message}`),{code:"NOT_AUTHORIZED"});}};
const completion=read("build/delivery_complete.json"),close=read("build/project_close.json");
if(completion.episode!==episode||completion.status!=="production-delivery-complete"||
   String(close.episodeId||close.episode||"").toUpperCase()!==episode||close.status!=="complete"||
   completion.final?.path!==`videos/${episode}/${episode}_FINAL.mp4`)
  throw new Error("NOT_AUTHORIZED: current delivery completion and project close do not bind this episode");
const run=extra=>spawnSync(process.execPath,[path.resolve(root,"build/tools/reset_episode.mjs"),episode,...extra],{cwd:root,encoding:"utf8",shell:false});
const preview=run(["--dry","--clear-authorized",`--json-plan=${planRelative}`]);
if(preview.status!==0){process.stderr.write(preview.stderr||preview.stdout||"preview failed\n");process.exit(preview.status||1);}
const plan=JSON.parse(fs.readFileSync(planFile,"utf8"));
console.log(JSON.stringify({episode,keep:plan.keptPaths,remove:plan.items},null,2));
fs.rmSync(planFile);
writeClearAuthorization({root,episode,statement:args[2]});
const clear=run(["--clear-authorized","--quiet"]);
if(clear.stdout)process.stdout.write(clear.stdout);
if(clear.stderr)process.stderr.write(clear.stderr);
process.exitCode=clear.status||0;
