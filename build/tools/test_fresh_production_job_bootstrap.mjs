#!/usr/bin/env node
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {AutopilotSupervisor, validateManifest} from "./lib/autopilot_supervisor.mjs";
import {publishProductionJob, validateProductionJobSubmission} from "./lib/production_job_submission.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const portableEpisode = `EP${777}`;
const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const put = (root, relative, value) => {
  const file = path.join(root, ...relative.split("/"));
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, value);
  return file;
};
const temp = label => fs.mkdtempSync(path.join(os.tmpdir(), `${label}-`));
const clean = root => fs.rmSync(root, {recursive: true, force: true});
const seedProfilePack = (root, channelName = "Portable Submit Channel") => {
  const profile = put(root, "production/CHANNEL_PROFILE.md", `# Channel profile\n\n- Name: ${channelName}\n- Format: portable test\n`);
  const intelligence = put(root, "build/intelligence/channel_profile.json", JSON.stringify({niche_id:"portable-submit",domain_strategy:"portable-submit",format_id:"fixture",audience:{language:"en",region:"ZZ"}}));
  const receipt = {
    schemaVersion:1,kind:"profile-pack-workspace-initialization",realCanaryProof:false,packId:"portable-submit-pack",channelId:"portable-submit-channel",channelName,packSha256:"a".repeat(64),sourceLabel:"test",creativeContractSha256:"b".repeat(64),initializedAt:"2026-09-03T00:00:00.000Z",
    outputs:[{path:"build/intelligence/channel_profile.json",sha256:sha(intelligence)},{path:"production/CHANNEL_PROFILE.md",sha256:sha(profile)}],
  };
  put(root, "build/intelligence/profile_pack_receipt.json", `${JSON.stringify(receipt,null,2)}\n`);
  return receipt;
};
const policy = {intakeRoot:"production/inbox", activeRoot:"production/jobs", completedRoot:"production/completed", retryLimit:3, noProgressLimit:2, leaseTimeoutSeconds:30};

const packageJson = JSON.parse(fs.readFileSync(path.join(repo, "package.json"), "utf8").replace(/^\uFEFF/, ""));
assert.match(packageJson.scripts?.["production:submit"] || "", /stage_runner\.mjs production-job-submit .*production_submit\.mjs/, "channel-neutral public job publisher route exists behind the atomic stage wrapper");
const publisherSource = fs.readFileSync(path.join(repo, "build/tools/lib/production_job_submission.mjs"), "utf8");
assert.doesNotMatch(publisherSource, /Grocery|EP0{2}2/, "generic publisher has no real-channel or episode coupling");
const operatorSource = fs.readFileSync(path.join(repo, "build/tools/lib/operator_control.mjs"), "utf8");
assert.match(operatorSource, /\["run-once",\s*"refresh-cursor"\]/, "publisher does not create a second operator mutation model");

// Explicit episode: payload is hidden until complete, hashes are exact, manifest is supervisor-compatible,
// and the existing supervisor can atomically claim the published job without publisher-owned reservation.
{
  const root = temp("production-submit-explicit");
  try {
    seedProfilePack(root);
    const audioBytes = Buffer.from([0, 1, 2, 3, 4, 255, 128, 64]);
    const scriptBytes = Buffer.from("Portable production script. ".repeat(30));
    const audio = put(root, "source/final.mp3", audioBytes);
    const script = put(root, "source/final.md", scriptBytes);
    let observed = false;
    const receipt = publishProductionJob({
      root, jobId: "portable-job-777", episode: portableEpisode.toLowerCase(), audio, script,
      _beforePublish: ({inbox, staging, target, manifest}) => {
        observed = true;
        assert.equal(path.basename(staging).startsWith(".incoming-"), true, "staging directory is hidden");
        assert.equal(fs.existsSync(target), false, "visible target is absent until final rename");
        const visible = fs.readdirSync(inbox, {withFileTypes:true}).filter(entry => entry.isDirectory() && !entry.name.startsWith("."));
        assert.equal(visible.length, 0, "no incomplete visible inbox directory is exposed before publication");
        assert.equal(fs.existsSync(path.join(staging, "narration.mp3")), true);
        assert.equal(fs.existsSync(path.join(staging, "script.md")), true);
        assert.equal(fs.existsSync(path.join(staging, "job.json")), true, "manifest is present only after payload staging completed");
        assert.equal(manifest.episode, portableEpisode);
      },
    });
    assert.equal(observed, true);
    assert.equal(receipt.episode, portableEpisode);
    assert.equal(receipt.inputs.audio.sha256, sha(audio));
    assert.equal(receipt.inputs.script.sha256, sha(script));
    const published = path.join(root, "production/inbox/portable-job-777");
    assert.equal(sha(path.join(published, "narration.mp3")), sha(audio), "published audio bytes are exact");
    assert.equal(sha(path.join(published, "script.md")), sha(script), "published script bytes are exact");
    const manifest = validateManifest(root, published);
    assert.deepEqual(manifest, {jobId:"portable-job-777", episode:portableEpisode, inputs:{audio:"narration.mp3", script:"script.md"}}, "published manifest stays on canonical supervisor schema");
    assert.equal(fs.existsSync(path.join(root, "production/reservations")), false, "publisher owns no episode reservation");
    const supervisor = new AutopilotSupervisor({root, executor:{}, reasoningAdapter:{}, instanceId:"bootstrap-claim-test"});
    const claimed = supervisor.claim(policy, {episode:portableEpisode, jobId:"portable-job-777"});
    assert.equal(claimed, path.join(root, "production/jobs/portable-job-777"), "existing supervisor claims the published job");
    assert.equal(fs.existsSync(path.join(root, "production/inbox/portable-job-777")), false);
    assert.equal(fs.existsSync(path.join(root, "production/jobs/portable-job-777/job.json")), true);
  } finally { clean(root); }
}

// Episode omission remains supported for supervisor-owned reservation later in the lifecycle.
{
  const root = temp("production-submit-autoepisode");
  try {
    seedProfilePack(root);
    const audio = put(root, "source/final.mp3", "audio-no-episode");
    const script = put(root, "source/final.txt", "Final script text. ".repeat(40));
    const receipt = publishProductionJob({root, jobId:"portable-auto-episode", audio, script});
    assert.equal(receipt.episode, null);
    const manifest = validateManifest(root, path.join(root, "production/inbox/portable-auto-episode"));
    assert.equal("episode" in manifest, false, "publisher leaves episode absent when not supplied");
    assert.equal(manifest.inputs.script, "script.txt");
    assert.equal(fs.existsSync(path.join(root, "production/reservations")), false);
  } finally { clean(root); }
}

// Collision policy is explicit fail-closed, including exact duplicates and visible partial/foreign targets.
{
  const root = temp("production-submit-collision");
  try {
    seedProfilePack(root);
    const audio = put(root, "source/final.mp3", "audio-collision");
    const script = put(root, "source/final.md", "Collision script. ".repeat(40));
    publishProductionJob({root, jobId:"duplicate-job", episode:portableEpisode, audio, script});
    assert.throws(() => publishProductionJob({root, jobId:"duplicate-job", episode:portableEpisode, audio, script}), /duplicate submission is refused/);
    put(root, "production/inbox/foreign-partial/sentinel.bin", "foreign");
    assert.throws(() => publishProductionJob({root, jobId:"foreign-partial", audio, script}), /target already exists/);
    assert.equal(fs.readFileSync(path.join(root, "production/inbox/foreign-partial/sentinel.bin"), "utf8"), "foreign", "foreign partial target is untouched");
  } finally { clean(root); }
}

// Identity, traversal, extension and file checks happen before publication.
{
  const root = temp("production-submit-validation");
  try {
    const audio = put(root, "source/final.mp3", "audio-validation");
    const script = put(root, "source/final.md", "Validation script. ".repeat(40));
    assert.throws(() => publishProductionJob({root, jobId:"valid-job", audio, script}), /valid initialized ProfilePack/, "publisher refuses to create an inbox job before channel/ProfilePack provenance is initialized");
    assert.equal(fs.existsSync(path.join(root, "production/inbox")), false, "missing ProfilePack refusal creates no inbox state");
    seedProfilePack(root);
    for (const jobId of ["../escape", "..\\escape", "a.b", "x", "/absolute"]) {
      assert.throws(() => validateProductionJobSubmission({jobId, audio, script}), /jobId/);
    }
    assert.throws(() => validateProductionJobSubmission({jobId:"valid-job", episode:"777", audio, script}), /episode/);
    const wav = put(root, "source/final.wav", "not-mp3");
    const html = put(root, "source/final.html", "not-script");
    assert.throws(() => validateProductionJobSubmission({jobId:"valid-job", audio:wav, script}), /final MP3/);
    assert.throws(() => validateProductionJobSubmission({jobId:"valid-job", audio, script:html}), /Markdown/);
    assert.throws(() => validateProductionJobSubmission({jobId:"valid-job", audio:path.join(root,"missing.mp3"), script}), /existing file/);
    assert.equal(fs.existsSync(path.join(root, "production/inbox")), false, "invalid submission creates no inbox state");
    assert.equal(fs.existsSync(path.join(root, "escape")), false, "traversal creates no outside target");
  } finally { clean(root); }
}

// Exercise the actual CLI front door, not only the module.
{
  const root = temp("production-submit-cli");
  try {
    seedProfilePack(root);
    const audio = put(root, "source/final.mp3", "audio-cli");
    const script = put(root, "source/final.md", "CLI script. ".repeat(60));
    const cli = path.join(repo, "build/tools/production_submit.mjs");
    const result = spawnSync(process.execPath, [cli, "--job-id", "cli-job-777", "--episode", portableEpisode, "--audio", audio, "--script", script], {cwd:root, encoding:"utf8", windowsHide:true, shell:false});
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const receipt = JSON.parse(result.stdout);
    assert.equal(receipt.jobId, "cli-job-777");
    assert.equal(receipt.episode, portableEpisode);
    assert.equal(fs.existsSync(path.join(root, "production/inbox/cli-job-777/job.json")), true);
  } finally { clean(root); }
}

console.log("test_fresh_production_job_bootstrap: PASS (generic atomic publish, exact bytes, optional episode, collisions, validation, supervisor claim)");
