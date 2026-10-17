#!/usr/bin/env node
// Install answered P03 visual-plan requests (written by the contained rehearsal, plan/tools/rehearse_ep001_downstream.mjs) into the
// content-addressed plan cache. Each answer must give a valid VisualPlanV1 row for every requested shot; nothing partial is installed.
//   node plan/tools/p03_plan_requests.mjs status  <requestsDir>
//   node plan/tools/p03_plan_requests.mjs install <requestsDir> <cacheDir> [<cacheDir> ...]
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import {finalizeVisualPlan, visualPlanCacheEntry} from "../../build/tools/lib/p03_visual_plan.mjs";

export const ANSWERED_BY = "bridge-author (Opus 5.5, Claude desktop account)";

function answerRows(text) {
  const body = String(text).trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const value = JSON.parse(body);
  return Array.isArray(value?.shots) ? value.shots : null;
}

/** Validate one request/answer pair; returns {cacheName, body} or throws with the reason. */
export function validateAnswer(request, answerText) {
  if (request?.schemaVersion !== "P03PlanRequestV1") throw new Error("not a P03PlanRequestV1 request");
  const entry = visualPlanCacheEntry({replan: request.kind === "replan", payload: JSON.parse(request.userText)});
  if (entry.name !== request.cacheName || entry.identity !== request.identity) throw new Error(`${request.cacheName}: request identity does not match its payload`);
  const rows = answerRows(answerText);
  if (!rows) throw new Error(`${request.cacheName}: answer has no shots array`);
  const ids = new Set(request.shotIds);
  const extra = rows.filter(row => !ids.has(row?.shotId)).map(row => row?.shotId);
  if (extra.length) throw new Error(`${request.cacheName}: answer has rows for unrequested shots ${extra.join(",")}`);
  for (const shotId of request.shotIds) {
    const matches = rows.filter(row => row?.shotId === shotId);
    if (matches.length !== 1) throw new Error(`${request.cacheName}: shot ${shotId} needs exactly one row, got ${matches.length}`);
    if (!finalizeVisualPlan(matches[0])) throw new Error(`${request.cacheName}: shot ${shotId} is not a valid visual plan`);
  }
  return {cacheName: entry.name, body: {schemaVersion: request.cacheSchemaVersion, identity: entry.identity, shots: rows, answeredBy: ANSWERED_BY}};
}

function requests(dir) {
  return fs.readdirSync(dir).filter(name => name.endsWith(".request.json")).sort().map(name => {
    const stem = name.slice(0, -".request.json".length), answer = path.join(dir, `${stem}.answer.json`);
    return {stem, request: JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")), answer, prompt: path.join(dir, `${stem}.md`), answered: fs.existsSync(answer)};
  });
}

export function main(argv = process.argv.slice(2)) {
  const [command, dir, ...caches] = argv;
  if (!["status", "install"].includes(command) || !dir || (command === "install" && !caches.length)) { console.error("usage: status <requestsDir> | install <requestsDir> <cacheDir>..."); return 2; }
  const rows = requests(dir);
  if (command === "status") {
    for (const row of rows) console.log(`${row.answered ? "ANSWERED" : "PENDING "} ${row.request.kind} ${row.prompt}`);
    console.log(`total=${rows.length} answered=${rows.filter(row => row.answered).length}`);
    return 0;
  }
  const missing = rows.filter(row => !row.answered);
  if (missing.length) { console.error(`${missing.length} request(s) have no answer yet`); return 1; }
  const valid = rows.map(row => validateAnswer(row.request, fs.readFileSync(row.answer, "utf8")));
  let written = 0, kept = 0;
  for (const cache of caches) {
    fs.mkdirSync(cache, {recursive: true});
    for (const {cacheName, body} of valid) {
      const file = path.join(cache, cacheName);
      if (fs.existsSync(file)) { kept++; continue; }
      const temp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(body));
      fs.renameSync(temp, file);
      written++;
    }
  }
  console.log(`installed=${written} alreadyCached=${kept} requests=${valid.length} caches=${caches.length}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) process.exitCode = main();
