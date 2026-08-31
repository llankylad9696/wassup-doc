#!/usr/bin/env node
/**
 * test_cross_channel_portability.mjs
 * Tests channel/profile/episode initialization and repeatability without modifying production state.
 * Creates a synthetic documentary channel with a fresh episode identity.
 * Uses synthetic episode identities to avoid production-fixture coupling.
 * Verifies independent workspace bindings across Grocery and Documentary channels.
 * Exercises semantic restart idempotency without mutating production state.
 * Verifies identity binding, restart idempotence, and cross-channel independence.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CURRENT_INPUT_BINDING, prepareEpisodeIntake } from "./lib/episode_intake.mjs";

const sha = (value) => crypto.createHash("sha256").update(value).digest("hex");

// Documentary profile (not Grocery)
const DOCUMENTARY_PROFILE = `# Channel profile

- Name: Documentary Test
- Format: evidence-led documentary narrative
- Market: Test fixture
- Primary audience: portable test
- Runtime: 30-45 minutes
- Voice: factual, analytical, archive-sensitive
`;

const DOCUMENTARY_EPISODE = "EP" + String(103).padStart(3, "0"); // Fresh synthetic identity
const GROCERY_PROFILE_PATH = "production/CHANNEL_PROFILE.md";
const MINIMUM_SCRIPT = "Script content. ".repeat(50); // > 500 chars

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "cross-channel-test-"));
const put = (root, file, value) => {
  const target = path.join(root, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, value);
  return target;
};

const cleanup = (root) => fs.rmSync(root, { recursive: true, force: true });

// Test 1: Synthetic documentary channel initialization
{
  const root = temp();
  const jobId = "doc-job-1";
  const audioData = "documentary-audio-content-ep103";
  const scriptData = MINIMUM_SCRIPT;

  // Set up documentary channel
  put(root, "production/CHANNEL_PROFILE.md", DOCUMENTARY_PROFILE);
  put(root, `production/reservations/${DOCUMENTARY_EPISODE}/reservation.json`, JSON.stringify({ episode: DOCUMENTARY_EPISODE, jobId }));

  // Create job directory
  const jobDir = put(root, `production/jobs/${jobId}/job.json`, JSON.stringify({
    jobId,
    episode: DOCUMENTARY_EPISODE,
    inputs: { audio: "narration.mp3", script: "script.md" },
  }));

  const audioFile = put(root, `production/jobs/${jobId}/narration.mp3`, audioData);
  const scriptFile = put(root, `production/jobs/${jobId}/script.md`, scriptData);

  const profile = {
    path: "production/CHANNEL_PROFILE.md",
    sha256: sha(DOCUMENTARY_PROFILE),
    channel: "Documentary Test",
  };

  // Initialize episode
  prepareEpisodeIntake({
    root,
    episode: DOCUMENTARY_EPISODE,
    audioSource: audioFile,
    scriptSource: scriptFile,
    channel: "Documentary Test",
    profile,
    supervisor: {
      jobId,
      sourceAudio: "narration.mp3",
      sourceScript: "script.md",
      engineIdentity: "test-fixture",
    },
  });

  // Verify outputs exist
  const binding = JSON.parse(fs.readFileSync(path.join(root, CURRENT_INPUT_BINDING), "utf8"));
  assert.equal(binding.episode, DOCUMENTARY_EPISODE, "Episode binding matches documentary fixture");
  assert.equal(binding.profile.channel, "Documentary Test", "Channel binding is Documentary Test");
  assert.equal(binding.jobId, jobId, "Job ID is preserved");
  assert.equal(binding.status, "bound", "Binding status is bound");

  const globalAudio = path.join(root, "assets/TH_Converted.mp3");
  assert(fs.existsSync(globalAudio), "Global audio artifact exists");
  assert.equal(
    sha(fs.readFileSync(globalAudio)),
    sha(audioData),
    "Global audio content matches input"
  );

  const scriptPath = path.join(root, `scripts/${DOCUMENTARY_EPISODE}/script.md`);
  assert(fs.existsSync(scriptPath), "Script artifact exists");
  assert.equal(
    sha(fs.readFileSync(scriptPath)),
    sha(scriptData),
    "Script content matches input"
  );

  const intakeRecord = JSON.parse(
    fs.readFileSync(path.join(root, `build/intake/${DOCUMENTARY_EPISODE}.json`), "utf8")
  );
  assert.equal(intakeRecord.episode, DOCUMENTARY_EPISODE, "Intake record episode matches");
  assert.equal(intakeRecord.channel, "Documentary Test", "Intake record channel matches");

  console.log("✓ Documentary channel initialization successful");

  // Test 2: Restart repeatability (idempotence)
  {
    const beforeAudio = fs.readFileSync(globalAudio);
    const beforeBinding = JSON.parse(fs.readFileSync(path.join(root, CURRENT_INPUT_BINDING), "utf8")); delete beforeBinding.preparedAt;
    const beforeMtime = fs.statSync(globalAudio).mtimeMs;

    prepareEpisodeIntake({
      root,
      episode: DOCUMENTARY_EPISODE,
      audioSource: audioFile,
      scriptSource: scriptFile,
      channel: "Documentary Test",
      profile,
      supervisor: {
        jobId,
        sourceAudio: "narration.mp3",
        sourceScript: "script.md",
        engineIdentity: "test-fixture",
      },
    });

    const afterAudio = fs.readFileSync(globalAudio);
    const afterBinding = JSON.parse(fs.readFileSync(path.join(root, CURRENT_INPUT_BINDING), "utf8")); delete afterBinding.preparedAt;
    const afterMtime = fs.statSync(globalAudio).mtimeMs;

    assert.deepEqual(beforeAudio, afterAudio, "Audio bytes unchanged on restart");
    assert.deepEqual(beforeBinding, afterBinding, "Binding unchanged on restart");
    assert.equal(beforeMtime, afterMtime, "Audio mtime unchanged on restart");

    console.log("✓ Restart repeatability verified (idempotent)");
  }

  cleanup(root);
}

// Test 3: Cross-channel independence (Grocery vs Documentary)
{
  const root = temp();

  // Initialize Grocery Verdict episode first
  const groceryJobId = "gv-job-1";
  const groceryEpisode = "EP" + String(102).padStart(3, "0");
  const groceryAudio = "grocery-audio";
  const groceryScript = MINIMUM_SCRIPT;

  put(root, "production/CHANNEL_PROFILE.md", "- Name: Grocery Verdict\n- Format: consumer investigation\n");
  put(root, `production/reservations/${groceryEpisode}/reservation.json`, JSON.stringify({ episode: groceryEpisode, jobId: groceryJobId }));
  put(root, `production/jobs/${groceryJobId}/job.json`, JSON.stringify({
    jobId: groceryJobId,
    episode: groceryEpisode,
    inputs: { audio: "narration.mp3", script: "script.md" },
  }));
  const groceryAudioFile = put(root, `production/jobs/${groceryJobId}/narration.mp3`, groceryAudio);
  const groceryScriptFile = put(root, `production/jobs/${groceryJobId}/script.md`, groceryScript);

  const groceryProfile = {
    path: "production/CHANNEL_PROFILE.md",
    sha256: sha("- Name: Grocery Verdict\n- Format: consumer investigation\n"),
    channel: "Grocery Verdict",
  };

  prepareEpisodeIntake({
    root,
    episode: groceryEpisode,
    audioSource: groceryAudioFile,
    scriptSource: groceryScriptFile,
    channel: "Grocery Verdict",
    profile: groceryProfile,
    supervisor: {
      jobId: groceryJobId,
      sourceAudio: "narration.mp3",
      sourceScript: "script.md",
      engineIdentity: "test-fixture",
    },
  });

  const groceryBinding = JSON.parse(fs.readFileSync(path.join(root, CURRENT_INPUT_BINDING), "utf8"));
  assert.equal(groceryBinding.episode, groceryEpisode);
  assert.equal(groceryBinding.profile.channel, "Grocery Verdict");

  // Complete Grocery fixture before independent Documentary workspace
  put(root, "production/completed/gv-job-1/job.json", JSON.stringify({ jobId: groceryJobId, state: { status: "completed" } }));

  const docRoot = temp();
  // Now initialize Documentary episode
  const docJobId = "doc-job-2";
  const docAudio = "documentary-audio-distinct";
  const docScript = MINIMUM_SCRIPT;

  put(docRoot, "production/CHANNEL_PROFILE.md", DOCUMENTARY_PROFILE);
  put(docRoot, `production/reservations/${DOCUMENTARY_EPISODE}/reservation.json`, JSON.stringify({ episode: DOCUMENTARY_EPISODE, jobId: docJobId }));
  put(docRoot, `production/jobs/${docJobId}/job.json`, JSON.stringify({
    jobId: docJobId,
    episode: DOCUMENTARY_EPISODE,
    inputs: { audio: "narration.mp3", script: "script.md" },
  }));
  const docAudioFile = put(docRoot, `production/jobs/${docJobId}/narration.mp3`, docAudio);
  const docScriptFile = put(docRoot, `production/jobs/${docJobId}/script.md`, docScript);

  const docProfile = {
    path: "production/CHANNEL_PROFILE.md",
    sha256: sha(DOCUMENTARY_PROFILE),
    channel: "Documentary Test",
  };

  prepareEpisodeIntake({
    root: docRoot,
    episode: DOCUMENTARY_EPISODE,
    audioSource: docAudioFile,
    scriptSource: docScriptFile,
    channel: "Documentary Test",
    profile: docProfile,
    supervisor: {
      jobId: docJobId,
      sourceAudio: "narration.mp3",
      sourceScript: "script.md",
      engineIdentity: "test-fixture",
    },
  });

  const docBinding = JSON.parse(fs.readFileSync(path.join(docRoot, CURRENT_INPUT_BINDING), "utf8"));
  assert.equal(docBinding.episode, DOCUMENTARY_EPISODE, "Documentary episode different from Grocery");
  assert.equal(docBinding.profile.channel, "Documentary Test", "Documentary channel different from Grocery");
  assert.notEqual(docBinding.jobId, groceryJobId, "Documentary job independent from Grocery");

  // Verify intake records are separate
  const groceryIntake = JSON.parse(fs.readFileSync(path.join(root, `build/intake/${groceryEpisode}.json`), "utf8"));
  const docIntake = JSON.parse(fs.readFileSync(path.join(docRoot, `build/intake/${DOCUMENTARY_EPISODE}.json`), "utf8"));

  assert.equal(groceryIntake.profile.channel, "Grocery Verdict", "Grocery intake preserves channel identity");
  assert.equal(docIntake.profile.channel, "Documentary Test", "Documentary intake preserves channel identity"); assert.notDeepEqual(groceryIntake, docIntake, "Intake records are distinct");

  console.log("✓ Cross-channel independence verified");

  cleanup(docRoot); cleanup(root);
}

// Test 4: Profile/channel binding robustness
{
  const root = temp();
  const jobId = "test-job-4";
  const episode = "EP" + String(104).padStart(3, "0");
  const audio = "test-audio";
  const script = MINIMUM_SCRIPT;

  put(root, "production/CHANNEL_PROFILE.md", DOCUMENTARY_PROFILE);
  put(root, `production/reservations/${episode}/reservation.json`, JSON.stringify({ episode, jobId }));
  put(root, `production/jobs/${jobId}/job.json`, JSON.stringify({
    jobId,
    episode,
    inputs: { audio: "narration.mp3", script: "script.md" },
  }));

  const audioFile = put(root, `production/jobs/${jobId}/narration.mp3`, audio);
  const scriptFile = put(root, `production/jobs/${jobId}/script.md`, script);

  const profile = {
    path: "production/CHANNEL_PROFILE.md",
    sha256: sha(DOCUMENTARY_PROFILE),
    channel: "Documentary Test",
  };

  // First initialization
  prepareEpisodeIntake({
    root,
    episode,
    audioSource: audioFile,
    scriptSource: scriptFile,
    channel: "Documentary Test",
    profile,
    supervisor: { jobId, sourceAudio: "narration.mp3", sourceScript: "script.md", engineIdentity: "test-fixture" },
  });

  const binding1 = JSON.parse(fs.readFileSync(path.join(root, CURRENT_INPUT_BINDING), "utf8"));

  // Second initialization with same inputs
  prepareEpisodeIntake({
    root,
    episode,
    audioSource: audioFile,
    scriptSource: scriptFile,
    channel: "Documentary Test",
    profile,
    supervisor: { jobId, sourceAudio: "narration.mp3", sourceScript: "script.md", engineIdentity: "test-fixture" },
  });

  const binding2 = JSON.parse(fs.readFileSync(path.join(root, CURRENT_INPUT_BINDING), "utf8"));

  delete binding1.preparedAt; delete binding2.preparedAt; assert.deepEqual(binding1, binding2, "Profile binding stable across restarts");
  assert.equal(binding1.profile.channel, binding2.profile.channel, "Channel binding stable");
  assert.equal(binding1.profile.sha256, binding2.profile.sha256, "Profile hash stable");

  console.log("✓ Profile/channel binding robustness verified");

  cleanup(root);
}

console.log(
  "test_cross_channel_portability: PASS (synthetic channels and episodes, restart repeatability, cross-channel independence, profile binding)"
);
