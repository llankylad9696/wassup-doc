#!/usr/bin/env node
// P04 smoke on real P03 rows through the production sourcing path (2026-10-12). The first live P04 runs failed one
// seam per ship (45-60 min each): credentials never reached adapters, a stale anchor rule, strict variant keys, rows=NaN,
// Commons length, zero-recall archive queries. Fixture tests passed throughout. Run before shipping any P04 change:
//   node plan/tools/p04_smoke.mjs --offline            every requirement x provider builds + resolves (engine contracts, seconds)
//   node plan/tools/p04_smoke.mjs --live [--n 3]       the production frontier on N real requirements (live providers, ~1 min)
// Engine code comes from this checkout; requirements (and, for --live, config + qualification) from the channel.
// Exit 1 when a provider cannot build, a live page fails for a reason other than NO_COVERAGE, or nothing is found.
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL, fileURLToPath} from "node:url";

const engine = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const args = process.argv.slice(2), flag = name => args.includes(name), value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const channel = path.resolve(engine, value("--channel", "../channels/titanic-works")), episode = value("--episode", "EP001");
const lib = file => import(pathToFileURL(path.join(engine, "build/tools/lib", file)).href);
const pointer = JSON.parse(fs.readFileSync(path.join(channel, "build/runtime/pipeline", episode, "current.json"), "utf8"));
const requirements = JSON.parse(fs.readFileSync(path.join(channel, "build/runtime/pipeline", episode, "runs", pointer.runId, "opportunities.json"), "utf8")).items;
let failed = false;

if (flag("--offline") || !flag("--live")) {
  const {buildQueryVariants} = await lib("query_builder.mjs"), {loadProviderContract} = await lib("provider_contracts.mjs"), {resolvePProviderRequest, selectPProviderRoutes} = await lib("p_provider_requests.mjs");
  const contracts = JSON.parse(fs.readFileSync(path.join(engine, "build/config/provider_contracts.json"), "utf8")).providers;
  const providers = Object.keys(contracts).filter(id => contracts[id]?.contract?.routeState === "QUALIFIED");
  for (const providerId of providers) {
    let contract; try { contract = loadProviderContract(engine, providerId); } catch (error) { console.log(`offline ${providerId} CONTRACT ${error.message.slice(0, 160)}`); failed = true; continue; }
    const errors = new Map(), queries = new Set(); let built = 0, routed = 0;
    for (const requirement of requirements) {
      // Only requirements the production route planner sends to this provider (adaptS12ProviderFrontier does the same).
      if (!selectPProviderRoutes({root: engine, requirement, qualifiedProviderIds: providers}).selected.some(row => row.providerId === providerId)) continue;
      routed++;
      try {
        for (const variant of buildQueryVariants({requirement, providerId, contract, protectedContext: requirement.inventoryQuery?.protectedContext})) {
          resolvePProviderRequest({root: engine, requirement, variant, contract, env: {}}); built++; queries.add(variant.query);
        }
      } catch (error) { const key = `${error.code || ""} ${error.message.slice(0, 140)}`; errors.set(key, (errors.get(key) || 0) + 1); }
    }
    // A family the provider cannot serve (e.g. no query builder) is not a P04 regression; a builder that throws per row is.
    const fatal = [...errors.keys()].filter(key => !/no query builder family/.test(key));
    console.log(`offline ${providerId.padEnd(18)} routed=${String(routed).padStart(4)} variants=${String(built).padStart(5)} distinct=${String(queries.size).padStart(4)}${fatal.length ? ` ERRORS ${JSON.stringify(Object.fromEntries(errors))}` : ""}`);
    if (fatal.length) failed = true;
  }
}

if (flag("--live")) {
  const {adaptS12ProviderFrontier} = await lib("p_media_adapters.mjs"), {openCheckpointStore} = await lib("checkpoint_store.mjs");
  const n = Number(value("--n", "3")), scratch = path.join(engine, ".tmp", "p04_smoke", String(Date.now())); // repo-local: never delete outside the repo
  fs.mkdirSync(scratch, {recursive: true});
  const started = Date.now();
  const result = await adaptS12ProviderFrontier({context: {root: channel, episode, runId: pointer.runId, checkpointStore: openCheckpointStore({root: scratch, runId: pointer.runId})}, requirements: requirements.slice(0, n)});
  const rows = result.frontier?.queryLedger || [], byProvider = new Map();
  for (const row of rows) { const entry = byProvider.get(row.providerId) || {completed: 0, noCoverage: 0, failed: new Map()}; if (row.status === "completed") entry.completed++; else for (const error of row.errors || []) { if (error.code === "NO_COVERAGE") entry.noCoverage++; else entry.failed.set(error.message, (entry.failed.get(error.message) || 0) + 1); } byProvider.set(row.providerId, entry); }
  for (const [providerId, entry] of byProvider) { console.log(`live    ${providerId.padEnd(18)} completed=${entry.completed} noCoverage=${entry.noCoverage}${entry.failed.size ? ` FAILED ${JSON.stringify(Object.fromEntries(entry.failed)).slice(0, 300)}` : ""}`); if (entry.failed.size) failed = true; }
  const candidates = result.frontier?.candidateRecords?.length || 0;
  console.log(`live    requirements=${n} pages=${rows.length} candidates=${candidates} eligible=${(result.eligibleProviderIds || []).join(",")} ${Math.round((Date.now() - started) / 1000)}s`);
  for (const row of result.skippedProviders || []) if (row.code) console.log(`live    skipped ${row.providerId} ${row.reason}`);
  if (!candidates) failed = true;
  fs.rmSync(scratch, {recursive: true, force: true});
}
console.log(failed ? "P04 SMOKE FAIL" : "P04 SMOKE PASS");
process.exit(failed ? 1 : 0);
