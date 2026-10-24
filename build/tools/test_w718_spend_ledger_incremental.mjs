#!/usr/bin/env node
// W718 (2026-10-24): episodeSpendTotal re-read and re-parsed the whole spend journal (40 MB, 25k rows on EP001) on every LLM
// call and re-parsed both pricing tables per historical row: 33% of P05 wall clock in a live CPU profile. The reader now parses
// only the appended tail and folds the episode total forward. It must give exactly the full-pass answer, see other processes'
// appends, detect a rewritten journal, keep refusing a partial trailing record, re-price after a pricing-table change, and stay
// O(appended rows) per call.
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath, pathToFileURL} from "node:url";

const clientPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "lib/llm_client.mjs");
const client = await import(pathToFileURL(clientPath).href);
let freshCount = 0;
const fresh = async () => import(`${pathToFileURL(clientPath).href}?fresh=${freshCount += 1}`);

const root = fs.mkdtempSync(path.join(os.tmpdir(), "w718-spend-"));
const analytics = path.join(root, "build", "analytics"), journal = path.join(analytics, "llm_spend.jsonl");
const config = path.join(root, "build", "config", "provider_capabilities.json");
fs.mkdirSync(analytics, {recursive: true});
fs.mkdirSync(path.dirname(config), {recursive: true});
const writePricing = rate => fs.writeFileSync(config, JSON.stringify({models: {acme: {"acme-1": {pricing: {inputCacheMiss: rate, inputCacheHit: rate / 10, output: rate * 4}}}}}));
writePricing(2);

let seq = 0;
const row = (episode, extra = {}) => ({at: new Date(0).toISOString(), task: "t", episode, provider: "acme", model: "acme-1",
  promptTokens: 1000 + (seq % 7), completionTokens: 50 + (seq++ % 13), cachedTokens: 10, costUsd: 0.001, ...extra});
const seed = [];
for (let i = 0; i < 20000; i += 1) seed.push(row(i % 3 ? "EP001" : "EP002", i % 5 === 0 ? {priced: true} : i % 11 === 0 ? {provider: "nobody", model: "x"} : {}));
fs.writeFileSync(journal, seed.map(entry => `${JSON.stringify(entry)}\n`).join(""));

const same = (a, b, label) => assert.deepEqual(a, b, `${label}: incremental total equals a full pass`);
same(client.episodeSpendTotal(root, "EP001"), (await fresh()).episodeSpendTotal(root, "EP001"), "initial");
assert.ok(client.episodeSpendTotal(root, "EP001").unpricedCalls > 0, "unpriced rows with usage stay visible");

// Own appends and another process's appends are both folded in.
for (let i = 0; i < 50; i += 1) client.appendSpendLedger(root, row("EP001"));
const child = spawnSync(process.execPath, ["--input-type=module", "-e",
  `import {appendSpendLedger} from ${JSON.stringify(pathToFileURL(clientPath).href)}; for (let i = 0; i < 30; i += 1) appendSpendLedger(process.argv[1], {episode: "EP001", provider: "acme", model: "acme-1", promptTokens: 500, completionTokens: 5, cachedTokens: 0, costUsd: 0});`,
  root], {encoding: "utf8"});
assert.equal(child.status, 0, child.stderr);
same(client.episodeSpendTotal(root, "EP001"), (await fresh()).episodeSpendTotal(root, "EP001"), "after own + foreign appends");
same(client.episodeSpendTotal(root, "EP002"), (await fresh()).episodeSpendTotal(root, "EP002"), "other episode");

// A rewritten journal (same length, different bytes before the parsed offset) is re-read in full.
const text = fs.readFileSync(journal, "utf8");
fs.writeFileSync(journal, text.replace(/"promptTokens":1000,/g, '"promptTokens":9000,'));
assert.equal(fs.statSync(journal).size, Buffer.byteLength(text), "rewrite keeps the byte length");
same(client.episodeSpendTotal(root, "EP001"), (await fresh()).episodeSpendTotal(root, "EP001"), "after rewrite");

// A partial trailing record still refuses, and the reader recovers once the record is complete.
fs.appendFileSync(journal, JSON.stringify(row("EP001")).slice(0, 40));
assert.throws(() => client.episodeSpendTotal(root, "EP001"), /partial trailing record/);
fs.writeFileSync(journal, `${fs.readFileSync(journal, "utf8").replace(/[^\n]*$/, "")}${JSON.stringify(row("EP001"))}\n`);
same(client.episodeSpendTotal(root, "EP001"), (await fresh()).episodeSpendTotal(root, "EP001"), "after partial record completed");

// A pricing-table change re-prices historical rows.
const before = client.episodeSpendTotal(root, "EP001").total;
writePricing(3);
const after = client.episodeSpendTotal(root, "EP001");
same(after, (await fresh()).episodeSpendTotal(root, "EP001"), "after pricing change");
assert.ok(after.total > before, "historical rows re-priced at the new rate");

// O(appended rows): 300 append+total cycles on a 20k-row journal. At EP001 size (25k rows, 40 MB) the full-pass reader took 2,793 ms per cycle, this one 6 ms.
const started = process.hrtime.bigint();
for (let i = 0; i < 300; i += 1) { client.appendSpendLedger(root, row("EP001")); client.episodeSpendTotal(root, "EP001"); }
const perCycleMs = Number(process.hrtime.bigint() - started) / 1e6 / 300;
assert.ok(perCycleMs < 50, `append + total stays cheap on a large journal (${perCycleMs.toFixed(2)} ms per cycle)`);
same(client.episodeSpendTotal(root, "EP001"), (await fresh()).episodeSpendTotal(root, "EP001"), "after timed cycles");

fs.rmSync(root, {recursive: true, force: true});
console.log(`test_w718_spend_ledger_incremental: PASS (${perCycleMs.toFixed(2)} ms per append+total on 20k rows)`);
