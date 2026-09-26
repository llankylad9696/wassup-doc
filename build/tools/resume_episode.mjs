#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {readStageJournal,episodeFrom} from "./lib/stage_journal.mjs";
import {inspectGateIntegrity} from "./lib/gate_integrity.mjs";
import {commandFor,resolveRecovery,runRecoveryController,writeRecoveryFailureBundle} from "./lib/recovery_resolver.mjs";
const root=process.cwd(),episode=episodeFrom(root,process.argv.find(x=>/^EP\d{3}$/i.test(x))||"",process.env.EPISODE_ID||"");
if(!episode){console.log(JSON.stringify({status:"idle",episode:null,reason:"no production episode is declared"}));process.exit(0);}
const map=JSON.parse(fs.readFileSync(path.join(root,"production/EXECUTION_MAP.json"),"utf8")); let gateState=inspectGateIntegrity(root), recovery=resolveRecovery({root,episode,map,journal:readStageJournal(root),gateState});
const report=()=>console.log(JSON.stringify({episode,lastValidCompleted:recovery.lastValidCompleted,firstRequired:recovery.firstRequired,episodeEvidenceValid:recovery.episodeEvidenceValid,engineGateReady:recovery.engineGateReady,gateState,command:commandFor(map.stages.find(x=>x.id===recovery.firstRequired?.id),episode)},null,2));
if(process.argv.includes("--dry-run")){report();process.exit(0);}
const outcome=runRecoveryController({root,episode,map,getJournal:()=>readStageJournal(root),inspectGate:()=>inspectGateIntegrity(root),execute:({stage,command})=>{console.log(`AUTO-RESUME ${stage.id}: ${command}`);return spawnSync(process.platform==="win32"?"npm.cmd":"npm",["run",stage.script,"--",episode],{cwd:root,stdio:"inherit",env:process.env});}});
recovery=outcome.recovery;gateState=outcome.gateState;
if(outcome.outcome==="execution-failed"||outcome.outcome==="no-progress"){const journal=readStageJournal(root),bundle=writeRecoveryFailureBundle({root,episode,stage:outcome.stage,event:journal.history?.at(-1),map,journal,error:outcome.error||`exit ${outcome.result?.status||1}`,gateState});console.error(`resume stage failed closed: ${outcome.stage.id}; failure bundle: ${bundle}`);process.exit(outcome.outcome==="no-progress"?1:(outcome.result?.status||1));}
report();if(outcome.outcome!=="complete")console.log(`STOP: ${outcome.outcome==="gate-not-ready"?`engine gate not ready: ${gateState.reason}`:outcome.decision.reason}`);
