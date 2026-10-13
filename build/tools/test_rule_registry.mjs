#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {GATE_FILES_AUTO, GATE_FILES_HARDCODED} from "./lib/gate_integrity.mjs";
import {assertNoExternalPublication} from "./lib/external_action_guard.mjs";
import {writeJson} from "./lib/files.mjs";
import {redactPersistedSecrets,redactSecretText} from "./lib/secret_redaction.mjs";
import {validateAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {validateSpokenText} from "./lib/spoken_text.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";
import {runEngineOnly} from "./lib/director_tooling.mjs";

const root = process.cwd();
const read = relative => fs.readFileSync(path.join(root, relative), "utf8");
const registry = JSON.parse(read("build/config/rule_registry.json"));
const rules = registry.rules;
const ids = new Set();
// Director-rule rows (W546) name tests under plan/tools, which exists only in the engine checkout.
const testDirs = ["build/tools/", "engine/tests/"];
runEngineOnly(root, "director rule rows may name director tooling tests", () => {
  testDirs.push("plan/tools/");
});
assert.equal(registry.schemaVersion, 2, "rule registry schema version is explicit");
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
  for (const entry of rule.enforcement.filter(row => row.kind === "test")) {
    assert(testDirs.some(dir => entry.file.startsWith(dir)), `${rule.id} test is outside a test directory`);
    assert(typeof entry.assertion === "string" && entry.assertion.trim().length >= 12, `${rule.id} needs a concrete assertion locator`);
    const source = read(entry.file);
    const lines = source.split(/\r?\n/);
    const assertionIndex = lines.findIndex(line => line.includes(entry.assertion));
    const assertionContext = assertionIndex < 0 ? "" : lines.slice(Math.max(0, assertionIndex - 3), assertionIndex + 1).join("\n");
    assert(/\bassert(?:\.|\()|\btest\(/.test(assertionContext), `${rule.id} assertion locator does not identify an assertion in ${entry.file}: ${entry.assertion}`);
  }
  assert.equal(rule.status, "enforced", `${rule.id} remains partial or missing after integration`);
}

const w543Rows = read("plan/orders/W543/W543.report.md").split(/\r?\n/).map(line => line.split("|").map(part => part.trim()))
  .filter(parts => ["REGISTERED_UNENFORCED", "DECISION_ONLY"].includes(parts[5]));
function assertMemoryCoverage(coverage) {
  const expected = new Set(w543Rows.map(parts => parts[1]));
  assert.deepEqual(new Set(Object.keys(coverage)), expected, "W545 W543 engine memory rule maps to an enforced assertion");
  for (const file of expected) {
    assert(fs.existsSync(path.join(root, "plan/orders/W543/memory_snapshot", file)), `${file} snapshot is missing`);
    const binding = coverage[file];
    if (typeof binding === "string") { assert.match(binding, /^W546: (?:lane|director)/, `${file} has an invalid skip owner`); continue; }
    assert(Array.isArray(binding) && binding.length > 0, `${file} needs a registered rule id`);
    for (const id of binding) {
      const rule = rules.find(candidate => candidate.id === id);
      assert(rule && rule.status === "enforced" && rule.enforcement.some(entry => entry.kind === "test" && entry.assertion), `${file} maps to a missing behavior assertion: ${id}`);
    }
  }
}
assertMemoryCoverage(registry.memoryCoverage);
const missingMemory = {...registry.memoryCoverage}; delete missingMemory["feedback_adaptive_sourcing.md"];
assert.throws(() => assertMemoryCoverage(missingMemory), /W545 W543 engine memory rule maps to an enforced assertion/);

const editorialOptionsRule=rules.find(rule=>rule.id==="p07-p09-editorial-model-options");
assert(editorialOptionsRule,"the W363 scoped editorial options rule is registered");
assert.match(editorialOptionsRule.statement,/four exact P07-P09 editorial author tasks/);
assert(editorialOptionsRule.source.includes("plan/orders/W270/SCHEMATICS/W363.astra.md"));
for(const [kind,file,symbol] of [["validator","build/tools/lib/p_editorial_options.mjs","validateEditorialModelOptions"],["validator","build/tools/lib/p_editorial_options.mjs","validateEditorialReceipt"],["test","build/tools/test_p_editorial_options.mjs","editorial options"],["test","build/tools/test_production_model_routes.mjs","W363 editorial option group"]])assert(editorialOptionsRule.enforcement.some(row=>row.kind===kind&&row.file===file&&row.symbol===symbol),`W363 rule registers ${kind} ${symbol}`);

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
  // Prefer the tracked file list. Sandboxed test runners may refuse child processes;
  // then inspect every source directory directly, excluding generated and archived trees.
  const gitFiles = spawnSync("git", ["ls-files", "-z"], {cwd: root, encoding: "utf8", shell: false, maxBuffer: 64 * 1024 * 1024});
  const sourceFiles = () => {
    const found = [];
    const skip = new Set([".git", ".tmp", "archive", "node_modules", "runtime", "_work"]);
    const visit = (directory, prefix = "") => {
      for (const entry of fs.readdirSync(directory, {withFileTypes: true})) {
        if (entry.isSymbolicLink()) continue;
        const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory() && !skip.has(entry.name)) visit(path.join(directory, entry.name), relative);
        else if (entry.isFile() && entry.name === "CLAUDE.md") found.push(relative);
      }
    };
    for (const directory of ["build", "scripts", "videos", "docs", "engine", "production", "plan"]) {
      if (fs.existsSync(path.join(root, directory))) visit(path.join(root, directory), directory);
    }
    return ["CLAUDE.md", ...found];
  };
  const tracked = typeof gitFiles.stdout === "string" ? gitFiles.stdout.split(" ").filter(Boolean) : sourceFiles();
  assert(tracked.length > 0, "rule registry source coverage needs the git file list");
  const discoveredClaudes = tracked.filter(file => file.split("/").pop() === "CLAUDE.md" && !file.startsWith("archive/"));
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
  const temp = makeTestTempDir("rule-registry-secrets-");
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
    removeTempDirSafe(resolved);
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
