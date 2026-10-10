// P02 must bind the engine commit P00 froze (the channel checkout's own HEAD), not the HEAD of the dev engine repo a
// channel's build/channel_project.json points at. Following the pointer failed every live P02 as stale (2026-10-10).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawnSync} from "node:child_process";
import {adaptRetainedS05, assertNarrationTimingSource, writeNarrationAlignmentArtifact} from "./lib/narration_alignment.mjs";

const EPISODE = `EP${"9".repeat(2)}1`;
function git(cwd, args) {
  const result = spawnSync("git", args, {cwd, encoding: "utf8", windowsHide: true, shell: false});
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}
function repo(dir, marker) {
  fs.mkdirSync(dir, {recursive: true});
  git(dir, ["init", "-q"]);
  fs.writeFileSync(path.join(dir, "marker.txt"), marker);
  git(dir, ["add", "marker.txt"]);
  git(dir, ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", marker]);
  return git(dir, ["rev-parse", "HEAD"]).toLowerCase();
}

const base = fs.mkdtempSync(path.join(os.tmpdir(), "p02-engine-commit-"));
try {
  const engine = path.join(base, "engine"), channel = path.join(base, "channel");
  const engineHead = repo(engine, "engine"), channelHead = repo(channel, "channel");
  assert.notEqual(engineHead, channelHead);
  fs.mkdirSync(path.join(channel, "build"), {recursive: true});
  fs.writeFileSync(path.join(channel, "build", "channel_project.json"), JSON.stringify({schemaVersion: 1, slug: "fixture", engineRoot: engine}));
  const audioFile = path.join(channel, "voice.mp3");
  fs.writeFileSync(audioFile, "fixture retained voice bytes");
  const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
  const transcript = {audioSha256: audioHash, audioDurationMs: 4000, sampleRateHz: 48000, audioFile: "voice.mp3",
    words: [{text: "Hoover", start: 0.1, end: 0.5, confidence: 0.99}, {text: "Dam.", start: 0.6, end: 1.0, confidence: 0.99}]};
  const transcriptFile = path.join(channel, "videos", EPISODE, "build", "transcript", "audio.json");
  fs.mkdirSync(path.dirname(transcriptFile), {recursive: true});
  fs.writeFileSync(transcriptFile, JSON.stringify(transcript));
  const publish = engineCommit => writeNarrationAlignmentArtifact({root: channel, episode: EPISODE,
    artifact: adaptRetainedS05({transcript, audio: {sha256: audioHash, durationMs: 4000, sampleRateHz: 48000}, chapters: [], episodeId: EPISODE, engineCommit})});

  publish(channelHead);
  assert.doesNotThrow(() => assertNarrationTimingSource({root: channel, episode: EPISODE, expectedAudioHash: audioHash}),
    "an alignment bound to the channel checkout HEAD (P00 runConfig.engineCommit) is current");
  publish(engineHead);
  assert.throws(() => assertNarrationTimingSource({root: channel, episode: EPISODE, expectedAudioHash: audioHash}),
    error => error.code === "NARRATION_ALIGNMENT_STALE", "an alignment bound to another checkout's HEAD stays stale");
  console.log("test_p02_engine_commit_identity: PASS");
} finally {
  fs.rmSync(base, {recursive: true, force: true});
}
