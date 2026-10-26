#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveProjectIdentity } from "../../engine/runtime/engine_pipeline.mjs";
import { resolveLookProfile } from "./lib/creative_director.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
import { credentialStatuses, loadEnv, resolveEngineRoot, resolveEnvFile, resolveSkillsRoot } from "./lib/env.mjs";
import { runDaily } from "./maintenance_daily.mjs";
import {makeTestTempDir} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const INIT = path.join(ROOT, "build", "tools", "channel_init.mjs");
const STATUS = path.join(ROOT, "build", "tools", "channel_status.mjs");
const SYNC = path.join(ROOT, "build", "tools", "channel_sync.mjs");

function run(cwd, executable, args, { env = process.env } = {}) {
  const result = spawnSync(executable, args, { cwd, env, encoding: "utf8", shell: false, windowsHide: true });
  if (result.error || result.status !== 0) throw new Error(`${path.basename(executable)} ${args.join(" ")} failed: ${result.stderr || result.stdout || result.error?.message || result.status}`);
  return String(result.stdout || "").trim();
}

function git(cwd, args) { return run(cwd, "git", args); }
function write(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content, "utf8"); }
function writeJson(file, value) { write(file, `${JSON.stringify(value, null, 2)}\n`); }
function copy(source, target) { fs.mkdirSync(path.dirname(target), { recursive: true }); fs.copyFileSync(source, target); }

function fixtureRepo() {
  const parent = makeTestTempDir("channel-projects-");
  const root = path.join(parent, "engine");
  fs.mkdirSync(root, { recursive: true });
  run(root, "git", ["init", "--initial-branch", "codex/astra"]);
  run(root, "git", ["config", "user.email", "channel-test@example.invalid"]);
  run(root, "git", ["config", "user.name", "Channel test"]);
  write(path.join(root, ".gitignore"), "/build/runtime/\n/build/stage_journal.json\n/build/episode_cursor.json\n/build/STAGE_STATUS.md\n/PIPELINE_STATE.md\n/production/jobs/\n/production/reservations/\n/production/completed/\n");
  copy(path.join(ROOT, "build", "config", "domain_strategies.json"), path.join(root, "build", "config", "domain_strategies.json"));
  copy(path.join(ROOT, "build", "config", "style_profile_registry.json"), path.join(root, "build", "config", "style_profile_registry.json"));
  copy(path.join(ROOT, "build", "config", "disk_budget.json"), path.join(root, "build", "config", "disk_budget.json"));
  copy(path.join(ROOT, "build", "config", "engine_tree_policy.json"), path.join(root, "build", "config", "engine_tree_policy.json"));
  copy(path.join(ROOT, "build", "config", "engine_release_policy.json"), path.join(root, "build", "config", "engine_release_policy.json"));
  copy(path.join(ROOT, "build", "config", "channel_freshness_policy.json"), path.join(root, "build", "config", "channel_freshness_policy.json"));
  copy(path.join(ROOT, "production", "FORMAT_DNA.template.json"), path.join(root, "production", "FORMAT_DNA.template.json"));
  for (const file of fs.readdirSync(path.join(ROOT, "build", "style_profiles"))) copy(path.join(ROOT, "build", "style_profiles", file), path.join(root, "build", "style_profiles", file));
  write(path.join(root, ".env"), "TEST_CHANNEL_KEY=secret-fixture\n");
  write(path.join(root, "build", "runtime", "build_delegation.json"), JSON.stringify({ schemaVersion: 1, fixture: true }) + "\n");
  write(path.join(root, "build", "intelligence", "channel_profile.json"), JSON.stringify({ channel_id: "fixture-archive", domain_strategy: "engineering-megaprojects", niche_id: "engineering-megaprojects", profile_mix: { documentary: 1 }, audience: { age_range: "25-65", language: "en-US" }, editorial: {}, confidence: 1, evidence: ["synthetic fixture"] }) + "\n");
  writeJson(path.join(root, "build", "config", "channel_profiles.json"), {schemaVersion: 1, profiles: {}});
  write(path.join(root, "production", "inbox", "README.md"), "fixture inbox\n");
  write(path.join(root, "production", "NEXT_STEP.md"), "Fixture Archive prior recovery\n");
  write(path.join(root, "research", "COMPETITOR_AUDIT.md"), "Fixture Archive prior competitor notes\n");
  write(path.join(root, "research", "VIDIQ_SNAPSHOT.md"), "Fixture Archive prior snapshot\n");
  git(root, ["add", "."]);
  git(root, ["add", "-f", "build/runtime/build_delegation.json"]);
  git(root, ["commit", "-m", "fixture engine baseline"]);
  return { parent, root };
}

const fixture = fixtureRepo();
const previousEngineEnvFile = process.env.ENGINE_ENV_FILE;
delete process.env.ENGINE_ENV_FILE;
try {
  const providerRegistry = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "provider_registry.json"), "utf8"));
  const credentialKeys = [...new Set([...providerRegistry.providers.filter(provider => provider.required).flatMap(provider => provider.keys), "ASSEMBLYAI_API_KEY"])];
  write(path.join(fixture.root, ".env"), ["TEST_CHANNEL_KEY=fixture-placeholder", ...credentialKeys.map(key => `${key}=fixture-placeholder`), ""].join("\n"));
  const channelDir = path.join(fixture.parent, "channels", "space-explainer");
  const init = JSON.parse(run(ROOT, process.execPath, [INIT, "--engine-root", fixture.root, "--channel", "space-explainer", "--name", "Space Explainer", "--domain", "space-explainer", "--dir", channelDir, "--from-branch", "codex/astra"]));
  assert.equal(init.status, "created");
  assert.equal(init.branch, "channel/space-explainer");
  assert.equal(init.domainStrategy, "space-explainer");
  assert.equal(fs.existsSync(path.join(channelDir, ".env")), false, "channel must not copy .env");
  assert.equal(fs.existsSync(path.join(channelDir, "build", "runtime", "build_delegation.json")), false, "a channel must not inherit engine build-delegation runtime state");
  assert.ok(init.runtimePathsUntracked > 0, "channel bootstrap untracks copied runtime state before the channel commit");
  assert.equal(git(channelDir, ["ls-files", "build/runtime/build_delegation.json"]), "", "delegation runtime evidence must not remain in the channel index");

  assert.equal(resolveProjectIdentity(channelDir), "space-explainer");
  const domain = resolveDomainStrategy(channelDir);
  const look = resolveLookProfile(channelDir);
  const priorDomain = JSON.parse(fs.readFileSync(path.join(ROOT, "build", "config", "domain_strategies.json"), "utf8")).strategies["engineering-megaprojects"];
  assert.equal(domain.id, "space-explainer");
  assert.notEqual(domain.id, "engineering-megaprojects");
  assert.notEqual(look.brand, priorDomain.lookProfile.brand);
  assert.notEqual(look.grade, priorDomain.lookProfile.grade);
  assert.equal(look.canvas.width, 1920);

  const profile = JSON.parse(fs.readFileSync(path.join(channelDir, "build", "intelligence", "channel_profile.json"), "utf8"));
  assert.equal(profile.channel_id, "space-explainer");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(channelDir, "build", "config", "channel_profiles.json"), "utf8")), {schemaVersion: 1, profiles: {}}, "a new channel starts with an empty channel-owned V3 profile registry");
  assert.equal(JSON.parse(fs.readFileSync(path.join(channelDir, "build", "config", "narration_profile.json"), "utf8")).status, "unlocked");
  assert.equal(JSON.parse(fs.readFileSync(path.join(channelDir, "build", "episode_cursor.json"), "utf8")).episode, null);
  assert.equal(JSON.parse(fs.readFileSync(path.join(channelDir, "build", "stage_journal.json"), "utf8")).episode, null);
  for (const relative of ["production/NEXT_STEP.md", "research/README.md"]) {
    const text = fs.readFileSync(path.join(channelDir, relative), "utf8");
    assert.doesNotMatch(text, /Fixture Archive|legacy/i, `${relative} must not carry prior channel lineage`);
  }
  for (const relative of ["research/COMPETITOR_AUDIT.md", "research/VIDIQ_SNAPSHOT.md"]) {
    assert.equal(fs.existsSync(path.join(channelDir, relative)), false, `${relative} must not carry prior competitor snapshot`);
  }
  assert.deepEqual(fs.readdirSync(path.join(channelDir, "production", "jobs")), []);
  assert.equal(fs.readdirSync(path.join(channelDir, "scripts")).some(name => /^EP\d+$/i.test(name)), false, "episode script directories must start empty");
  assert.equal(loadEnv(channelDir).TEST_CHANNEL_KEY, "fixture-placeholder");
  assert.equal(fs.existsSync(path.join(channelDir, ".env")), false, "env resolver must read through the parent pointer");
  assert.equal(resolveEnvFile(channelDir), path.join(fixture.root, ".env"), "pointer-only channels must resolve the engine environment path");
  const env = loadEnv(channelDir);
  const credentialChecks = credentialStatuses(env, credentialKeys);
  assert(credentialChecks.every(item => item.ok), `pointer-only channel must resolve all registered credential names: ${credentialChecks.filter(item => !item.ok).map(item => item.name).join(", ")}`);
  assert.equal(resolveEngineRoot(channelDir), path.resolve(fixture.root), "channel skill checks must resolve the engine root pointer");
  const skillNames = ["hyperframes", "hyperframes-core", "hyperframes-animation", "hyperframes-keyframes", "hyperframes-creative", "media-use", "hyperframes-cli", "hyperframes-registry"];
  for (const skill of [...skillNames, "animate-text"]) write(path.join(fixture.root, ".agents", "skills", skill, "SKILL.md"), `# ${skill} fixture\n`);
  const skillsRoot = resolveSkillsRoot(channelDir);
  assert(skillNames.every(skill => fs.existsSync(path.join(skillsRoot, skill, "SKILL.md"))), "channel must resolve the engine installed HyperFrames skills");
  assert(fs.existsSync(path.join(skillsRoot, "animate-text", "SKILL.md")), "channel must resolve the engine installed animate-text skill");
  assert.equal(fs.existsSync(path.join(channelDir, ".agents", "skills")), false, "channel must not copy the engine skill tree");
  const diskReport = JSON.parse(run(channelDir, process.execPath, [path.join(ROOT, "build", "tools", "disk_evict.mjs"), "--dry-run", "--json"]));
  assert.equal(path.resolve(diskReport.root), path.resolve(channelDir), "disk budget must scope to the channel cwd");
  writeJson(path.join(channelDir, "build", "config", "llm_routing.json"), { schemaVersion: 1, tasks: {} });
  const sweepCalls = [];
  const maintenance = await runDaily({
    root: channelDir,
    now: new Date("2026-09-23T04:00:00Z"),
    refresh: async () => ({ schemaVersion: 1, checkedAt: "2026-09-23T04:00:00.000Z", providers: {} }),
    routeInspector: async () => ({ schemaVersion: 1, health: [], findings: [], changes: [] }),
    dependencyCollector: () => ({ schemaVersion: 1, failures: [], upgradeProposals: [], npmAuditProduction: { metadata: { vulnerabilities: { high: 0 } } } }),
    registryWatcher: async () => ({ status: "fresh", checkedAt: "2026-09-23T04:00:00.000Z" }),
    staleSweep: options => { sweepCalls.push(options); return {ok: true, inspected: 0, cleaned: 0}; },
    youtubePolicyWatcher: async ({now}) => ({status: "PASS", checkedAt: now.toISOString(), sourcesChecked: 0}),
    onlineCheck: async () => true,
  });
  assert.deepEqual(sweepCalls.map(row => [row.deep, row.pruneOwnedStores, path.resolve(row.root)]), [[true, false, path.resolve(channelDir)]], "daily maintenance runs the full unpruned stale-state sweep in the channel (W596)");
  assert.equal(maintenance.status, "PASS", JSON.stringify(maintenance.findings));
  assert.equal(fs.existsSync(path.join(channelDir, "build", "runtime", "maintenance", "daily_report.json")), true, "daily maintenance must write inside the channel project");
  assert.equal(fs.existsSync(path.join(channelDir, "build", "config", "channel_profiles.json")), true, "daily maintenance preserves the channel-owned V3 profile registry");

  const registry = JSON.parse(fs.readFileSync(path.join(fixture.parent, "channels", "registry.json"), "utf8"));
  assert.equal(registry.channels["space-explainer"].root, channelDir);
  assert.equal(registry.channels["space-explainer"].envPolicy, "read-through-no-copy");

  const initialStatus = JSON.parse(run(ROOT, process.execPath, [STATUS, "--engine-root", fixture.root, "--json"]));
  assert.equal(initialStatus.channels[0].clean, false, "uncommitted bootstrap must be visible to status");
  git(channelDir, ["add", "."]);
  git(channelDir, ["commit", "-m", "bootstrap space explainer channel"]);
  assert.equal(fs.existsSync(path.join(channelDir, "build", "config", "channel_profiles.json")), true, "committing bootstrap retains the profile registry");
  const cleanStatus = JSON.parse(run(ROOT, process.execPath, [STATUS, "--engine-root", fixture.root, "--json"]));
  assert.equal(cleanStatus.channels[0].clean, true);
  assert.equal(cleanStatus.channels[0].pendingEngineUpdates, 0);
  assert.equal(fs.existsSync(path.join(channelDir, "build", "config", "channel_profiles.json")), true, "status inspection preserves the profile registry");

  write(path.join(fixture.root, "engine-shared-change.txt"), "engine update\n");
  git(fixture.root, ["add", "engine-shared-change.txt"]);
  git(fixture.root, ["commit", "-m", "engine update"]);
  assert.equal(fs.existsSync(path.join(channelDir, "build", "config", "channel_profiles.json")), true, "engine commits preserve the channel-owned profile registry");
  const sync = JSON.parse(run(ROOT, process.execPath, [SYNC, "--engine-root", fixture.root, "--channel", "space-explainer", "--from-branch", "codex/astra", "--unreleased", "--json"]));
  assert.equal(sync.status, "synced-overlay");
  assert.equal(fs.readFileSync(path.join(channelDir, "engine-shared-change.txt"), "utf8").replaceAll("\r\n", "\n"), "engine update\n");
  assert.equal(git(channelDir, ["log", "-1", "--pretty=%P"]).split(/\s+/).length, 2, "sync should create a merge commit for a divergent channel branch");
  const finalStatus = JSON.parse(run(ROOT, process.execPath, [STATUS, "--engine-root", fixture.root, "--json"]));
  assert.equal(finalStatus.channels[0].pendingEngineUpdates, 0);
  assert.equal(finalStatus.channels[0].clean, true);
  assert.equal(finalStatus.channels[0].episode.status, "idle");

  // A path that moves from runtime state back to engine-owned is restored by the sync: the channel untracked it
  // while it was runtime, and a plain merge keeps that channel-side delete forever (build/config/provider_specs,
  // 2026-09-26). Only such former-runtime paths are restored; .env and bootstrap exclusions never are.
  const policyFile = path.join(fixture.root, "build", "config", "engine_tree_policy.json"), basePolicy = JSON.parse(fs.readFileSync(policyFile, "utf8"));
  writeJson(policyFile, {...basePolicy, runtimeStatePaths: [...basePolicy.runtimeStatePaths, "build/transition/**"]});
  write(path.join(fixture.root, "build", "transition", "spec.json"), "{\"v\":1}\n");
  git(fixture.root, ["add", "."]);
  git(fixture.root, ["commit", "-m", "engine: transition specs are runtime state"]);
  const toRuntime = JSON.parse(run(ROOT, process.execPath, [SYNC, "--engine-root", fixture.root, "--channel", "space-explainer", "--from-branch", "codex/astra", "--unreleased", "--json"]));
  assert.match(toRuntime.status, /^synced/);
  git(channelDir, ["rm", "-q", "--cached", "--ignore-unmatch", "build/transition/spec.json"]);
  git(channelDir, ["commit", "-q", "--allow-empty", "-m", "channel: runtime transition specs untracked"]);
  assert.equal(git(channelDir, ["ls-files", "build/transition/spec.json"]), "", "while runtime, the channel does not track the file");
  writeJson(policyFile, basePolicy);
  git(fixture.root, ["add", "."]);
  git(fixture.root, ["commit", "-m", "engine: transition specs are engine-owned again"]);
  const restored = JSON.parse(run(ROOT, process.execPath, [SYNC, "--engine-root", fixture.root, "--channel", "space-explainer", "--from-branch", "codex/astra", "--unreleased", "--json"]));
  assert.match(restored.status, /^synced/);
  assert.deepEqual(restored.engineOwnedRestored, ["build/config/engine_tree_policy.json", "build/transition/spec.json"], "the overlay applies the changed policy and restores the former-runtime engine-owned file");
  assert.equal(git(channelDir, ["ls-files", "build/transition/spec.json"]), "build/transition/spec.json", "the restored file is tracked again");
  assert.equal(git(channelDir, ["ls-files", ".env"]), "", "a restore never brings the engine .env into a channel");

  console.log("test_channel_projects: PASS (bootstrap isolation, pointer-backed credentials and skills, registry, merge sync, and status)");
} finally {
  if (previousEngineEnvFile === undefined) delete process.env.ENGINE_ENV_FILE;
  else process.env.ENGINE_ENV_FILE = previousEngineEnvFile;
  fs.rmSync(fixture.parent, { recursive: true, force: true });
}
