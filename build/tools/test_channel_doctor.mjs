import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildChannelDoctorReport, channelDoctorIdentity, writeChannelDoctorReport} from "./channel_doctor.mjs";
import {createAutopilotExecutor} from "./autopilot.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "channel-doctor-fixtures-"));
const fixtureProbe = {
  claudeLauncher: () => ({found: true, runnable: true, launcher: "fixture-claude.cmd"}),
  probeDisk: () => ({bavail: 1_000_000_000, bsize: 1}),
  probeDurationMs: () => 8_000,
};
const write = (base, relative, value) => {
  const file = path.join(base, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};
const standardsFixture = profile => {
  const proof = {path: "fixture/evidence.json", sha256: "a".repeat(64), claim: "synthetic fixture evidence"};
  const metrics = {};
  for (let index = 0; index < 20; index++) metrics[`fixture.metric.${index}`] = {
    unit: "words",
    competitorDistribution: {p25: 1, median: 2, p75: 3, n: 3, status: "measured"},
    target: 2,
    hardGate: {floor: 0, ceiling: 10},
    variationBand: {floor: 0, ceiling: 10},
    provenance: [proof],
    hardness: "hard",
    note: "synthetic fixture",
  };
  metrics["script.spokenWpm"] = {
    unit: "words/minute",
    competitorDistribution: {p25: 135, median: 145, p75: 150, n: 3, status: "measured"},
    target: {range: [135, 150]},
    hardGate: {floor: 90, ceiling: 240},
    variationBand: {floor: 100, ceiling: 200},
    provenance: [proof],
    hardness: "hard",
    note: "synthetic fixture",
  };
  return {
    schemaVersion: 1,
    kind: "channel-quality-standards",
    version: 1,
    status: "active",
    generatedAt: "2026-09-25T00:00:00.000Z",
    channel: {channelId: profile.channel_id, slug: "fixture-channel", name: "Fixture Channel", domainStrategy: "generic"},
    audience: {profile: profile.audience, status: "configured", provenance: [proof]},
    sampleCounts: {winningTranscripts: 3, totalTranscripts: 3, lowPerformersExcluded: 0, visualVideos: 1},
    sourceEvidence: [proof],
    metrics,
    beatThem: [{weakness: "weak fixture pacing", engineAnswer: "clear beat timing", qualityBar: "measured fixture quality bar"}],
    packaging: {titleFormulas: ["A fixture title"], thumbnailRules: ["Clear subject"], chapterRules: ["Informative chapters"]},
    antiTemplate: {windowEpisodes: 5, maxNgramJaccard: 0.42, maxStructureSimilarity: 0.88, shingleWords: 5, provenance: [proof]},
    variation: {windowEpisodes: 4, minimumDistinct: 2, features: ["hookDevice"], provenance: [proof]},
    variationRequirements: {hookDevice: {distinctWithinWindow: 2, windowEpisodes: 4}},
    drift: {windowEpisodes: 5, metrics: ["script.spokenWpm"]},
    evolution: {minimumSamples: {retentionVideos: 5, retentionEvents: 20, commentVideos: 5, comments: 100}, preserveHistory: true},
    adaptiveContract: {sections: {}},
  };
};

function fixture() {
  const engine = path.join(tempRoot, "engine"), channel = path.join(tempRoot, "fixture-channel");
  const jobDir = path.join(channel, "production", "inbox", "fixture-job");
  const envFile = path.join(tempRoot, "secrets", "fixture.env");
  fs.mkdirSync(engine, {recursive: true});
  fs.mkdirSync(path.join(engine, "production"), {recursive: true});
  fs.mkdirSync(path.join(engine, "build", "config"), {recursive: true});
  fs.mkdirSync(channel, {recursive: true});
  fs.copyFileSync(path.join(ROOT, "production/EXECUTION_MAP.json"), path.join(engine, "production/EXECUTION_MAP.json"));
  fs.copyFileSync(path.join(ROOT, "build/config/channel_doctor_checks.json"), path.join(engine, "build/config/channel_doctor_checks.json"));
  fs.copyFileSync(path.join(ROOT, "build/config/domain_strategies.json"), path.join(engine, "build/config/domain_strategies.json"));
  fs.mkdirSync(path.join(engine, "build", "schemas"), {recursive: true});
  fs.copyFileSync(path.join(ROOT, "build/schemas/creative_author_policy.schema.json"), path.join(engine, "build/schemas/creative_author_policy.schema.json"));
  write(channel, "build/channel_project.json", {schemaVersion: 1, engineRoot: "../engine", envFile});
  const profile = {
    schemaVersion: 1,
    channel_id: "fixture-channel",
    domain_strategy: "generic",
    channel_standards_file: "research/channels/fixture-channel/channel_standards.json",
    audience: {age_range: "adult", knowledge_level: "general", region: "US", language: "en-US", reading_speed: 145},
  };
  write(channel, "build/intelligence/channel_profile.json", profile);
  write(channel, "build/config/narration_profile.json", {schemaVersion: 1, status: "locked", voiceId: "fixture-voice-01", voiceName: "Fixture Voice", selectionSource: "user", language: "en-GB"});
  write(channel, "production/CHANNEL_PROFILE.md", "# Fixture Channel\nA synthetic channel profile used by an isolated doctor fixture.\n");
  write(channel, "production/AUDIENCE_STYLE.md", "# Audience\nClear language for adult general viewers.\n");
  write(channel, "production/BRAND_SYSTEM.md", "# Brand\nNavy, ivory, and warm gold; restrained documentary graphics.\n");
  write(channel, "production/FORMAT_DNA.json", {schemaVersion: 1, format: "fixture-documentary"});
  write(channel, "production/SUPERVISOR_POLICY.json", {
    schemaVersion: 1,
    creativeAuthor: {
      schemaVersion: 1,
      adapter: "llm-client", implementationAdapter: "llm-client",
      failClosed: true, cacheByInputHash: true, maxCallsPerEpisode: {
        "creative-storyboard-intent-draft": 1, "storyboard-review-draft": 1, "script-draft": 1, "script-revise": 1,
        "creative-media-plan-intent-draft": 1, "creative-music-plan-draft": 1, "creative-sfx-plan-draft": 1,
        "creative-final-qa-verdict": 1, "youtube-metadata-draft": 1,
      },
    },
  });
  write(channel, profile.channel_standards_file, standardsFixture(profile));
  write(engine, "build/config/provider_registry.json", {
    schemaVersion: 2,
    policy: {networkRequired: true},
    providers: [
      {id: "fixture-media", name: "Fixture local media route", route: "fixture-route", enabled: true, required: true, keys: ["FIXTURE_MEDIA_KEY"]},
      {id: "agent-space", name: "Fixture Agent.Space", route: "fixture-agent", enabled: true, required: true, keys: ["AGENT_SPACE_API_KEY"], models: ["gpt-6-astra"]},
      {id: "gemini", name: "Fixture Gemini", route: "fixture-gemini", enabled: true, required: true, keys: ["GEMINI_API_KEY"]},
      {id: "claude-local", name: "Fixture Claude Code", route: "fixture-claude", enabled: true, required: true, model: "claude-opus-5-5"},
    ],
  });
  write(engine, "build/config/provider_capabilities.json", {schemaVersion: 1, geminiKeyPool: {keyEnvNames: ["GEMINI_API_KEY"]}});
  const llmTasks = [
    ["script-critique", "agent-space", "gpt-6-astra"],
    ["creative-media-plan-intent-draft", "agent-space", "gpt-6-astra"],
    ["creative-storyboard-intent-draft", "claude-local", "claude-opus-5-5"],
    ["owned-library-review", "gemini", "gemini-fixture"],
    ["media-review", "gemini", "gemini-fixture"],
    ["generated-image-review", "gemini", "gemini-fixture"],
    ["music-review", "gemini", "gemini-fixture"],
    ["sfx-review", "gemini", "gemini-fixture"],
    ["storyboard-review-draft", "claude-local", "claude-opus-5-5"],
    ["semantic-frame-review", "gemini", "gemini-fixture"],
    ["creative-final-qa-verdict", "claude-local", "claude-opus-5-5"],
    ["creative-music-plan-draft", "claude-local", "claude-opus-5-5"],
    ["creative-sfx-plan-draft", "claude-local", "claude-opus-5-5"],
    ["script-draft", "claude-local", "claude-opus-5-5"],
    ["script-revise", "claude-local", "claude-opus-5-5"],
    ["youtube-metadata-draft", "claude-local", "claude-opus-5-5"],
  ];
  write(engine, "build/config/llm_routing.json", {schemaVersion: 1, creativeAuthorRouteAllowlist: ["claude-local/claude-opus-5-5", "agent-space/gpt-6-astra"], tasks: Object.fromEntries(llmTasks.map(([id, provider, model]) => [id, {provider, model, maxTokens: id === "creative-media-plan-intent-draft" ? 16000 : 4000}]))});
  write(engine, "build/config/disk_budget.json", {schemaVersion: 2, hardFloorBytes: 100, defaultProjectedNeedBytes: 0, estimators: {reviewPreviewBytesPerCandidate: 12, renderBytesPerSecond: 100, assemblyOverheadFactor: 1.1}});
  const skillsRoot = path.join(engine, ".agents/skills");
  for (const skill of ["hyperframes-core", "hyperframes-creative", "hyperframes-cli"])
    write(skillsRoot, `${skill}/SKILL.md`, `# ${skill}\nFixture skill.\n`);
  fs.mkdirSync(path.dirname(envFile), {recursive: true});
  fs.writeFileSync(envFile, [
    "ASSEMBLYAI_API_KEY=fixture-assembly-secret",
    "AGENT_SPACE_API_KEY=fixture-agent-secret",
    "GEMINI_API_KEY=fixture-gemini-secret",
    "FIXTURE_MEDIA_KEY=fixture-media-secret",
    "",
  ].join("\n"));
  const script = "NARRATION: The old bridge carried winter supplies past the river while crews repaired a narrow eastern span safely.\nVISUAL: A 1934 blueprint fills the frame.\nON-SCREEN: 20,000 workers\n";
  write(jobDir, "job.json", {jobId: "fixture-job-01", episode: "EP991", inputs: {audio: "narration.wav", script: "script.md", transcript: "transcript.txt", sot: "sot.json", clips: "clips.json"}});
  write(jobDir, "script.md", script);
  write(jobDir, "transcript.txt", "The old bridge carried winter supplies past the river while crews repaired a narrow eastern span safely.");
  write(jobDir, "sot.json", {schemaVersion: 1, episode: "EP991", clips: []});
  write(jobDir, "clips.json", {schemaVersion: 2, episode: "EP991", clips: []});
  fs.writeFileSync(path.join(jobDir, "narration.wav"), Buffer.from("fixture wav bytes; duration is stubbed"));
  return {engine, channel, jobDir, envFile, profile};
}

function run(f, extra = {}) {
  return buildChannelDoctorReport({root: f.channel, jobDir: f.jobDir, probes: fixtureProbe, ...extra});
}
function check(report, stageId, checkId) {
  return report.stages.find(stage => stage.id === stageId)?.checks.find(item => item.id === checkId);
}

const priorEngineEnvFile = process.env.ENGINE_ENV_FILE;
const priorAssemblyKey = process.env.ASSEMBLYAI_API_KEY;
const priorAgentSpaceKey = process.env.AGENT_SPACE_API_KEY;
delete process.env.ENGINE_ENV_FILE;
let f;
try {
  f = fixture();
  let report = run(f);
  assert.equal(report.stageCount, 30, "doctor reports every canonical execution step");
  assert.equal(report.phaseCount, 10, "doctor reports the ten supervision phases");
  assert.equal(report.status, "PASS", report.summary);
  assert.deepEqual(report.stages.map(stage => stage.id), Array.from({length: 30}, (_v, i) => `S${String(i + 1).padStart(2, "0")}`));
  assert.match(check(report, "S01", "stage-check-registry").message, /ten ordered supervision phases/, "doctor validates the ten ordered boundaries while keeping per-step registrations");
  const executionMapFile = path.join(f.engine, "production/EXECUTION_MAP.json"), executionMap = JSON.parse(fs.readFileSync(executionMapFile, "utf8"));
  executionMap.phases[4].steps.reverse();
  write(f.engine, "production/EXECUTION_MAP.json", executionMap);
  report = run(f);
  assert.equal(check(report, "S01", "stage-check-registry").status, "FAIL", "phase reordering is rejected even when step coverage remains complete");
  executionMap.phases[4].steps.reverse();
  write(f.engine, "production/EXECUTION_MAP.json", executionMap);
  report = run(f);
  assert.equal(check(report, "S05", "locales").status, "PASS", "both locale normalizers pass before S05");
  assert.equal(check(report, "S05", "audio-transcript-duration").status, "PASS", "audio duration matches transcript length");
  assert.equal(check(report, "S05", "spoken-script").status, "PASS", "VISUAL and ON-SCREEN digits are excluded from spoken text");
  const jobManifest = JSON.parse(fs.readFileSync(path.join(f.jobDir, "job.json"), "utf8"));
  delete jobManifest.inputs.transcript;
  write(f.jobDir, "job.json", jobManifest);
  report = run(f);
  assert.equal(check(report, "S05", "audio-transcript-duration").status, "PASS", "duration fallback counts spoken lines and excludes visual/on-screen text");
  jobManifest.inputs.transcript = "transcript.txt";
  write(f.jobDir, "job.json", jobManifest);
  assert.equal(check(report, "S23", "S23-skills").status, "PASS", "advisory skills do not become missing-skill blockers");
  const withoutClaude = {probes: {...fixtureProbe, claudeLauncher: () => ({found: false, runnable: false, error: "fixture Claude CLI missing"})}};
  report = run(f, withoutClaude);
  assert.equal(check(report, "S09", "S09-creative-author").status, "PASS", "S09 Astra route does not require the Claude CLI");
  const envBeforeAgentSpaceRemoval = fs.readFileSync(f.envFile, "utf8");
  const processAgentSpaceKey = process.env.AGENT_SPACE_API_KEY;
  try {
    delete process.env.AGENT_SPACE_API_KEY;
    fs.writeFileSync(f.envFile, envBeforeAgentSpaceRemoval.replace(/^AGENT_SPACE_API_KEY=.*\r?\n/m, ""));
    report = run(f, withoutClaude);
    assert.equal(check(report, "S09", "S09-creative-author").status, "FAIL", "S09 requires the Agent.Space credential for its configured Astra route");
  } finally {
    fs.writeFileSync(f.envFile, envBeforeAgentSpaceRemoval);
    if (processAgentSpaceKey === undefined) delete process.env.AGENT_SPACE_API_KEY;
    else process.env.AGENT_SPACE_API_KEY = processAgentSpaceKey;
  }
  report = run(f);
  const providerRegistryFile = path.join(f.engine, "build/config/provider_registry.json");
  const providerRegistry = JSON.parse(fs.readFileSync(providerRegistryFile, "utf8"));
  providerRegistry.providers.find(row => row.id === "agent-space").enabled = false;
  write(f.engine, "build/config/provider_registry.json", providerRegistry);
  report = run(f);
  assert.equal(check(report, "S06", "S06-llm-script-critique").status, "FAIL", "a disabled stage-routed provider blocks startup");
  providerRegistry.providers.find(row => row.id === "agent-space").enabled = true;
  write(f.engine, "build/config/provider_registry.json", providerRegistry);
  report = run(f);
  const lowDiskIdentity = channelDoctorIdentity({root: f.channel, jobDir: f.jobDir, job: JSON.parse(fs.readFileSync(path.join(f.jobDir, "job.json"), "utf8")), probes: {...fixtureProbe, probeDisk: () => ({bavail: 100, bsize: 1})}}).fingerprint;
  const readyDiskIdentity = channelDoctorIdentity({root: f.channel, jobDir: f.jobDir, job: JSON.parse(fs.readFileSync(path.join(f.jobDir, "job.json"), "utf8")), probes: fixtureProbe}).fingerprint;
  assert.notEqual(lowDiskIdentity, readyDiskIdentity, "disk recovery changes startup identity so a blocked job is rechecked on a later claim");
  const stableManifest = JSON.parse(fs.readFileSync(path.join(f.jobDir, "job.json"), "utf8"));
  const stableIdentity = channelDoctorIdentity({root: f.channel, jobDir: f.jobDir, job: stableManifest, probes: fixtureProbe}).fingerprint;
  write(f.jobDir, "job.json", {...stableManifest, state: {status: "failed-nonretryable", failure: {classification: "episode-repairable", message: "runtime state is not an input"}}});
  const runtimeOnlyIdentity = channelDoctorIdentity({root: f.channel, jobDir: f.jobDir, job: JSON.parse(fs.readFileSync(path.join(f.jobDir, "job.json"), "utf8")), probes: fixtureProbe}).fingerprint;
  assert.equal(runtimeOnlyIdentity, stableIdentity, "runtime status and failure projections do not masquerade as changed startup inputs");
  write(f.jobDir, "job.json", stableManifest);
  const unavailableProbeIdentity = channelDoctorIdentity({root: f.channel, jobDir: f.jobDir, job: JSON.parse(fs.readFileSync(path.join(f.jobDir, "job.json"), "utf8")), probes: {...fixtureProbe, probeDurationMs: () => { throw new Error("fixture probe unavailable"); }}}).fingerprint;
  assert.notEqual(unavailableProbeIdentity, readyDiskIdentity, "local probe recovery changes startup identity so infrastructure fixes are retried");
  assert.equal(check(report, "S04", "sot-manifest").status, "PASS", "SOT clips schema validates before startup");
  assert.equal(check(report, "S04", "clips-manifest").status, "PASS", "clip manifest schema validates before startup");
  assert.equal(JSON.stringify(report).includes("fixture-assembly-secret"), false, "credential values never enter the report");
  const paths = writeChannelDoctorReport(report, f.channel);
  assert.equal(fs.existsSync(path.join(f.channel, paths.reportPath)), true, "machine report is persisted in the channel project");
  assert.match(fs.readFileSync(path.join(f.channel, paths.summaryPath), "utf8"), /^CHANNEL DOCTOR PASS/m, "human summary is persisted");

  const originalLocale = f.profile.audience.language;
  f.profile.audience.language = "English for general viewers";
  write(f.channel, "build/intelligence/channel_profile.json", f.profile);
  report = run(f);
  assert.equal(check(report, "S05", "locales").status, "FAIL", "bad locale fails before transcription");
  assert.match(check(report, "S05", "locales").fix, /BCP-47/);
  f.profile.audience.language = originalLocale;
  write(f.channel, "build/intelligence/channel_profile.json", f.profile);

  write(f.channel, "build/channel_project.json", {schemaVersion: 1, engineRoot: "../engine", envFile: path.join(tempRoot, "secrets", "missing.env")});
  report = run(f);
  assert.equal(check(report, "S05", "credential-source").status, "FAIL", "a broken env pointer is reported before any stage starts");
  assert.match(check(report, "S05", "credential-source").message, /envFile/);
  write(f.channel, "build/channel_project.json", {schemaVersion: 1, engineRoot: "../engine", envFile: f.envFile});

  write(f.channel, "build/config/narration_profile.json", {schemaVersion: 1, status: "unlocked", voiceId: "fixture-voice-01", language: "en-US"});
  report = run(f);
  assert.equal(check(report, "S09", "narration-profile").status, "FAIL", "unlocked narration voice fails before creative stages");
  assert.match(check(report, "S09", "narration-profile").fix, /status to locked/);
  write(f.channel, "build/config/narration_profile.json", {schemaVersion: 1, status: "locked", voiceId: "fixture-voice-01", selectionSource: "user", language: "en-GB"});
  write(f.channel, "build/config/narration_profile.json", {schemaVersion: 1, status: "locked", voiceId: "fixture-voice-01", selectionSource: "user", language: "en-GB", pronunciationLexicon: [{term: "Mead", pronunciation: "meed"}, {term: "mead", pronunciation: "meed"}]});
  report = run(f);
  assert.equal(check(report, "S09", "narration-profile").status, "FAIL", "duplicate pronunciation terms are rejected in the profile");
  write(f.channel, "build/config/narration_profile.json", {schemaVersion: 1, status: "locked", voiceId: "fixture-voice-01", selectionSource: "user", language: "en-GB", pronunciationLexicon: []});

  f.profile.channel_standards_file = "research/channels/missing/channel_standards.json";
  write(f.channel, "build/intelligence/channel_profile.json", f.profile);
  report = run(f);
  assert.equal(check(report, "S21", "channel-standards").status, "FAIL", "missing standards fail before storyboard");
  assert.match(check(report, "S21", "channel-standards").fix, /channel-owned standards/);
  f.profile.channel_standards_file = "research/channels/fixture-channel/channel_standards.json";
  write(f.channel, "build/intelligence/channel_profile.json", f.profile);

  write(f.jobDir, "script.md", "NARRATION: The bridge opened in 1934 and carried 20,000 workers.\nVISUAL: 1968 survey map\n");
  report = run(f);
  assert.equal(check(report, "S05", "spoken-script").status, "FAIL", "digits in spoken narration are rejected");
  assert.match(check(report, "S05", "spoken-script").message, /line 1 digit/);
  write(f.jobDir, "script.md", "NARRATION: The old bridge carried winter supplies past the river while crews repaired a narrow eastern span safely.\nVISUAL: A 1934 blueprint fills the frame.\nON-SCREEN: 20,000 workers\n");

  process.env.ASSEMBLYAI_API_KEY = "";
  fs.writeFileSync(f.envFile, [
    "AGENT_SPACE_API_KEY=fixture-agent-secret",
    "GEMINI_API_KEY=fixture-gemini-secret",
    "FIXTURE_MEDIA_KEY=fixture-media-secret",
    "",
  ].join("\n"));
  report = run(f);
  assert.equal(check(report, "S05", "S05-credentials").status, "FAIL", "missing required credential name blocks startup");
  assert.match(check(report, "S05", "S05-credentials").message, /ASSEMBLYAI_API_KEY/);
  assert.match(check(report, "S05", "S05-credentials").fix, /configured environment source/);
  if (priorAssemblyKey === undefined) delete process.env.ASSEMBLYAI_API_KEY; else process.env.ASSEMBLYAI_API_KEY = priorAssemblyKey;
  if (priorAgentSpaceKey === undefined) delete process.env.AGENT_SPACE_API_KEY; else process.env.AGENT_SPACE_API_KEY = priorAgentSpaceKey;

  const startupCalls = [];
  const fakeSpawn = (_executable, args) => {
    const scriptName = args[2];
    startupCalls.push(scriptName);
    return {status: scriptName === "channel:doctor" ? 1 : 0, stdout: "", stderr: "fixture doctor FAIL"};
  };
  const executor = createAutopilotExecutor({
    root: f.channel,
    env: {PRODUCTION_AGENT: "codex-supervisor"},
    spawn: fakeSpawn,
    npmExecPath: "npm-cli.js",
    inspectGate: () => ({ok: true}),
    doctorIdentity: () => ({fingerprint: "fixture-input-identity"}),
  });
  const startup = executor.startup({
    jobDir: f.jobDir,
    job: {jobId: "fixture-job-01", episode: "EP991", inputs: {audio: "narration.wav", script: "script.md"}},
    policy: {productionMode: "codex-only"},
  });
  assert.equal(startup.ok, false, "a failed doctor stops startup");
  assert.equal(startup.classification, "engine-not-ready", "doctor failure is infrastructure-blocked");
  assert.match(startup.error, /build\/doctor\/report.json/, "supervisor failure includes the durable report path");
  assert.deepEqual(startupCalls, ["channel:doctor"], "no prepare, mode, preflight, or stage is attempted after doctor failure");

  console.log("test_channel_doctor: PASS (P1-P10 phase map, S01-S30 registry, channel checks, job inputs, credentials, visual labels, report safety, and pre-start supervisor block)");
} finally {
  if (priorEngineEnvFile === undefined) delete process.env.ENGINE_ENV_FILE; else process.env.ENGINE_ENV_FILE = priorEngineEnvFile;
  if (priorAssemblyKey === undefined) delete process.env.ASSEMBLYAI_API_KEY; else process.env.ASSEMBLYAI_API_KEY = priorAssemblyKey;
  const resolvedTemp = path.resolve(tempRoot), resolvedSystemTemp = path.resolve(os.tmpdir());
  if (!resolvedTemp.startsWith(`${resolvedSystemTemp}${path.sep}`)) throw new Error(`refusing to remove non-temp test path ${resolvedTemp}`);
  fs.rmSync(resolvedTemp, {recursive: true, force: true});
}
