#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {resolveInstalledHyperframesChrome} from "./lib/operator_ui_acceptance.mjs";
import {
  OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL,
  recordOperatorUiAdoption,
  validateOperatorUiAdoptionReceipt,
} from "./lib/operator_ui_adoption.mjs";

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "operator-ui-browser-resolver-"));
try {
  const name = process.platform === "win32" ? "chrome-headless-shell.exe" : "chrome-headless-shell";
  const old = path.join(temp, ".cache", "hyperframes", "chrome", "chrome-headless-shell", "win64-131.0.1.1", "chrome-headless-shell-win64", name);
  const fresh = path.join(temp, ".cache", "hyperframes", "chrome", "chrome-headless-shell", "win64-152.0.9.2", "chrome-headless-shell-win64", name);
  for (const file of [old, fresh]) { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, "chrome"); }
  assert.equal(resolveInstalledHyperframesChrome({home: temp, env: {}}).path, path.resolve(fresh), "resolver must use the newest already-installed HyperFrames browser without network");
} finally { fs.rmSync(temp, {recursive: true, force: true}); }

const source = fs.readFileSync(new URL("./lib/operator_ui_acceptance.mjs", import.meta.url), "utf8");
assert.match(source, /puppeteer-core/);
assert.match(source, /\.cache["'],\s*["']hyperframes["'],\s*["']chrome/);
assert.match(source, /page\.click\(["']#refresh["']\)/);
assert.match(source, /page\.click\(["']#adopt["']\)/);
assert.doesNotMatch(source, /page\.click\(["']#runOnce["']\)/, "acceptance harness must never click run-once");
assert.match(source, /setRequestInterception\(true\)/, "headless acceptance must prohibit non-loopback browser egress");

const invalid = {
  schemaVersion: 1, kind: "operator-ui-usable-end-state", status: "PASS", gitHead: "a".repeat(40), checks: [{status: "PASS"}], evidence: [],
  adoption: {protocol: "loopback-http-ui-v1", pageControlActivated: true, productionProven: false, snapshotSha256: "1".repeat(64), serverInstanceId: "operator-ui-test", observedAt: "2026-09-02T20:00:00.000Z"},
};
assert.equal(validateOperatorUiAdoptionReceipt({root: process.cwd(), receipt: invalid, head: invalid.gitHead}).ok, false, "manual/page-only PASS receipt without headless-browser protocol must be non-authoritative");
assert.throws(() => recordOperatorUiAdoption({root: process.cwd(), expectedSnapshotSha256: "1".repeat(64), serverInstanceId: "operator-ui-test", pageControlActivated: true, headlessAcceptance: {protocol: OPERATOR_UI_HEADLESS_ACCEPTANCE_PROTOCOL}}), /headless-browser acceptance evidence/, "recording cannot mint authoritative UI acceptance from a fake page acknowledgement");

console.log("test_operator_ui_acceptance: PASS (HyperFrames browser resolver, no-network headless protocol, refresh/adoption controls, manual-ack rejection)");
