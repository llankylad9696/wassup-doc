#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {validateAi33NarrationProfile, requireAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {
  CHECK_IDS,
  checkProviderReceipts,
  doctorFailures,
  LEGACY_DOCTOR_CHECK,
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
    // The channel profile records the user voice choice as selectedBy:"user" (2026-09-24 bootstrap); every validator,
    // including the P12 mix one, accepts it (channel_doctor and mix_final_audio refused it before 2026-10-21).
    const legacy = {schemaVersion: 1, status: "locked", voiceId: "elevenlabs_csPujZH2YrfFvthjB8ed", language: "en-GB", selectedBy: "user", selectedAt: "2026-09-24"};
    assert.equal(validateAi33NarrationProfile(legacy).ok, true, "legacy selectedBy:user profile validates");
    assert.equal(requireAi33NarrationProfile(legacy).selectionSource, "user");
    assert.equal(validateAi33NarrationProfile({...legacy, selectedBy: "auto"}).ok, false, "a non-user selection is still refused");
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
    assert.match(result.detail, /wikimedia: live receipt is older than the validate-once window/);
    assert.equal(probeCalls, 0, "stale receipts do not trigger network access unless --live-probes is enabled");
    const missingProviders = await checkProviderReceipts({providerIds: [], receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z")});
    assert.equal(missingProviders.status, "FAIL", "an empty resolved provider set fails closed");
    // Within the 7-day validate-once window a receipt is current; an optional provider without one is excluded, not blocking.
    fs.writeFileSync(path.join(receiptsDirectory, "nasa.live.receipt.json"), JSON.stringify({providerId: "nasa", probeType: "live", verdict: "PASS", recordedAt: "2026-10-17T00:00:00.000Z"}));
    fs.writeFileSync(path.join(receiptsDirectory, "openverse.live.receipt.json"), JSON.stringify({providerId: "openverse", probeType: "live", verdict: "FAIL", recordedAt: "2026-10-19T00:00:00.000Z"}));
    const optional = await checkProviderReceipts({providerIds: ["nasa", "openverse"], receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z")});
    assert.equal(optional.status, "PASS", "an optional provider without a current PASS is excluded, not blocking");
    assert.ok(optional.detail.includes("excluded (no current PASS receipt): openverse: live receipt verdict is FAIL"), optional.detail);
    const required = await checkProviderReceipts({providerIds: ["nasa", "openverse"], requiredProviderIds: ["openverse"], receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z")});
    assert.equal(required.status, "FAIL", "a required provider without a current PASS blocks");
    const noVideo = await checkProviderReceipts({providerIds: ["nasa", "openverse"], classProviders: {image: ["nasa", "openverse"], video: ["openverse"]}, receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z")});
    assert.equal(noVideo.status, "FAIL", "a required media class with no qualified provider blocks");
    assert.ok(noVideo.detail.includes("no qualified video provider"), noVideo.detail);
    const covered = await checkProviderReceipts({providerIds: ["nasa", "openverse"], classProviders: {image: ["nasa"], video: ["nasa"]}, receiptsDirectory, now: new Date("2026-10-20T00:00:00.000Z")});
    assert.equal(covered.status, "PASS", "covered media classes pass with an excluded optional provider");
  }

  {
    // Real channel_doctor report shape (2026-10-21): S-era stage-registry checks are not applicable; any other failure counts.
    const report = {stages: [{id: "P00", checks: [{id: "P00-checks", status: "FAIL"}, {id: "stage-check-registry", status: "FAIL"}, {id: "narration-profile", status: "PASS"}]},
      {id: "P01", checks: [{id: "P01-checks", status: "FAIL"}, {id: "credentials", status: "FAIL"}]}]};
    assert.deepEqual(doctorFailures(report), ["P01:credentials"], "only non-legacy doctor failures count");
    assert.ok(LEGACY_DOCTOR_CHECK.test("P13-checks") && !LEGACY_DOCTOR_CHECK.test("Pdd-checks"));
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
