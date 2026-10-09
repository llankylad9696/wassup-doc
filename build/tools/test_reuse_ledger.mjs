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
