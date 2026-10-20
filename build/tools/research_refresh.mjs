#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {inventory, refreshPlan, runRefresh} from "./lib/research_refresh.mjs";

function parseArgs(args) {
  const options = {research: [], dryRun: false};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--dry-run") { options.dryRun = true; continue; }
    if (!["--channel-name", "--niche", "--wanted", "--research", "--out"].includes(arg)) throw new Error(`unknown option ${arg}`);
    const value = args[++index];
    if (!value) throw new Error(`missing value for ${arg}`);
    if (arg === "--channel-name") options.channelName = value;
    else if (arg === "--niche") options.niche = value;
    else if (arg === "--wanted") options.wanted = JSON.parse(value);
    else if (arg === "--research") options.research = value.split(",").filter(Boolean);
    else options.out = value;
  }
  for (const key of ["channelName", "niche", "wanted", "out"]) if (options[key] === undefined) throw new Error(`required option is missing: --${key.replace(/[A-Z]/g, value => `-${value.toLowerCase()}`)}`);
  if (!Array.isArray(options.wanted)) throw new TypeError("--wanted must be a JSON array");
  return options;
}

function formatInput(input) {
  const text = JSON.stringify(input ?? null);
  return text.length > 100 ? `${text.slice(0, 97)}...` : text;
}

function printPlan(plan) {
  console.log("ACTION\tTOOL\tINPUT\tDETAIL");
  for (const row of plan.reuse) console.log(`reuse\t${row.tool}\t${formatInput(row.input)}\t${row.path}`);
  for (const row of plan.pull) console.log(`pull\t${row.tool}\t${formatInput(row.input)}\tplanned`);
  for (const row of plan.blockedByQuota) console.log(`blocked\t${row.tool}\t${formatInput(row.input)}\t${row.calls}/${row.limit} calls in ${row.windowHours}h`);
  console.log(`PLAN reuse=${plan.reuse.length} pull=${plan.pull.length} blockedByQuota=${plan.blockedByQuota.length}`);
}

async function main() {
  const root = process.cwd();
  const options = parseArgs(process.argv.slice(2));
  const policy = JSON.parse(fs.readFileSync(path.join(root, "build/config/research_mcp_policy.json"), "utf8"));
  const researchDirs = options.research.map(directory => path.resolve(root, directory));
  const outDir = path.resolve(root, options.out);
  const planned = refreshPlan({wanted: options.wanted, inventory: inventory({dirs: [...researchDirs, outDir]}), now: new Date(), policy});
  printPlan(planned);
  if (options.dryRun) {
    console.log(`RESULT reused=${planned.reuse.length} pulled=0 blockedByQuota=${planned.blockedByQuota.length} errors=0 dryRun=true`);
    return;
  }
  const result = await runRefresh({root, outDir, researchDirs, wanted: options.wanted, policy, channelName: options.channelName, niche: options.niche});
  console.log(`RESULT reused=${result.reused.length} pulled=${result.pulled.length} blockedByQuota=${result.blockedByQuota.length} errors=${result.errors.length}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    console.error(`research_refresh: ${error.message}`);
    process.exitCode = 1;
  });
}
