#!/usr/bin/env node
import {pathToFileURL} from "node:url";
import {runAuthoring, printAuthoringPlan} from "./lib/author_episode.mjs";

function parseArgs(argv) {
  const values = {};
  let dryRun = false;
  for (let index = 0; index < argv.length; index++) {
    const flag = argv[index];
    if (flag === "--dry-run") { dryRun = true; continue; }
    if (!["--episode", "--channel", "--candidates", "--research", "--terms", "--slate", "--benchmark", "--competitors", "--from"].includes(flag)) throw new Error(`unknown argument ${flag}`);
    const value = argv[++index];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (values[flag]) throw new Error(`${flag} may be supplied only once`);
    values[flag] = value;
  }
  if (!values["--episode"] || !values["--channel"] || !values["--research"] || !values["--terms"]) {
    throw new Error("usage: node build/tools/author_episode.mjs --episode EP### --channel <slug> [--candidates f] [--slate f] --research d1,d2 --terms f [--benchmark f] [--competitors id1,id2] [--from A0n] [--dry-run]");
  }
  return {values, dryRun};
}

async function main(argv = process.argv.slice(2)) {
  const {values, dryRun} = parseArgs(argv);
  const result = await runAuthoring({
    root: process.cwd(),
    episode: values["--episode"],
    channel: values["--channel"],
    inputs: {
      candidates: values["--candidates"] || null,
      slate: values["--slate"] || null,
      research: values["--research"],
      terms: values["--terms"],
      benchmark: values["--benchmark"] || null,
      competitors: values["--competitors"] || [],
    },
    from: values["--from"] || null,
    dryRun,
  });
  if (dryRun) printAuthoringPlan(result);
  else process.stdout.write(`AUTHORING ${result.status.toUpperCase()}: ${result.episodeId}\n`);
  return result;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    process.stderr.write(`${String(error?.message || "authoring failed").replace(/[\r\n]+/g, " ").slice(0, 1000)}\n`);
    process.exitCode = Number.isInteger(error?.exitCode) ? error.exitCode : 1;
  });
}
