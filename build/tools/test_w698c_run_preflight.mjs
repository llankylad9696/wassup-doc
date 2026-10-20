#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {
  CHECK_IDS,
  checkProviderReceipts,
  evaluateCredentials,
  main,
  requiredCredentialNames,
} from "./run_preflight.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
fs.mkdirSync(path.join(root, "build", "runtime"), {recursive: true});
const tempRoot = fs.mkdtempSync(path.join(root, "build", "runtime", "w698c-preflight-test-"));
const pass = id => async () => ({status: "PASS", detail: `${id} fixture passed`});
const baseChecks = () => Object.fromEntries(CHECK_IDS.map(id => [id, pass(id)]));

function read(relative) {
  return JSON.parse(fs.readFileSync(path.join(root, relative), "utf8"));
}

function fixedCheckOrderAndFailClosedReport() {
  assert.deepEqual(CHECK_IDS, ["channel-project", "engine-release", "gate-integrity", "supervisor", "credentials", "providers", "storage", "inbox"]);
}

function credentialNamesAreValueOpaque(serialized, secretValue) {
  assert.doesNotMatch(serialized, new RegExp(secretValue));
}

try {
  fixedCheckOrderAndFailClosedReport();

  {
    const calls = [], lines = [], checks = Object.fromEntries(CHECK_IDS.map(id => [id, async () => {
      calls.push(id);
      return {status: "PASS", detail: `${id} fixture passed`};
    }]));
    const exitCode = await main(["--episode", "EP900"], {root: tempRoot, checks, writeLine: line => lines.push(line), requireContext: false});
    assert.equal(exitCode, 0, "all injected preflight checks pass");
    assert.deepEqual(calls, [...CHECK_IDS], "checks run in the declared sequence");
    const report = JSON.parse(fs.readFileSync(path.join(tempRoot, "build/runtime/preflight/EP900.json"), "utf8"));
    assert.equal(report.status, "PASS");
    assert.deepEqual(report.checks.map(row => [row.id, row.status]), CHECK_IDS.map(id => [id, "PASS"]));
    assert.equal(lines.length, CHECK_IDS.length + 1, "one output line is printed for each check and one summary line");
    assert.ok(lines[0].startsWith("channel-project\tPASS\t"));
    assert.ok(lines.at(-1).startsWith("preflight\tPASS\t"));
  }

  {
    const lines = [], checks = baseChecks();
    checks.providers = async () => ({status: "FAIL", detail: "wikimedia live receipt is stale"});
    const exitCode = await main(["--episode", "EP901"], {root: tempRoot, checks, writeLine: line => lines.push(line), requireContext: false});
    assert.equal(exitCode, 1, "any failed check returns one");
    assert.ok(lines.some(line => line.startsWith("providers\tFAIL\t")), "the failing check is named in output");
    const report = JSON.parse(fs.readFileSync(path.join(tempRoot, "build/runtime/preflight/EP901.json"), "utf8"));
    assert.equal(report.status, "FAIL");
    assert.equal(report.checks.find(row => row.id === "providers")?.status, "FAIL");
  }

  {
    const channelProfile = read("build/tools/fixtures/w358_real/build/intelligence/channel_profile.json");
    const approvedProfile = read("build/config/channel_profiles.json").profiles["titanic-works"];
    const routing = read("build/config/llm_routing.json");
    const providerRegistry = read("build/config/provider_registry.json");
    const doctorConfig = read("build/config/channel_doctor_checks.json");
    const names = requiredCredentialNames({channelProfile, approvedProfile, routing, providerRegistry, doctorConfig});
    assert.ok(names.includes("GEMINI_API_KEY"), "committed LLM route shape contributes its registered Gemini environment name");
    assert.ok(names.includes("WIKIMEDIA_ACCESS_TOKEN"), "committed required media provider shape contributes its environment name");
    const secretValue = "W698C_SENTINEL_CREDENTIAL_987654321";
    const env = Object.fromEntries(names.map(name => [name, secretValue]));
    const lines = [], checks = baseChecks();
    checks.credentials = async () => evaluateCredentials({requiredNames: names, env});
    const exitCode = await main(["--episode", "EP902"], {root: tempRoot, checks, writeLine: line => lines.push(line), requireContext: false});
    assert.equal(exitCode, 0, "credentials check passes when each required name is present");
    const file = path.join(tempRoot, "build/runtime/preflight/EP902.json");
    const serialized = `${lines.join("\n")}\n${fs.readFileSync(file, "utf8")}`;
    assert.ok(serialized.includes("GEMINI_API_KEY"), "credential result reports environment variable names");
    credentialNamesAreValueOpaque(serialized, secretValue);
  }

  {
    const receiptsDirectory = path.join(tempRoot, "receipts");
    fs.mkdirSync(receiptsDirectory, {recursive: true});
    fs.writeFileSync(path.join(receiptsDirectory, "wikimedia.live.receipt.json"), JSON.stringify({
      providerId: "wikimedia", probeType: "live", verdict: "PASS", recordedAt: "2020-01-01T00:00:00.000Z",
    }));
    let probeCalls = 0;
    const result = await checkProviderReceipts({
      providerIds: ["wikimedia"], receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z"), liveProbes: false,
      probeLive: async () => { probeCalls++; return null; },
    });
    assert.equal(result.status, "FAIL", "a stale live receipt fails without live probes");
    assert.match(result.detail, /wikimedia: live receipt is older than 24 hours/);
    assert.equal(probeCalls, 0, "stale receipts do not trigger network access unless --live-probes is enabled");
    const missingProviders = await checkProviderReceipts({providerIds: [], receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z")});
    assert.equal(missingProviders.status, "FAIL", "an empty resolved provider set fails closed");
  }

  process.stdout.write("W698c run preflight tests passed.\n");
} finally {
  fs.rmSync(tempRoot, {recursive: true, force: true});
}

{
  // A provider referenced only as one member of a multi-provider pool is optional; a direct route provider stays required.
  const {poolOnlyProviders, splitOptionalCredentialNames} = await import("./run_preflight.mjs");
  const routing = {tasks: {a: {provider: "gemini"}}, pool: {members: [{id: "x", provider: "codex-subscription"}, {id: "o", provider: "agent-space"}]}};
  assert.deepEqual([...poolOnlyProviders(routing)], ["codex-subscription", "agent-space"]);
  const registry = {providers: [{id: "gemini", keys: ["GEMINI_API_KEY"]}, {id: "agent-space", keys: ["AGENT_SPACE_API_KEY"]}]};
  const split = splitOptionalCredentialNames({names: ["AGENT_SPACE_API_KEY", "GEMINI_API_KEY"], routing, providerRegistry: registry});
  assert.deepEqual(split, {required: ["GEMINI_API_KEY"], optional: ["AGENT_SPACE_API_KEY"]});
  console.log("W698c pool-only credentials are optional: PASS");
}
