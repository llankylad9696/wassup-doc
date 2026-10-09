import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {checkInstall, recordInstall, recordInstallReuse} from "./preship_install_identity.mjs";
import {readReuseLedger, summarizeReuseLedger} from "../../build/tools/lib/reuse_ledger.mjs";
import {assertFixtureEpisode} from "../../build/tools/lib/fixture_episode.mjs";

test("preship records install identity and reports suite hit rates without storing environment values", () => {
  assert.match(assertFixtureEpisode(`EP${9}02`), /^EP9\d{2}$/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "preship-ledger-"));
  try {
    fs.writeFileSync(path.join(root, "package-lock.json"), '{"lockfileVersion":3}\n');
    fs.mkdirSync(path.join(root, "node_modules"));
    fs.writeFileSync(path.join(root, "node_modules", ".package-lock.json"), '{"lockfileVersion":3}\n');
    const ledgerPath = path.join(root, "runtime", "reuse_ledger.jsonl");
    recordInstall({root, npmVersion: "10.0.0"});
    recordInstallReuse({root, npmVersion: "10.0.0", outcome: "ran", ledgerPath});
    assert.equal(checkInstall({root, npmVersion: "10.0.0"}).reusable, true);
    recordInstallReuse({root, npmVersion: "10.0.0", outcome: "hit", ledgerPath});
    const rows = readReuseLedger({ledgerPath});
    assert.deepEqual(rows.map(row => row.outcome), ["ran", "hit"]);
    assert.equal(summarizeReuseLedger(rows).steps["preship-install"].hitRate, 0.5);
    assert.doesNotMatch(fs.readFileSync(ledgerPath, "utf8"), /10\.0\.0/);
    fs.appendFileSync(path.join(root, "package-lock.json"), " ");
    assert.equal(checkInstall({root, npmVersion: "10.0.0"}).reusable, false);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("preship keeps dirty-tree/process checks and records affected/full suites", () => {
  const source = fs.readFileSync(new URL("./preship_check.sh", import.meta.url), "utf8");
  assert.match(source, /preship: refusing to run in the main checkout/);
  assert.match(source, /ledger_suite affected-tests/);
  assert.match(source, /ledger_suite full-hardening/);
  assert.match(source, /npm ci --no-audit --no-fund/);
});
