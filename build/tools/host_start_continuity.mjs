#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {verifyHostStartContinuity,writeHostStartAcceptance} from "./lib/host_start_continuity.mjs";

export function runHostStartContinuityCli(operation,{root=process.cwd()}={}){
  if(!new Set(["status","accept"]).has(operation)) throw new Error("usage: node build/tools/host_start_continuity.mjs status|accept");
  return operation==="accept"?writeHostStartAcceptance({root}):verifyHostStartContinuity({root});
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const result=runHostStartContinuityCli(process.argv[2]||"status");
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
  if(!result.ok) process.exitCode=2;
}
