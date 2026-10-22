#!/usr/bin/env node
// W703: an authored episode reaches P00 on a FRESH channel (no videos/EP###/build, no reservation, no intake):
// A04 package -> A05 audio -> A06 publish -> claim reserves -> authored intake binds + transcribes -> P00 dispatch.
// Every refusal is asserted too (foreign reservation, script drift, narration drift). Registry row "authored-job-handoff".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createRequire} from "node:module";
import {writeP01Package} from "./lib/script_authoring.mjs";
import {materializeResearchInput, publishInboxJob} from "./lib/author_episode.mjs";
import {AutopilotSupervisor} from "./lib/autopilot_supervisor.mjs";
import {runAuthoredIntake, transcriptCurrent, verifyAuthoredJob} from "./lib/authored_intake.mjs";
import {pipelineStartup} from "./lib/p_pipeline_supervisor.mjs";
import {readCurrentInputBinding} from "./lib/episode_intake.mjs";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const episode = "EP902";
const ffmpeg = process.env.FFMPEG_PATH || createRequire(import.meta.url)("ffmpeg-static");
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
// The channel ledger shape (support[].source_id, as research/episodes/EP###/claims.json stores it), not the A04 shape.
const ledgerClaims = {claims: [{id: "C1", status: "verified", claim: "Engineers rerouted the river through a documented channel beside the work site.",
  support: [{source_id: "S1", quoted_passage: "rerouted the river"}, {source_id: "S2", quoted_passage: "a documented channel"}]}]};
const ledgerSources = {
  sources: [
    {id: "S1", title: "Primary record", url: "https://example.org/primary", accessedAt: "2026-10-20", publisher: "Primary Archive"},
    {id: "S2", title: "Independent account", url: "https://example.net/independent", accessedAt: "2026-10-20", publisher: "Independent Archive"},
  ],
};
const sentences = [
  "Engineers rerouted the river through a documented channel beside the work site.",
  "The crews cut the new channel first and only then closed the old riverbed.",
  "Every load of rock that left the cut was logged before it was dumped downstream.",
  "The records show the channel carried the full spring flood without failing.",
  "That single decision let the rest of the project begin on dry ground.",
  "It is the reason the work site in the photographs looks so strangely calm.",
];

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w703-handoff-"));
  const put = (relative, value) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
  };
  put("build/intelligence/channel_profile.json", {research: {claimsFile: "research/episodes/EP###/claims.json", sourcesFile: "research/episodes/EP###/sources.json"}});
  put(`research/episodes/${episode}/claims.json`, ledgerClaims);
  put(`research/episodes/${episode}/sources.json`, ledgerSources);
  // Real A02 leaves questions it cannot double-source as "unverifiable" (EP001 shadow: 20 of 20).
  put(`research/${episode}/evidence_queries.json`, {schemaVersion: 1, episode, items: [{id: "q01", query: "Why was the river rerouted before the dam rose?"}]});
  put(`research/${episode}/evidence_research.json`, {schemaVersion: 1, episode, results: [{queryId: "q01", status: "unverifiable", reason: "no second independent primary source"}]});
  put("production/CHANNEL_PROFILE.md", "# Channel\n\n- Name: Fixture Channel\n");
  const map = fs.readFileSync(path.join(engineRoot, "production/EXECUTION_MAP.json"), "utf8");
  put("production/EXECUTION_MAP.json", map);
  // The map validator requires each stage's executable and gate module to exist; the launcher is faked, so stubs suffice.
  for (const stage of JSON.parse(map).stages || []) for (const relative of [stage.executable, stage.gate?.module].filter(Boolean)) put(relative, "// stub");
  put(`videos/${episode}/CLAUDE.md`, "# episode notes\n");
  return {root, put};
}

function authorPackage(root) {
  const beats = sentences.map((narration, index) => ({
    id: `b_${index + 1}`, narration, approxDurationSec: 6, visualIntent: "Show the documented river channel and engineering work site.",
    visualAnchors: ["river channel", "engineering work site"], queryFamilies: ["river channel records", "engineering work site"],
    anchors: {orgs: [], people: [], places: ["river work site"], dates: [], objects: ["river channel"], actions: ["rerouting a river"]},
    claimIds: ["C1"], sourceIds: ["S1", "S2"], sectionStart: index === 0, ...(index === 0 ? {sectionTitle: "The river"} : {}),
  }));
  const final = {draftIndex: 4, title: "How Engineers Rerouted the River", beats,
    authoringDrafts: [{draftIndex: 1, score: {draftIndex: 1, metrics: {}, checks: [], score: 0}, routes: {authoring: "script-draft"}, hashes: {outputSha256: "fixture"}}]};
  const research = JSON.parse(fs.readFileSync(materializeResearchInput(root, episode), "utf8"));
  assert.deepEqual(research.claims[0].sourceIds, ["S1", "S2"], "ledger support[].source_id becomes the claim sourceIds A04 binds");
  const result = writeP01Package({root, episode, final, research, channel: {targetWpm: 145}});
  assert.equal(result.validation.ok, true, result.validation.errors.join("; "));
  assert.equal(fs.existsSync(path.join(root, "videos", episode, "build")), false, "A04 must not need any post-audio file");
  const packaged = JSON.parse(fs.readFileSync(path.join(root, "scripts", episode, "sources.json"), "utf8"));
  assert.deepEqual(packaged.unresolvedEvidenceQueries.map(row => row.queryId), ["q01"], "an unanswered research question is a recorded gap, not a blocker");
}

function makeAudio(root) {
  const file = path.join(root, "assets", "audio", "narration", `${episode}.mp3`);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  const result = spawnSync(ffmpeg, ["-y", "-loglevel", "error", "-f", "lavfi", "-i", "sine=frequency=330:duration=2", file], {shell: false, windowsHide: true});
  assert.equal(result.status, 0, `ffmpeg fixture audio failed: ${result.stderr}`);
}

function claim(root) {
  const receipt = publishInboxJob({root, episode});
  const inboxDir = path.join(root, receipt.jobDir), jobDir = path.join(root, "production", "jobs", receipt.jobId);
  fs.mkdirSync(path.dirname(jobDir), {recursive: true});
  fs.renameSync(inboxDir, jobDir);
  const job = JSON.parse(fs.readFileSync(path.join(jobDir, "job.json"), "utf8"));
  assert.equal(job.pipelineId, "p00-p13-v1");
  assert.equal(job.origin.kind, "authored");
  const supervisor = Object.create(AutopilotSupervisor.prototype);
  supervisor.root = root;
  supervisor.timestamp = () => "2026-10-21T00:00:00.000Z";
  return {job, jobDir, supervisor};
}

const stubTranscribe = ({root}) => {
  const audio = path.join(root, "assets", "TH_Converted.mp3"), out = path.join(root, "videos", episode, "build", "transcript", "audio.json");
  fs.mkdirSync(path.dirname(out), {recursive: true});
  fs.writeFileSync(out, JSON.stringify({text: sentences.join(" "), segments: [], words: [], engine: "assemblyai-v2", audioSha256: sha(audio)}));
};

function testHappyPath() {
  const {root} = fixture();
  try {
    authorPackage(root);
    makeAudio(root);
    const {job, jobDir, supervisor} = claim(root);
    assert.equal(supervisor.explicitEpisodeUnreserved({}, job, jobDir), true, "authored episode is reservable although scripts/EP exists");
    assert.equal(supervisor.reserve({}, job, {authoredVerified: true}), episode);
    const reservation = JSON.parse(fs.readFileSync(path.join(root, "production", "reservations", episode, "reservation.json"), "utf8"));
    assert.equal(reservation.jobId, job.jobId);
    assert.equal(supervisor.explicitEpisodeUnreserved({}, job, jobDir), false, "own reservation is a resume, not a new reservation");

    const narrationBefore = sha(path.join(root, "scripts", episode, "narration.txt"));
    let transcribed = 0;
    const first = runAuthoredIntake({root, jobDir, transcribe: args => { transcribed++; stubTranscribe(args); }});
    assert.deepEqual([first.intake, first.transcript], ["bound", "transcribed"]);
    const binding = readCurrentInputBinding(root);
    assert.equal(binding.status, "bound");
    assert.equal(binding.jobId, job.jobId);
    assert.equal(sha(path.join(root, "assets", "TH_Converted.mp3")), sha(path.join(jobDir, "narration.mp3")));
    assert.equal(sha(path.join(root, "scripts", episode, "narration.txt")), narrationBefore, "authored narration is never overwritten");
    assert.ok(transcriptCurrent(root, episode));
    for (const relative of [`production/reservations/${episode}/reservation.json`, `build/intake/${episode}.json`, "build/intake/current_input_binding.json",
      "assets/TH_Converted.mp3", `videos/${episode}/build/transcript/audio.json`,
      ...["script.md", "narration.txt", "beats.json", "sources.json", "pronunciations.json", "authoring_manifest.json", "standards_preflight.json"].map(name => `scripts/${episode}/${name}`)])
      assert.ok(fs.existsSync(path.join(root, relative)), `P00 retained input exists: ${relative}`);
    const second = runAuthoredIntake({root, jobDir, transcribe: () => { throw new Error("must reuse the transcript"); }});
    assert.deepEqual([second.intake, second.transcript, transcribed], ["reused", "reused", 1]);

    const calls = [];
    const startup = pipelineStartup({root, job: {...job, episode}, launcher: {run: call => { calls.push(call); return {status: 0}; }}});
    assert.equal(startup.ok, true);
    assert.deepEqual(calls.map(call => call.packageScript).slice(0, 1), ["intake:authored"]);
    assert.deepEqual(calls[0].argv, ["--job", `production/jobs/${job.jobId}`]);
    assert.equal(calls.length, 2, "P00 is dispatched after the intake");
    const failed = pipelineStartup({root, job: {...job, episode}, launcher: {run: call => call.packageScript === "intake:authored" ? {status: 1} : {status: 0}}});
    assert.equal(failed.ok, false, "a failed intake stops startup before P00");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

function testRefusals() {
  const {root, put} = fixture();
  try {
    authorPackage(root);
    makeAudio(root);
    const {job, jobDir, supervisor} = claim(root);
    put(`production/reservations/${episode}/reservation.json`, {episode, jobId: "someone-else", reservedAt: "2026-10-21T00:00:00.000Z"});
    assert.throws(() => supervisor.explicitEpisodeUnreserved({}, job, jobDir), /reserved by someone-else/);
    fs.rmSync(path.join(root, "production", "reservations"), {recursive: true, force: true});
    put(`videos/${episode}/build/old.json`, "{}");
    assert.throws(() => supervisor.explicitEpisodeUnreserved({}, job, jobDir), /production output/);
    fs.rmSync(path.join(root, "videos", episode, "build"), {recursive: true, force: true});
    supervisor.reserve({}, job, {authoredVerified: true});
    const narration = path.join(root, "scripts", episode, "narration.txt"), original = fs.readFileSync(narration);
    fs.writeFileSync(narration, `${original.toString("utf8")}Drift.\n`);
    assert.throws(() => runAuthoredIntake({root, jobDir, transcribe: stubTranscribe}), /narration\.txt bound by authoring_manifest/);
    fs.writeFileSync(narration, original);
    fs.appendFileSync(path.join(jobDir, "script.md"), "\nTampered.\n");
    assert.throws(() => verifyAuthoredJob({root, jobDir, job}), /script differs from its publish receipt/);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

// 2026-10-22 EP001: the P branch of runStageBoundary went straight to P00 readiness, so a fresh A06 job never got its state,
// reservation or bound intake and readiness could never pass. pPipelineStartup runs that startup before readiness.
function testPBranchStartup() {
  const {root} = fixture();
  try {
    authorPackage(root);
    makeAudio(root);
    const {job, jobDir, supervisor} = claim(root);
    const patches = [], intakes = [];
    supervisor.instanceId = "fixture";
    supervisor.processId = process.pid;
    fs.mkdirSync(path.join(jobDir, ".supervisor-lease"), {recursive: true});
    fs.writeFileSync(path.join(jobDir, ".supervisor-lease", "owner.json"), JSON.stringify({instanceId: "fixture", pid: process.pid, heartbeatAt: "2026-10-21T00:00:00.000Z"}));
    supervisor.now = () => Date.parse("2026-10-21T00:00:00.000Z");
    supervisor.persist = (dir, value, patch) => { patches.push(patch); value.state = {...(value.state || {}), ...patch}; };
    supervisor.executor = {pipelineIntake: args => { intakes.push(args.job.jobId); return {ok: true, intake: "bound"}; }};
    assert.equal(supervisor.pPipelineStartup({dir: jobDir, job, policy: {}}), null, "startup completes");
    assert.equal(JSON.parse(fs.readFileSync(path.join(root, "production", "reservations", episode, "reservation.json"), "utf8")).jobId, job.jobId, "the authored episode is reserved");
    assert.deepEqual(intakes, [job.jobId], "the authored intake runs once");
    assert.equal(patches[0].status, "claimed", "the claimed state exists before readiness");
    assert.equal(job.state.startupComplete, true);
    assert.equal("failure" in job.state, false, "a clean startup writes no failure field");

    const failing = {...job, state: {}}, failedPatches = [];
    supervisor.persist = (dir, value, patch) => { failedPatches.push(patch); value.state = {...(value.state || {}), ...patch}; };
    supervisor.executor = {pipelineIntake: () => ({ok: false, classification: "episode-repairable", error: "transcription failed"})};
    const failed = supervisor.pPipelineStartup({dir: jobDir, job: failing, policy: {}});
    assert.equal(failed.reason, "transcription failed");
    assert.notEqual(failing.state.startupComplete, true, "a failed intake never marks startup complete");
    supervisor.executor = {pipelineIntake: () => { throw new Error("an unchanged startup failure must not retry"); }};
    assert.equal(supervisor.pPipelineStartup({dir: jobDir, job: failing, policy: {}}).reason, "unchanged-startup-failure");

    fs.writeFileSync(path.join(jobDir, ".supervisor-lease", "owner.json"), JSON.stringify({instanceId: "peer", pid: 404, heartbeatAt: "2026-10-21T00:00:00.000Z"}));
    const before = patches.length + failedPatches.length;
    assert.equal(supervisor.pPipelineStartup({dir: jobDir, job: {...job, state: {}}, policy: {}}).status, "leased", "a lost lease stops startup");
    assert.equal(patches.length + failedPatches.length, before, "a lost lease mutates nothing");

    const source = fs.readFileSync(path.join(engineRoot, "build", "tools", "lib", "autopilot_supervisor.mjs"), "utf8");
    const startupAt = source.indexOf("this.pPipelineStartup({dir,job,policy})"), readinessAt = source.indexOf("this.inspectPReadiness({root:this.root,episode:job.episode");
    assert.ok(startupAt > 0 && readinessAt > startupAt, "the P branch runs startup before P00 readiness");
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
}

testHappyPath();
testRefusals();
testPBranchStartup();
console.log("test_authored_handoff: all assertions passed");
