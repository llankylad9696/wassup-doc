import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {appendReuseLedgerRow, compareReuseComponents, enforceReuseRegression, readReuseLedger, reuseComponentDigests, reuseIdentitySha256, summarizeReuseLedger} from "./lib/reuse_ledger.mjs";

test("reuse ledger appends validated redacted rows and summarizes hits", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-ledger-")), ledgerPath = path.join(root, "ledger.jsonl");
  try {
    const componentDigests = reuseComponentDigests({source: "abc", command: ["node", "--test"]});
    const row = {step: "tests", unitId: "build/tools/test_x.mjs", identitySha256: reuseIdentitySha256(componentDigests), outcome: "ran", missReason: null, componentDigests};
    appendReuseLedgerRow({ledgerPath, row});
    appendReuseLedgerRow({ledgerPath, row: {...row, outcome: "hit"}});
    assert.equal(readReuseLedger({ledgerPath}).length, 2);
    assert.equal(summarizeReuseLedger(readReuseLedger({ledgerPath})).steps.tests.hitRate, 0.5);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("ledger refuses paths, secret shaped data, unknown outcomes, and malformed digests", () => {
  const base = {step: "tests", unitId: "one", identitySha256: "a".repeat(64), outcome: "hit", missReason: null, componentDigests: {source: "b".repeat(64)}};
  for (const row of [{...base, unitId: "C:\\private\\file"}, {...base, unitId: "api_key=abcdef1234567890"}, {...base, outcome: "unknown"}, {...base, componentDigests: {source: "plaintext"}}, {...base, outcome: "miss", missReason: "password=hunter2"}]) {
    assert.throws(() => appendReuseLedgerRow({ledgerPath: path.join(os.tmpdir(), "unused-ledger.jsonl"), row}));
  }
});

test("component drift names the changed component and volatile-only drift is a regression", () => {
  const old = {source: "a".repeat(64), command: "b".repeat(64)}, changed = {...old, source: "c".repeat(64)};
  assert.deepEqual(compareReuseComponents(old, changed), ["identity-changed:source"]);
  const row = {step: "suite", unitId: "fixture", outcome: "ran"};
  assert.throws(() => enforceReuseRegression({firstRun: [row], secondRun: [{...row, outcome: "miss", missReason: "temp"}], volatileOnlyDrift: true}), {code: "REUSE_REGRESSION"});
  assert.throws(() => enforceReuseRegression({firstRun: [row], secondRun: []}), {code: "REUSE_REGRESSION"});
});

test("test paths that name secrets are identifiers, secret values are refused (run 28)", async () => {
  const {validateReuseLedgerRow} = await import("./lib/reuse_ledger.mjs");
  const base = {step: "full-hardening", identitySha256: "a".repeat(64), outcome: "ran", missReason: null, componentDigests: {source: "b".repeat(64)}};
  for (const unitId of ["build/tools/test_secret_redaction_slugs.mjs", "build/tools/test_credentials_status.mjs", "build/tools/test_token_budget.mjs"]) assert.doesNotThrow(() => validateReuseLedgerRow({...base, unitId}));
  assert.throws(() => validateReuseLedgerRow({...base, unitId: "api_key=abcdef1234567890"}));
});

test("an append-only ledger is parsed incrementally; a rewrite or malformed tail is still read in full", () => {
  // 2026-10-22: every append and per-test read re-parsed the whole 105 MB ledger (~2 s per test in preship recording).
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-ledger-incremental-")), ledgerPath = path.join(root, "ledger.jsonl");
  const row = (unitId, outcome = "ran") => ({step: "selected-test", unitId, identitySha256: "a".repeat(64), outcome, missReason: outcome === "miss" ? "failed" : null, componentDigests: {source: "b".repeat(64)}});
  const originalRead = fs.readSync;
  let bytesRead = 0;
  fs.readSync = (...args) => { const count = originalRead(...args); bytesRead += count; return count; };
  try {
    for (let index = 0; index < 200; index++) appendReuseLedgerRow({ledgerPath, row: row(`build/tools/test_${index}.mjs`)});
    assert.equal(readReuseLedger({ledgerPath}).length, 200);
    const size = fs.statSync(ledgerPath).size;
    bytesRead = 0;
    const {previous} = appendReuseLedgerRow({ledgerPath, row: row("build/tools/test_7.mjs", "hit")});
    assert.equal(previous.unitId, "build/tools/test_7.mjs");
    assert.equal(readReuseLedger({ledgerPath}).at(-1).outcome, "hit");
    assert.ok(bytesRead < size / 2, `an append reads only fingerprints and new bytes (${bytesRead} of ${size})`);
    assert.throws(() => { readReuseLedger({ledgerPath})[0].outcome = "miss"; }, TypeError, "cached rows are shared, so they are frozen");
    // A rewrite (same inode, longer content) changes the fingerprinted prefix and is re-read in full.
    fs.writeFileSync(ledgerPath, `${JSON.stringify(row("build/tools/test_rewritten.mjs"))}\n`.repeat(300));
    assert.deepEqual([...new Set(readReuseLedger({ledgerPath}).map(value => value.unitId))], ["build/tools/test_rewritten.mjs"]);
    // An unterminated final line is parsed but not cached; a malformed one still fails closed.
    fs.appendFileSync(ledgerPath, JSON.stringify(row("build/tools/test_tail.mjs")));
    assert.equal(readReuseLedger({ledgerPath}).at(-1).unitId, "build/tools/test_tail.mjs");
    fs.appendFileSync(ledgerPath, "\n{broken");
    assert.throws(() => readReuseLedger({ledgerPath}), /malformed JSON/);
    // A real ledger holds >140k rows: caching them must not spread them as call arguments (stack overflow on the real file).
    fs.writeFileSync(ledgerPath, `${JSON.stringify(row("build/tools/test_large.mjs"))}\n`.repeat(150000));
    assert.equal(readReuseLedger({ledgerPath}).length, 150000);
  } finally { fs.readSync = originalRead; fs.rmSync(root, {recursive: true, force: true}); }
});

test("a ledger past its size bound keeps the last two rows per unit plus the recent window", async () => {
  const {compactReuseLedgerRows} = await import("./lib/reuse_ledger.mjs");
  const row = (unitId, identity) => ({step: "selected-test", unitId, identitySha256: identity.repeat(64), outcome: "ran", missReason: null, componentDigests: {source: "b".repeat(64)}});
  const rows = [row("a", "1"), row("b", "1"), row("a", "2"), row("a", "3"), row("c", "1"), row("a", "4")];
  assert.deepEqual(compactReuseLedgerRows(rows, 1).map(value => `${value.unitId}${value.identitySha256[0]}`), ["b1", "a3", "c1", "a4"]);
  assert.equal(compactReuseLedgerRows(rows, 10).length, rows.length, "rows inside the recent window are all kept");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-ledger-compact-")), ledgerPath = path.join(root, "ledger.jsonl");
  try {
    for (const value of rows) appendReuseLedgerRow({ledgerPath, row: value});
    const before = readReuseLedger({ledgerPath}).length;
    const {previous} = appendReuseLedgerRow({ledgerPath, row: row("a", "5"), compactBytes: 1, recentRows: 1});
    assert.equal(previous.identitySha256, "4".repeat(64));
    const after = readReuseLedger({ledgerPath});
    assert.equal(before, 6);
    assert.deepEqual(after.filter(value => value.unitId === "a").map(value => value.identitySha256[0]), ["4", "5"], "the audit still sees last and previous");
    assert.ok(after.some(value => value.unitId === "b") && after.some(value => value.unitId === "c"));
    assert.deepEqual(fs.readdirSync(root).sort(), ["ledger.jsonl"], "no temp or lock file is left behind");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
