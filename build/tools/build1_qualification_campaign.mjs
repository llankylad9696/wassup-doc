#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { validateClose } from "./lib/delivery_integrity.mjs";
import { isFixtureEpisode } from "./lib/fixture_episode.mjs";
import { validateBuild1QualificationScenarioMedia } from "./lib/build1_qualification_scenario_guard.mjs";

const ROOT = process.cwd();
const CAMPAIGN_FILE = "BUILD1_QUALIFICATION_CAMPAIGN.json";
const MAP_FILE = "production/EXECUTION_MAP.json";
const JOURNAL_FILE = "build/stage_journal.json";
const QUALIFICATION_ROOT = "build/qualification/build1-multi-context-s0-s30-v1";
const REQUIRED_PROFILES = new Set([
  "source-heavy-news-documentary",
  "evergreen-history-science",
  "data-finance-technology",
  "mixed-lifestyle-product-how-to",
  "adversarial-provider-degradation",
]);

const norm = value => String(value || "").replaceAll("\\", "/").replace(/^\.\//, "");
const iso = () => new Date().toISOString();
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const atomicJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
};

export function expectedStageIds() {
  return Array.from({ length: 30 }, (_, index) => `S${String(index + 1).padStart(2, "0")}`);
}

export function validateExecutionMap(map) {
  if (!map || map.schemaVersion !== 1 || !Array.isArray(map.stages)) throw new Error("execution map schema is invalid");
  const ids = map.stages.map(stage => String(stage?.id || ""));
  const expected = expectedStageIds();
  if (ids.length !== expected.length || ids.some((id, index) => id !== expected[index])) {
    throw new Error(`execution map must expose contiguous S01-S30 stages; got ${ids.join(",")}`);
  }
  for (const stage of map.stages) {
    if (typeof stage.script !== "string" || !stage.script.trim()) throw new Error(`${stage.id} has no canonical package script`);
    if (!Array.isArray(stage.evidence)) throw new Error(`${stage.id} has no evidence declaration`);
  }
  return map;
}

export function validateCampaign(campaign) {
  if (!campaign || campaign.schemaVersion !== 1 || campaign.campaignId !== "build1-multi-context-s0-s30-v1") {
    throw new Error("qualification campaign identity/schema mismatch");
  }
  if (!Array.isArray(campaign.episodes) || campaign.episodes.length < 5) throw new Error("qualification campaign requires at least five episodes");
  const ids = new Set();
  const profiles = new Set();
  const contexts = new Set();
  const canonicalEpisodes = new Set();
  const scenarios = new Set();
  const channelIntelligence = new Set();
  for (const episode of campaign.episodes) {
    if (!episode?.id || ids.has(episode.id)) throw new Error("qualification episode IDs must be unique");
    ids.add(episode.id);
    if (!/^EP\d{3}$/.test(String(episode.canonicalEpisode || "")) || canonicalEpisodes.has(episode.canonicalEpisode)) {
      throw new Error("qualification canonical episodes must be unique EP### identities");
    }
    canonicalEpisodes.add(episode.canonicalEpisode);
    const scenario = norm(episode.scenario);
    const profileDescriptor = norm(episode.channelIntelligence);
    if (!scenario.startsWith("build/fixtures/build1_qualification/") || !scenario.endsWith(".scenario.json") || scenarios.has(scenario)) {
      throw new Error("qualification rows require unique committed scenario descriptors");
    }
    if (!profileDescriptor.startsWith("build/fixtures/build1_qualification/") || !profileDescriptor.endsWith(".channel_profile.json") || channelIntelligence.has(profileDescriptor)) {
      throw new Error("qualification rows require unique committed channel-intelligence descriptors");
    }
    scenarios.add(scenario);
    channelIntelligence.add(profileDescriptor);
    profiles.add(String(episode.profile || ""));
    contexts.add(String(episode.context || ""));
  }
  for (const profile of REQUIRED_PROFILES) if (!profiles.has(profile)) throw new Error(`qualification campaign missing required profile ${profile}`);
  if (contexts.size < Number(campaign.requiredContexts || 0) || contexts.size < 2) throw new Error("qualification campaign does not span the required contexts");
  if (!Array.isArray(campaign.executionOrder) || campaign.executionOrder.length !== campaign.episodes.length) throw new Error("qualification execution order is incomplete");
  if (campaign.executionOrder.some(id => !ids.has(id)) || new Set(campaign.executionOrder).size !== ids.size) throw new Error("qualification execution order must cover every episode exactly once");
  return campaign;
}

export function resolveDeclaredEvidence(stage, episode) {
  return (stage.evidence || []).map(value => norm(String(value).replaceAll("EP###", episode)));
}

export function collectEvidenceIndex({ root = ROOT, campaignEpisode, canonicalEpisode, map, gitHead = null } = {}) {
  if (!campaignEpisode?.id) throw new Error("campaign episode is required");
  if (!/^EP\d{3}$/.test(String(canonicalEpisode || ""))) throw new Error("canonical episode must match EP###");
  const stages = map.stages.map(stage => {
    const declared = resolveDeclaredEvidence(stage, canonicalEpisode);
    const evidence = declared.map(relative => {
      const file = path.join(root, relative);
      if (!fs.existsSync(file)) return { path: relative, exists: false, sha256: null, bytes: null };
      const stat = fs.statSync(file);
      if (stat.isDirectory()) return { path: relative, exists: true, kind: "directory", sha256: null, bytes: null };
      return { path: relative, exists: true, kind: "file", sha256: sha256(file), bytes: stat.size };
    });
    return {
      id: stage.id,
      name: stage.name,
      script: stage.script,
      evidence,
      evidencePresent: evidence.length === 0 ? true : evidence.every(row => row.exists),
    };
  });
  let journal = null;
  const journalFile = path.join(root, JOURNAL_FILE);
  if (fs.existsSync(journalFile)) {
    try { journal = readJson(journalFile); } catch { journal = { malformed: true }; }
  }
  return {
    schemaVersion: 1,
    campaignId: "build1-multi-context-s0-s30-v1",
    campaignEpisodeId: campaignEpisode.id,
    canonicalEpisode,
    context: campaignEpisode.context,
    profile: campaignEpisode.profile,
    capturedAt: iso(),
    gitHead,
    truthBoundary: "Integration-readiness qualification only; never a real production episode or PRODUCTION_PROVEN.",
    stages,
    journal: journal ? {
      schemaVersion: journal.schemaVersion ?? null,
      updatedAt: journal.updatedAt ?? null,
      activeRunIds: journal.active && typeof journal.active === "object" ? Object.keys(journal.active).sort() : [],
      historyCount: Array.isArray(journal.history) ? journal.history.length : null,
      malformed: journal.malformed === true,
    } : null,
    completeEvidenceStages: stages.filter(stage => stage.evidencePresent).map(stage => stage.id),
    incompleteEvidenceStages: stages.filter(stage => !stage.evidencePresent).map(stage => stage.id),
  };
}

export function writeExecutionPacket({ root = ROOT, campaignEpisode, canonicalEpisode, gitHead, command, expectedEvidencePath, recoveryCommand } = {}) {
  const packet = {
    schemaVersion: 1,
    campaignId: "build1-multi-context-s0-s30-v1",
    campaignEpisodeId: campaignEpisode.id,
    canonicalEpisode,
    context: campaignEpisode.context,
    profile: campaignEpisode.profile,
    gitHead,
    startedAt: iso(),
    command,
    expectedEvidencePath: norm(expectedEvidencePath),
    recoveryCommand,
    status: "RUNNING",
    truthBoundary: "Dummy qualification only; not a real production episode and not PRODUCTION_PROVEN.",
  };
  const file = path.join(root, QUALIFICATION_ROOT, campaignEpisode.id, "execution-packet.json");
  atomicJson(file, packet);
  return { file, packet };
}

function gitHead(root = ROOT) {
  const result = spawnSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8", shell: false });
  if (result.status !== 0) throw new Error(`cannot resolve git HEAD: ${String(result.stderr || result.error?.message || "unknown error").trim()}`);
  return String(result.stdout || "").trim();
}

export function qualificationPackageRunner({
  platform = process.platform,
  execPath = process.execPath,
  npmExecPath = process.env.npm_execpath,
  exists = file => fs.existsSync(file) && fs.statSync(file).isFile(),
} = {}) {
  const candidates = [
    npmExecPath,
    path.join(path.dirname(execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(path.dirname(execPath), "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
  ].filter(Boolean);
  const npmCli = candidates.find(candidate => exists(candidate));
  if (npmCli) return { command: execPath, prefix: [npmCli] };
  // Node 24 on Windows does not execute npm.cmd with shell:false; spawnSync returns status=null
  // before the child starts. Qualification must stay shell-free, so fail closed instead of silently
  // treating a command-wrapper launch error as a pipeline failure with empty diagnostics.
  if (platform === "win32") throw new Error("shell-free npm CLI entry point is unavailable for Build-1 qualification execution");
  return { command: "npm", prefix: [] };
}

function argsValue(args, name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

function episodeFromCampaign(campaign, id) {
  const row = campaign.episodes.find(episode => episode.id === id);
  if (!row) throw new Error(`unknown qualification episode ${id}`);
  return row;
}

function canonicalEpisodeFor(row, args) {
  const explicit = argsValue(args, "--canonical-episode");
  const value = explicit || row.canonicalEpisode;
  if (!/^EP\d{3}$/.test(String(value || ""))) {
    throw new Error(`${row.id} requires --canonical-episode EP### (or canonicalEpisode in campaign JSON); qualification IDs must never masquerade as production episode IDs`);
  }
  return value;
}

export function resolveQualificationPreflightContext({ root = ROOT, env = process.env } = {}) {
  const campaignId = String(env.BUILD1_QUALIFICATION_CAMPAIGN_ID || "");
  const episodeId = String(env.BUILD1_QUALIFICATION_EPISODE_ID || "");
  const canonicalEpisode = String(env.BUILD1_QUALIFICATION_CANONICAL_EPISODE || "").toUpperCase();
  if (!campaignId && !episodeId && !canonicalEpisode) return null;

  // Hosted qualification jobs advertise one campaign identity at job scope so later seed/run
  // steps inherit it. Critical/passive tests execute earlier in that same process environment and
  // often operate on temporary roots. Environment alone is therefore not activation authority.
  // A root becomes qualification-active only after at least one canonical seed receipt exists.
  // Once seeded, however, every advertised identity field is strict and any mismatch fails closed.
  const qualificationDir = path.join(root, QUALIFICATION_ROOT);
  const seededRows = fs.existsSync(qualificationDir)
    ? fs.readdirSync(qualificationDir, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && fs.existsSync(path.join(qualificationDir, entry.name, "seed-receipt.json")))
      .map(entry => entry.name)
      .sort()
    : [];
  if (!seededRows.length) return null;
  if (!campaignId || !episodeId || !canonicalEpisode) throw new Error("partial Build-1 qualification identity is forbidden");
  if (!seededRows.includes(episodeId)) throw new Error("Build-1 qualification advertised identity does not match the seeded qualification root");
  const campaign = validateCampaign(readJson(path.join(root, CAMPAIGN_FILE)));
  if (campaign.campaignId !== campaignId) throw new Error("Build-1 qualification campaign identity mismatch");
  const row = episodeFromCampaign(campaign, episodeId);
  if (String(row.canonicalEpisode || "").toUpperCase() !== canonicalEpisode) throw new Error("Build-1 qualification canonical episode mismatch");
  if (!isFixtureEpisode(canonicalEpisode)) throw new Error("Build-1 dummy qualification must remain in the reserved fixture episode range");
  const mode = readJson(path.join(root, "build", "production_mode.json"));
  if (mode.episode !== canonicalEpisode || mode.mode !== "codex-only") throw new Error("Build-1 qualification preflight requires the canonical Codex-only episode mode");
  const seedFile = path.join(root, QUALIFICATION_ROOT, episodeId, "seed-receipt.json");
  const seed = readJson(seedFile);
  if (seed.campaignId !== campaignId || seed.campaignEpisodeId !== episodeId || seed.canonicalEpisode !== canonicalEpisode) {
    throw new Error("Build-1 qualification seed receipt identity mismatch");
  }
  const jobId = String(seed.jobId || "");
  if (!/^[A-Za-z0-9._-]+$/.test(jobId)) throw new Error("Build-1 qualification seed receipt has invalid job identity");
  const expectedBindings = {
    scenario: norm(row.scenario),
    profileSource: norm(row.channelIntelligence),
    profile: "build/intelligence/channel_profile.json",
    script: `production/jobs/${jobId}/script.md`,
    audio: `production/jobs/${jobId}/narration.mp3`,
    manifest: `build/fixtures/${canonicalEpisode}_manifest.json`,
    protectedProfile: "production/CHANNEL_PROFILE.md",
  };
  const assertBoundFile = (binding, expectedPath, label) => {
    const relative = norm(binding?.path);
    const expectedHash = String(binding?.sha256 || "").toLowerCase();
    if (relative !== expectedPath || !/^[a-f0-9]{64}$/.test(expectedHash) || relative.includes("../") || path.isAbsolute(relative)) {
      throw new Error(`Build-1 qualification ${label} binding is malformed or points outside its canonical path`);
    }
    const absolute = path.resolve(root, ...relative.split("/"));
    const rootPrefix = `${path.resolve(root)}${path.sep}`;
    if (!absolute.startsWith(rootPrefix) || !fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) {
      throw new Error(`Build-1 qualification ${label} binding target is missing`);
    }
    const actualHash = sha256(absolute);
    if (actualHash !== expectedHash) throw new Error(`Build-1 qualification ${label} binding hash mismatch`);
    return { relative, absolute, sha256: actualHash };
  };
  const scenarioBinding = assertBoundFile(seed.bindings?.scenario, expectedBindings.scenario, "scenario");
  if (norm(seed.bindings?.profile?.sourcePath) !== expectedBindings.profileSource) {
    throw new Error("Build-1 qualification profile source binding does not match the campaign row");
  }
  const profileBinding = assertBoundFile(seed.bindings?.profile, expectedBindings.profile, "profile");
  const profileSourceBinding = assertBoundFile({path: seed.bindings?.profile?.sourcePath, sha256: seed.bindings?.profile?.sha256}, expectedBindings.profileSource, "profile-source");
  const scriptBinding = assertBoundFile(seed.bindings?.script, expectedBindings.script, "script");
  const audioBinding = assertBoundFile(seed.bindings?.audio, expectedBindings.audio, "audio");
  const manifestBinding = assertBoundFile(seed.bindings?.manifest, expectedBindings.manifest, "manifest");
  const protectedProfileBinding = assertBoundFile(seed.protectedChannelProfile, expectedBindings.protectedProfile, "protected-profile");
  if (profileBinding.sha256 !== profileSourceBinding.sha256) throw new Error("Build-1 qualification active profile does not match its committed campaign descriptor");
  if (seed.scenarioSha256 !== scenarioBinding.sha256 || seed.channelIntelligenceSha256 !== profileBinding.sha256 ||
      seed.scriptSha256 !== scriptBinding.sha256 || seed.audioSha256 !== audioBinding.sha256 ||
      seed.fixtureManifestSha256 !== manifestBinding.sha256 || seed.channelProfileSha256 !== protectedProfileBinding.sha256) {
    throw new Error("Build-1 qualification seed receipt compatibility hashes disagree with the canonical bindings");
  }
  const scenario = readJson(scenarioBinding.absolute);
  const scenarioMedia = validateBuild1QualificationScenarioMedia({narration: scenario.narration, media: scenario.media});
  if (!scenarioMedia.ok) {
    throw new Error(`Build-1 qualification scenario media contract is invalid: ${scenarioMedia.errors.join("; ")}`);
  }
  const profileDescriptor = readJson(profileSourceBinding.absolute);
  const identityMatches = doc => doc?.campaignId === campaignId && doc?.campaignEpisodeId === episodeId &&
    doc?.context === row.context && doc?.profile === row.profile;
  if (scenario.kind !== "build1-qualification-scenario" || !identityMatches(scenario)) {
    throw new Error("Build-1 qualification scenario descriptor identity mismatch");
  }
  if (profileDescriptor?.qualification?.synthetic !== true || !identityMatches(profileDescriptor.qualification)) {
    throw new Error("Build-1 qualification channel-intelligence descriptor identity mismatch");
  }
  const expectedScript = `${(scenario.narration || []).map(item => String(item?.text || "").trim()).filter(Boolean).join("\n\n")}\n`;
  if (!expectedScript.trim() || crypto.createHash("sha256").update(expectedScript).digest("hex") !== scriptBinding.sha256) {
    throw new Error("Build-1 qualification script is not derived from the bound scenario narration");
  }
  const manifest = readJson(manifestBinding.absolute);
  if (manifest.episode !== canonicalEpisode || manifest.specId !== scenario.id || manifest.specSha256 !== scenarioBinding.sha256) {
    throw new Error("Build-1 qualification fixture manifest is not bound to the selected scenario");
  }
  return {
    campaignId,
    episodeId,
    canonicalEpisode,
    context: row.context,
    profile: row.profile,
    scenario: expectedBindings.scenario,
    scenarioSha256: scenarioBinding.sha256,
    channelIntelligence: expectedBindings.profileSource,
    channelIntelligenceSha256: profileBinding.sha256,
    seedReceipt: norm(path.relative(root, seedFile)),
    providerRoute: "fixture-local",
    truthBoundary: "Dummy integration-readiness qualification only; never real production evidence.",
  };
}

export function resolveQualificationItemNameAuthority({ root = ROOT, env = process.env } = {}) {
  const context = resolveQualificationPreflightContext({ root, env });
  if (!context) return null;
  const scenarioFile = path.resolve(root, ...context.scenario.split("/"));
  const manifestFile = path.resolve(root, "build", "fixtures", `${context.canonicalEpisode}_manifest.json`);
  const scenario = readJson(scenarioFile);
  const manifest = readJson(manifestFile);
  const scenarioRows = Array.isArray(scenario?.items) ? scenario.items.map(row => ({
    n: Number(row?.n),
    name: typeof row?.name === "string" ? row.name.trim() : "",
    cue: typeof row?.cue === "string" ? row.cue.trim() : "",
  })) : [];
  const manifestRows = Array.isArray(manifest?.expectedCues) ? manifest.expectedCues.map(row => ({
    n: Number(row?.n),
    name: typeof row?.name === "string" ? row.name.trim() : "",
    cue: typeof row?.cue === "string" ? row.cue.trim() : "",
  })) : [];
  if (!scenarioRows.length || scenarioRows.some(row => !Number.isInteger(row.n) || row.n <= 0 || !row.name || !row.cue)) {
    throw new Error("Build-1 qualification scenario has no complete authored item display-name authority");
  }
  if (JSON.stringify(manifestRows) !== JSON.stringify(scenarioRows)) {
    throw new Error("Build-1 qualification fixture manifest expectedCues do not exactly match the bound scenario item display names/cues");
  }
  return {
    kind: "build1-qualification-fixture-manifest",
    canonicalEpisode: context.canonicalEpisode,
    rows: scenarioRows.map(({ n, name }) => ({ n, name })),
  };
}

export function qualificationNoEgressEnvironment({ root = ROOT, env = process.env, allowLoopback = true } = {}) {
  const context = resolveQualificationPreflightContext({ root, env });
  if (!context) return { active: false, context: null, env: { ...env }, guardFile: null };
  const guardFile = path.join(root, "build", "tools", "lib", "no_network_guard.cjs");
  if (!fs.existsSync(guardFile) || !fs.statSync(guardFile).isFile()) {
    throw new Error("verified Build-1 qualification requires the committed no-network guard");
  }
  const guardOption = `--require=${JSON.stringify(guardFile.replaceAll("\\", "/"))}`;
  const inherited = String(env.NODE_OPTIONS || "").trim();
  const nodeOptions = inherited.includes(guardOption) ? inherited : [inherited, guardOption].filter(Boolean).join(" ");
  return {
    active: true,
    context,
    guardFile,
    env: {
      ...env,
      BUILD1_QUALIFICATION_NO_EGRESS: "1",
      WASSUP_DOC_NETWORK_GUARD_ALLOW_LOOPBACK: allowLoopback ? "1" : "0",
      WASSUP_DOC_NETWORK_GUARD_ERROR_CODE: "BUILD1_QUALIFICATION_NETWORK_FORBIDDEN",
      NODE_OPTIONS: nodeOptions,
    },
  };
}

export function qualificationModeArgs(canonicalEpisode) {
  if (!/^EP\d{3}$/.test(String(canonicalEpisode || ""))) throw new Error("qualification mode requires canonical EP### identity");
  return [
    "run", "mode", "--", "codex-only", "--episode", canonicalEpisode, "--switch", "--reason",
    "Build-1 qualification is Codex-only; normalize any inherited hosted baseline mode before canonical autopilot.",
  ];
}

export function parseQualificationCanaryOutcome(stdout) {
  const lines = String(stdout || "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    try {
      const parsed = JSON.parse(lines[index]);
      if (parsed && typeof parsed === "object" && typeof parsed.status === "string" &&
          (Array.isArray(parsed.stagesProgressed) || parsed.reason || parsed.nextStage)) return parsed;
    } catch { /* npm/stage-runner output contains ordinary non-JSON lines */ }
  }
  return null;
}

export function validateQualificationTerminalCompletion({
  root = ROOT,
  campaignEpisode,
  canonicalEpisode,
  validateCloseFn = validateClose,
} = {}) {
  const fail = (reason, error = null) => ({ ok: false, reason, error: error ? String(error) : null });
  try {
    if (!campaignEpisode?.id) return fail("campaign-episode-missing");
    if (!/^EP\d{3}$/.test(String(canonicalEpisode || ""))) return fail("canonical-episode-invalid");
    const seedFile = path.join(root, QUALIFICATION_ROOT, campaignEpisode.id, "seed-receipt.json");
    if (!fs.existsSync(seedFile)) return fail("seed-receipt-missing");
    const seed = readJson(seedFile);
    if (seed.campaignId !== "build1-multi-context-s0-s30-v1" || seed.campaignEpisodeId !== campaignEpisode.id || seed.canonicalEpisode !== canonicalEpisode) {
      return fail("seed-receipt-identity-mismatch");
    }
    const jobId = String(seed.jobId || "");
    if (!/^[A-Za-z0-9._-]+$/.test(jobId)) return fail("seed-job-id-invalid");
    const jobFile = path.join(root, "production", "completed", jobId, "job.json");
    if (!fs.existsSync(jobFile)) return fail("completed-job-missing");
    const job = readJson(jobFile);
    if (job.jobId !== jobId || job.episode !== canonicalEpisode || job.qualification?.campaignId !== seed.campaignId || job.qualification?.campaignEpisodeId !== campaignEpisode.id) {
      return fail("completed-job-identity-mismatch");
    }
    if (job.state?.status !== "completed") return fail("completed-job-state-missing");

    let delivery;
    try { delivery = validateCloseFn(root, canonicalEpisode); }
    catch (error) { return fail("delivery-close-invalid", error?.message || error); }

    const deliveryFile = path.join(root, "build", "delivery_complete.json");
    const projectCloseFile = path.join(root, "build", "project_close.json");
    if (!fs.existsSync(deliveryFile) || !fs.existsSync(projectCloseFile)) return fail("terminal-close-artifact-missing");
    const projectClose = readJson(projectCloseFile);
    const deliverySha256 = sha256(deliveryFile);
    const projectCloseSha256 = sha256(projectCloseFile);
    const finalRelative = norm(delivery?.final?.path || `videos/${canonicalEpisode}/${canonicalEpisode}_FINAL.mp4`);
    const finalFile = path.join(root, finalRelative);
    if (!fs.existsSync(finalFile)) return fail("terminal-final-missing");
    const finalSha256 = sha256(finalFile);
    const completion = job.state?.completion || {};
    if (completion.jobId !== jobId || completion.episode !== canonicalEpisode ||
        norm(completion.deliveryComplete?.path) !== "build/delivery_complete.json" || completion.deliveryComplete?.sha256 !== deliverySha256 ||
        norm(completion.projectClose?.path) !== "build/project_close.json" || completion.projectClose?.sha256 !== projectCloseSha256 ||
        norm(completion.finalMp4) !== finalRelative || completion.finalMp4Sha256 !== finalSha256) {
      return fail("completed-job-terminal-bindings-mismatch");
    }
    if (delivery?.final?.sha256 !== finalSha256) return fail("delivery-final-binding-mismatch");
    if (projectClose.schemaVersion !== 2 || projectClose.episode !== canonicalEpisode || projectClose.status !== "complete" ||
        projectClose.assemblyRunId !== delivery?.assemblyRunId || norm(projectClose.deliveryComplete?.path) !== "build/delivery_complete.json" ||
        projectClose.deliveryComplete?.sha256 !== deliverySha256 || norm(projectClose.final?.path) !== finalRelative || projectClose.final?.sha256 !== finalSha256) {
      return fail("project-close-invalid");
    }
    return {
      ok: true,
      reason: "terminal-s30-complete",
      jobId,
      completedJob: norm(path.relative(root, jobFile)),
      deliveryComplete: { path: "build/delivery_complete.json", sha256: deliverySha256 },
      projectClose: { path: "build/project_close.json", sha256: projectCloseSha256 },
      final: { path: finalRelative, sha256: finalSha256 },
    };
  } catch (error) {
    return fail("terminal-evidence-unreadable", error?.message || error);
  }
}

export function runCampaignEpisode({
  root = ROOT,
  campaign,
  map,
  campaignEpisodeId,
  canonicalEpisode,
  maxStages = 30,
  stopBefore = null,
  spawn = spawnSync,
  resolveGitHead = gitHead,
  terminalValidator = validateQualificationTerminalCompletion,
} = {}) {
  const row = episodeFromCampaign(campaign, campaignEpisodeId);
  const head = resolveGitHead(root);
  const evidenceRelative = norm(path.join(QUALIFICATION_ROOT, row.id, "evidence-index.json"));
  const runner = qualificationPackageRunner();
  const commandArgs = ["run", "autopilot", "--", "--canary", "--max-stages", String(maxStages), "--qualification-materialization-handoff"];
  if (stopBefore) commandArgs.push("--stop-before", stopBefore);
  const command = [runner.command, ...runner.prefix, ...commandArgs];
  const recoveryCommand = command.join(" ");
  const { packet } = writeExecutionPacket({
    root,
    campaignEpisode: row,
    canonicalEpisode,
    gitHead: head,
    command,
    expectedEvidencePath: evidenceRelative,
    recoveryCommand,
  });
  const runtimeEnv = {
    ...process.env,
    PRODUCTION_AGENT: process.env.PRODUCTION_AGENT || "agent",
    BUILD1_QUALIFICATION_CAMPAIGN_ID: campaign.campaignId,
    BUILD1_QUALIFICATION_EPISODE_ID: row.id,
    BUILD1_QUALIFICATION_CANONICAL_EPISODE: canonicalEpisode,
  };
  const qualificationGuard = qualificationNoEgressEnvironment({ root, env: runtimeEnv, allowLoopback: true });
  const executionEnv = qualificationGuard.active ? qualificationGuard.env : runtimeEnv;
  // Hosted validation establishes a commit-bound gate baseline before the runner.
  // Normalize only the episode mode through the audited switch path so the
  // canonical supervisor and the user-required Codex-only campaign cannot diverge.
  const modeResult = spawn(runner.command, [...runner.prefix, ...qualificationModeArgs(canonicalEpisode)], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    env: executionEnv,
  });
  const result = modeResult.status === 0 ? spawn(runner.command, [...runner.prefix, ...commandArgs], {
    cwd: root,
    encoding: "utf8",
    shell: false,
    env: executionEnv,
  }) : modeResult;
  const index = collectEvidenceIndex({ root, campaignEpisode: row, canonicalEpisode, map, gitHead: head });
  const evidenceFile = path.join(root, evidenceRelative);
  const canaryOutcome = parseQualificationCanaryOutcome(result.stdout);
  const terminalCompletion = result.status === 0
    ? terminalValidator({ root, campaignEpisode: row, canonicalEpisode })
    : { ok: false, reason: "runner-exit-nonzero", error: null };
  const expectedStop = Boolean(stopBefore) && result.status === 0 && canaryOutcome?.status === "stopped" &&
    canaryOutcome?.reason === "stop-before" && canaryOutcome?.nextStage === stopBefore;
  const status = result.status !== 0 ? "FAILED" : terminalCompletion.ok ? "COMPLETED" : expectedStop ? "STOPPED" : "NONTERMINAL";
  const receipt = {
    schemaVersion: 1,
    ...packet,
    finishedAt: iso(),
    processId: process.pid,
    processToken: String(process.env.BUILD1_QUALIFICATION_PROCESS_TOKEN || "") || null,
    status,
    exitCode: result.status,
    signal: result.signal || null,
    stdoutTail: String(result.stdout || "").slice(-12000),
    stderrTail: String(result.stderr || "").slice(-12000),
    stopBefore: stopBefore || null,
    canaryOutcome,
    evidenceIndexPath: evidenceRelative,
    incompleteEvidenceStages: index.incompleteEvidenceStages,
    terminalCompletion,
  };
  atomicJson(evidenceFile, index);
  atomicJson(path.join(root, QUALIFICATION_ROOT, row.id, "execution-receipt.json"), receipt);
  return { receipt, index };
}

function main(argv = process.argv.slice(2)) {
  const campaign = validateCampaign(readJson(path.join(ROOT, CAMPAIGN_FILE)));
  const map = validateExecutionMap(readJson(path.join(ROOT, MAP_FILE)));
  const command = argv[0] || "plan";
  if (command === "plan") {
    const result = {
      ok: true,
      campaignId: campaign.campaignId,
      requiredEpisodes: campaign.episodes.map(({ id, context, profile, status }) => ({ id, context, profile, status })),
      stageIds: map.stages.map(stage => stage.id),
      note: "Plan validation only. This does not count as front-to-back qualification evidence.",
    };
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return;
  }
  if (command === "index") {
    const id = argsValue(argv, "--episode-id") || campaign.current?.activeEpisode;
    const row = episodeFromCampaign(campaign, id);
    const canonicalEpisode = canonicalEpisodeFor(row, argv);
    const head = gitHead(ROOT);
    const index = collectEvidenceIndex({ root: ROOT, campaignEpisode: row, canonicalEpisode, map, gitHead: head });
    const file = path.join(ROOT, QUALIFICATION_ROOT, row.id, "evidence-index.json");
    atomicJson(file, index);
    process.stdout.write(`${JSON.stringify({ ok: true, evidenceIndex: norm(path.relative(ROOT, file)), incompleteEvidenceStages: index.incompleteEvidenceStages }, null, 2)}\n`);
    return;
  }
  if (command === "run") {
    const id = argsValue(argv, "--episode-id") || campaign.current?.activeEpisode;
    const row = episodeFromCampaign(campaign, id);
    const canonicalEpisode = canonicalEpisodeFor(row, argv);
    const maxStages = Number(argsValue(argv, "--max-stages") || 30);
    if (!Number.isInteger(maxStages) || maxStages < 1 || maxStages > 30) throw new Error("--max-stages must be an integer from 1 to 30");
    const stopBefore = argsValue(argv, "--stop-before");
    if (stopBefore && !map.stages.some(stage => stage.id === stopBefore)) throw new Error("--stop-before must name a canonical S01-S30 stage");
    const { receipt, index } = runCampaignEpisode({ root: ROOT, campaign, map, campaignEpisodeId: id, canonicalEpisode, maxStages, stopBefore });
    process.stdout.write(`${JSON.stringify({ ok: receipt.status === "COMPLETED", receipt, completeEvidenceStages: index.completeEvidenceStages, incompleteEvidenceStages: index.incompleteEvidenceStages }, null, 2)}\n`);
    if (receipt.status !== "COMPLETED") process.exitCode = 1;
    return;
  }
  throw new Error("usage: node build/tools/build1_qualification_campaign.mjs plan | index --episode-id ID --canonical-episode EP### | run --episode-id ID --canonical-episode EP### [--max-stages N] [--stop-before S##]");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); }
  catch (error) { console.error(error?.stack || error?.message || String(error)); process.exitCode = 1; }
}
