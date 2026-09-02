#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {
  HOSTED_ACCEPTANCE_RELATIVE,
  createHostedGateBundle,
  currentGitHead,
  importHostedExactHeadAcceptance,
  provisionHostedGateBaseline,
  stageHostedQualificationArtifact,
  verifyHostedExactHeadAcceptanceReceipt,
} from "./lib/hosted_exact_head_acceptance.mjs";
import {validatePhase1GoalReceipt} from "./lib/build1_goal_completion.mjs";

const value = (args, name) => { const index=args.indexOf(name); return index < 0 ? null : args[index + 1]; };
const phaseValidator = head => receipt => validatePhase1GoalReceipt(receipt, {head});

async function main(argv = process.argv.slice(2)) {
  const command = argv[0], root = process.cwd();
  if (command === "gate-export") {
    const episode=String(value(argv,"--episode")||"").toUpperCase();
    if (!episode) throw new Error("usage: hosted_exact_head_acceptance.mjs gate-export --episode EPxxx");
    const result=createHostedGateBundle({root,episode});
    process.stdout.write(`${JSON.stringify({schemaVersion:1,kind:"build1-hosted-gate-export-v1",episode:result.payload.episode,gitHead:result.payload.gitHead,bundle:result.bundle,bundleSha256:result.bundleSha256,characters:result.bundle.length},null,2)}\n`);
    return;
  }
  if (command === "gate-provision") {
    const episode=String(value(argv,"--episode")||"").toUpperCase();
    if (!episode) throw new Error("usage: hosted_exact_head_acceptance.mjs gate-provision --episode EPxxx");
    const result=provisionHostedGateBaseline({root,episode});
    process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
    return;
  }
  if (command === "stage") {
    const phase1File=value(argv,"--phase1"), outputDir=value(argv,"--output"), head=String(process.env.QUALIFICATION_HEAD||process.env.GITHUB_SHA||"").toLowerCase();
    if (!phase1File || !outputDir) throw new Error("usage: hosted_exact_head_acceptance.mjs stage --phase1 <receipt> --output <outside-repo-dir>");
    const result=stageHostedQualificationArtifact({root,phase1File,outputDir,phase1Validator:phaseValidator(head)});
    process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
    return;
  }
  if (command === "import") {
    const runId=value(argv,"--run-id");
    if (!runId) throw new Error("usage: hosted_exact_head_acceptance.mjs import --run-id <github-actions-run-id>");
    const head=currentGitHead(root);
    const result=await importHostedExactHeadAcceptance({root,runId,phase1Validator:phaseValidator(head)});
    process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
    return;
  }
  if (command === "verify") {
    const file=path.join(root,...HOSTED_ACCEPTANCE_RELATIVE.split("/"));
    if(!fs.existsSync(file)) throw new Error(`${HOSTED_ACCEPTANCE_RELATIVE} is missing; import a successful hosted run first`);
    const doc=JSON.parse(fs.readFileSync(file,"utf8"));
    const head=currentGitHead(root);
    const result=verifyHostedExactHeadAcceptanceReceipt(root,{doc,head,phase1Validator:phaseValidator(head)});
    process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
    if(!result.ok) process.exitCode=2;
    return;
  }
  throw new Error("usage: hosted_exact_head_acceptance.mjs gate-export|gate-provision|stage|import|verify ...");
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) main().catch(error=>{console.error(error.message||error);process.exitCode=1;});
