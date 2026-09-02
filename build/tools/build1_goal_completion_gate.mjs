#!/usr/bin/env node
import path from "node:path";
import {fileURLToPath} from "node:url";
import {evaluateBuild1GoalCompletion} from "./lib/build1_goal_completion.mjs";

export {evaluateBuild1GoalCompletion} from "./lib/build1_goal_completion.mjs";

function main(){
  const result=evaluateBuild1GoalCompletion();
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
  if(!result.complete) process.exitCode=2;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) main();
