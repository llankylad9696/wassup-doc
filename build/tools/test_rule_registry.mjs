#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {GATE_FILES_AUTO, GATE_FILES_HARDCODED} from "./lib/gate_integrity.mjs";
import {assertNoExternalPublication} from "./lib/external_action_guard.mjs";
import {writeJson} from "./lib/files.mjs";
import {redactPersistedSecrets,redactSecretText} from "./lib/secret_redaction.mjs";
import {validateAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {validateSpokenText} from "./lib/spoken_text.mjs";

const root = process.cwd();
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const registry = JSON.parse(read("build/config/rule_registry.json"));
const rules = registry.rules;
const ids = new Set();
assert.equal(registry.schemaVersion, 1, "rule registry schema version is explicit");
assert(Array.isArray(rules) && rules.length > 0, "rule registry must contain rules");

for (const rule of rules) {
  assert(rule && typeof rule === "object", "each rule must be an object");
  assert.match(rule.id || "", /^[a-z0-9][a-z0-9-]+$/, "rule ids are stable kebab-case identifiers");
  assert(!ids.has(rule.id), `duplicate rule id: ${rule.id}`);
  ids.add(rule.id);
  assert(typeof rule.statement === "string" && rule.statement.trim(), `${rule.id} needs a statement`);
  assert(typeof rule.source === "string" && rule.source.trim(), `${rule.id} needs a verbatim quote or source document`);
  for (const line of rule.source.split(/\r?\n/)) {
    const match = line.match(/^((?:AGENTS\.md|CLAUDE\.md|PRODUCTION_MASTER\.md|PRODUCTION_EXECUTION_BLUEPRINT\.md|SCRIPT_RESEARCH_CONTRACT\.md|docs\/[^:]+|build\/config\/[^:]+|build\/tools\/CLAUDE\.md|scripts\/CLAUDE\.md|videos\/CLAUDE\.md)): (.+)$/);
    if (match) assert(read(match[1]).includes(match[2]), `${rule.id} source quote no longer matches ${match[1]}`);
  }
  assert(["enforced", "partial", "missing"].includes(rule.status), `${rule.id} has an invalid status`);
  assert(Array.isArray(rule.enforcement) && rule.enforcement.length > 0, `${rule.id} has no enforcement entries`);
  for (const enforcement of rule.enforcement) {
    assert(["validator", "gate", "test", "guard"].includes(enforcement.kind), `${rule.id} has an invalid enforcement kind`);
    assert(typeof enforcement.file === "string" && enforcement.file.trim(), `${rule.id} has an enforcement file`);
    assert(typeof enforcement.symbol === "string" && enforcement.symbol.trim(), `${rule.id} has an enforcement symbol`);
    assert(!path.isAbsolute(enforcement.file), `${rule.id} uses a repository-relative file path`);
    const target = path.join(root, enforcement.file);
    assert(fs.existsSync(target) && fs.statSync(target).isFile(), `${rule.id} enforcement file is missing: ${enforcement.file}`);
    assert(read(enforcement.file).includes(enforcement.symbol), `${rule.id} symbol ${enforcement.symbol} is missing from ${enforcement.file}`);
  }
  assert(rule.enforcement.some(row => row.kind !== "test"), `${rule.id} needs a code enforcement point`);
  assert(rule.enforcement.some(row => row.kind === "test"), `${rule.id} needs a regression test`);
  assert.equal(rule.status, "enforced", `${rule.id} remains partial or missing after integration`);
}

const hardRuleLines = read("AGENTS.md").split(/\r?\n/).map(line => line.trim()).filter(line => /\bHARD RULE:/.test(line));
assert(hardRuleLines.length > 0, "AGENTS.md hard rules are detectable");
for (const line of hardRuleLines) {
  assert(rules.some(rule => rule.source.includes(line)), `AGENTS.md declares a HARD RULE missing from the registry: ${line}`);
}

function assertPolicyConfigIsRegistered(file) {
  const id = `config-policy-${path.basename(file, ".json").replaceAll("_", "-")}`;
  const rule = rules.find(candidate => candidate.id === id);
  assert(rule, `policy config ${file} has no registry rule`);
  assert(rule.source.includes(file), `${file} rule must cite its exact source file`);
  assert.equal(rule.configTier, "HARDCODED", `${file} is static policy data and must be HARDCODED`);
  assert(GATE_FILES_HARDCODED.includes(file), `${file} is not registered in the HARDCODED gate tier`);
}

function assertConfigTierCoverage() {
  const configDir = path.join(root, "build", "config");
  const configFiles = fs.readdirSync(configDir).filter(file => file.endsWith(".json")).map(file => `build/config/${file}`).sort();
  for (const file of configFiles) {
    const tiers = Number(GATE_FILES_HARDCODED.includes(file)) + Number(GATE_FILES_AUTO.includes(file));
    assert.equal(tiers, 1, `${file} must appear in exactly one gate-integrity tier`);
    const row = registry.configCoverage?.find(entry => entry.file === file);
    assert(row, `${file} is missing from rule-registry config coverage`);
    assert.equal(row.tier, GATE_FILES_HARDCODED.includes(file) ? "HARDCODED" : "AUTO", `${file} tier is stale in rule registry`);
    const stem = path.basename(file, ".json").replaceAll("_", "-").replaceAll(".", "-");
    const ruleId = /_policy\.json$/.test(file) ? `config-policy-${stem}` : `config-governance-${stem}`;
    assert(rules.some(rule => rule.id === ruleId), `${file} has no registry rule`);
  }
  for (const file of configFiles.filter(file => /_policy\.json$/.test(file))) assertPolicyConfigIsRegistered(file);
}
assertConfigTierCoverage();

function assertSourceCoverage() {
  const discoveredClaudes = [];
  const walk = (directory, relative = "") => {
    for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
      if (entry.isDirectory() && [".git", ".worktrees", "node_modules", ".tmp"].includes(entry.name)) continue;
      const child = path.join(directory, entry.name), childRelative = path.join(relative, entry.name).replaceAll("\\", "/");
      if (entry.isDirectory()) walk(child, childRelative);
      else if (entry.isFile() && entry.name === "CLAUDE.md") discoveredClaudes.push(childRelative);
    }
  };
  walk(root);
  const required = [
    "AGENTS.md", "CLAUDE.md", "PRODUCTION_MASTER.md", "PRODUCTION_EXECUTION_BLUEPRINT.md",
    "SCRIPT_RESEARCH_CONTRACT.md", "docs/CHANNEL_LAUNCH_PLAYBOOK.md", ...discoveredClaudes,
    ...fs.readdirSync(path.join(root, "docs")).filter(file => file.endsWith(".md")).map(file => `docs/${file}`),
  ];
  for (const relative of required) {
    assert(fs.existsSync(path.join(root, relative)), `audited source document is missing: ${relative}`);
    assert(registry.sourcesAudited.includes(relative), `${relative} is outside the recorded rule-collection scope`);
  }
}
assertSourceCoverage();

function noLocalMediaLibraryEnforcement() {
  const rule = rules.find(candidate => candidate.id === "no-local-media-library");
  assert(rule, "the no-local-media-library hard rule must be registered");
  assert.equal(rule.status, "enforced", "W124's completed implementation must be enforced");
  assert(rule.enforcement.some(row => row.file === "build/tools/media_library.mjs"), "media-library writes must enforce the persistence policy");
  assert(rule.enforcement.some(row => row.file === "build/tools/lib/episode_media_retention.mjs"), "episode media must be evicted at close");
}
noLocalMediaLibraryEnforcement();

function externalPublicationGuardCases() {
  assert.throws(() => assertNoExternalPublication("git.exe", ["push", "origin", "HEAD"]), /git push is not authorized/);
  assert.throws(() => assertNoExternalPublication("git.exe", ["-C", "repo", "push", "origin", "HEAD"]), /git push is not authorized/);
  assert.throws(() => assertNoExternalPublication("node.exe", ["youtube-upload.mjs"]), /publication is not authorized/);
  assert.throws(() => assertNoExternalPublication("curl.exe", ["-X", "POST", "https://www.googleapis.com/upload/youtube/v3/videos"]), /publication is not authorized/);
  assert.equal(assertNoExternalPublication("node.exe", ["build/tools/llm_client.mjs"]), true, "recorded model-review transmission follows its separate authorization gate");
}
externalPublicationGuardCases();

function secretRedactionCases() {
  const secret = "W125_PRIVATE_SECRET_VALUE_90210";
  const prior = process.env.W125_TEST_API_KEY;
  process.env.W125_TEST_API_KEY = secret;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "rule-registry-secrets-"));
  try {
    assert.equal(redactSecretText(`provider echoed ${secret}`), "provider echoed [REDACTED]");
    const output = path.join(temp, "safe.json");
    writeJson(output, {apiKey: secret, message: `provider echoed ${secret}`});
    const persisted = fs.readFileSync(output, "utf8");
    assert(!persisted.includes(secret), "JSON writers must not persist an environment secret");
    assert(persisted.includes("[REDACTED]"), "JSON secret redaction remains reviewable");
    const dotenvSecret = "W125_DOTENV_SECRET_667788";
    fs.writeFileSync(path.join(temp, ".env"), `PROVIDER_API_KEY=${dotenvSecret}\n`);
    assert.equal(redactSecretText(`provider echoed ${dotenvSecret}`, {root: temp}), "provider echoed [REDACTED]", "redaction includes credentials loaded from the approved dotenv pointer");
    assert.deepEqual(redactPersistedSecrets({error: `provider echoed ${dotenvSecret}`}, {root: temp}), {error: "provider echoed [REDACTED]"});
    const stageRunner = read("build/tools/stage_runner.mjs");
    assert(stageRunner.includes("forwardSafeOutput") && stageRunner.includes("redactSecretText"), "stage output and provider errors must be redacted before printing");
    const workOrders = read("build/tools/lib/work_orders.mjs");
    assert(workOrders.includes("redactSecretText(value)"), "durable work-order failure text must redact known environment secrets");
    const invocationLog = read("build/tools/lib/invocation_log.mjs");
    assert(invocationLog.includes("redactPersistedSecrets(metadata)"), "durable invocation metadata must redact secret values");
    assert(read("build/tools/lib/stage_journal.mjs").includes("redactPersistedSecrets(journal)"), "stage journal persistence must redact secret values");
    assert(read("build/tools/lib/build_delegation.mjs").includes("redactPersistedSecrets(value)"), "delegation persistence must redact secret values");
  } finally {
    if (prior === undefined) delete process.env.W125_TEST_API_KEY;
    else process.env.W125_TEST_API_KEY = prior;
    const resolved = path.resolve(temp), base = path.resolve(os.tmpdir()) + path.sep;
    if (!resolved.startsWith(base)) throw new Error(`refusing to remove secret test directory outside temp root: ${resolved}`);
    fs.rmSync(resolved, {recursive: true, force: true});
  }
}
secretRedactionCases();

function independentReviewSourceGuard() {
  const review = read("build/tools/verify_media_review.mjs");
  assert(review.includes("runId === sheet.producerRunId"), "media verification refuses producer self-review");
  assert(review.includes("selectionDoc.reviewerRunId === selectionDoc.candidateProducerRunId"), "selection drafting refuses producer self-review");
}
independentReviewSourceGuard();

function spokenNotationAndUserVoiceCases() {
  for (const notation of ["2026-09-27", "12 km", "18.5%", "£4.25"]) assert(validateSpokenText(notation).length > 0, `${notation} must fail spoken-text validation`);
  assert.deepEqual(validateSpokenText("twenty twenty-six, twelve kilometres, eighteen point five percent", {locale: "en-GB"}), []);
  const userVoice = {status: "locked", voiceId: "user-selected-id", selectionSource: "user", language: "en-GB"};
  assert.equal(validateAi33NarrationProfile(userVoice).ok, true);
  assert.equal(validateAi33NarrationProfile({...userVoice, language: "en-US"}).ok, false);
  assert.equal(validateAi33NarrationProfile({...userVoice, language: "en-UK"}).ok, false);
  assert.equal(validateAi33NarrationProfile({...userVoice, selectionSource: "automatic"}).ok, false);
}
spokenNotationAndUserVoiceCases();

console.log(`test_rule_registry: PASS (${rules.length} rules; ${hardRuleLines.length} AGENTS HARD RULE declarations; all config files tiered)`);
