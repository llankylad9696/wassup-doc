// Authored job intake (W703, plan/orders/W703/W703.opus.md D): the hand-off from an A06-published authoring job to P00.
// P00 binds the S04 intake (reservation, intake record, current input binding, assets/TH_Converted.mp3) and the S05
// transcript (videos/EP###/build/transcript/audio.json). For an authored job nothing else produces them, so the supervisor
// runs this step before P00. It is idempotent: a bound intake and a transcript of the same audio bytes are reused.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {prepareEpisodeIntake, readCurrentInputBinding} from "./episode_intake.mjs";

const TOOLS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/u, ""));

export function isAuthoredJob(job) {
  return job?.origin?.kind === "authored" && typeof job.origin.publishReceipt === "string" && job.origin.publishReceipt.length > 0;
}

/** Throws unless the job's A06 publish receipt binds this job and its audio/script bytes. */
export function verifyAuthoredJob({root, jobDir, job}) {
  if (!isAuthoredJob(job)) throw new Error("job is not an authored (A06) job");
  const episode = String(job.episode || "").toUpperCase();
  const receiptFile = path.resolve(root, job.origin.publishReceipt);
  if (!receiptFile.startsWith(`${path.resolve(root)}${path.sep}`) || !fs.existsSync(receiptFile)) throw new Error(`authored job publish receipt is missing: ${job.origin.publishReceipt}`);
  const receipt = readJson(receiptFile);
  if (receipt.jobId !== job.jobId || String(receipt.episode || "").toUpperCase() !== episode) throw new Error("authored job publish receipt names another job or episode");
  const audio = path.join(jobDir, job.inputs?.audio || ""), script = path.join(jobDir, job.inputs?.script || "");
  if (!fs.existsSync(audio) || sha256File(audio) !== receipt.audioSha256) throw new Error("authored job audio differs from its publish receipt");
  if (!fs.existsSync(script) || sha256File(script) !== receipt.scriptSha256) throw new Error("authored job script differs from its publish receipt");
  return {episode, receipt, audio, script};
}

function channelName(root) {
  const text = fs.readFileSync(path.join(root, "production", "CHANNEL_PROFILE.md"), "utf8");
  const match = text.match(/^[-*]\s*Name:\s*(.+?)\s*$/mu);
  if (!match) throw new Error("production/CHANNEL_PROFILE.md has no '- Name:' line");
  return match[1];
}

function narrationLanguage(root) {
  const file = path.join(root, "build", "config", "narration_profile.json");
  if (!fs.existsSync(file)) return null;
  const language = readJson(file).language;
  return typeof language === "string" && language.trim() ? language.trim() : null;
}

export function transcriptCurrent(root, episode) {
  const transcript = path.join(root, "videos", episode, "build", "transcript", "audio.json"), audio = path.join(root, "assets", "TH_Converted.mp3");
  if (!fs.existsSync(transcript) || !fs.existsSync(audio)) return false;
  try { return readJson(transcript).audioSha256 === sha256File(audio); } catch { return false; }
}

export function defaultTranscribe({root, episode, language}) {
  const args = [path.join(TOOLS, "transcribe_aai.mjs"), "assets/TH_Converted.mp3", "--output_dir", `videos/${episode}/build/transcript/`];
  if (language) args.push("--language", language);
  const result = spawnSync(process.execPath, args, {cwd: root, stdio: "inherit", env: process.env, windowsHide: true});
  if (result.status !== 0) throw new Error(`AssemblyAI transcription failed (exit ${result.status ?? result.signal}); no fallback`);
}

export function runAuthoredIntake({root = process.cwd(), jobDir, transcribe = defaultTranscribe} = {}) {
  const job = readJson(path.join(jobDir, "job.json"));
  const {episode, audio, script} = verifyAuthoredJob({root, jobDir, job});
  const binding = readCurrentInputBinding(root);
  const bound = binding?.status === "bound" && binding.episode === episode && binding.jobId === job.jobId &&
    binding.audio.sha256 === sha256File(audio) && binding.script.sha256 === sha256File(script) &&
    fs.existsSync(path.join(root, "build", "intake", `${episode}.json`));
  let intake = "reused";
  if (!bound) {
    prepareEpisodeIntake({root, episode, audioSource: audio, scriptSource: script, channel: channelName(root),
      supervisor: {jobId: job.jobId, sourceAudio: job.inputs.audio, sourceScript: job.inputs.script}, authoredNarration: true});
    intake = "bound";
  }
  let transcript = "reused";
  if (!transcriptCurrent(root, episode)) {
    transcribe({root, episode, language: narrationLanguage(root)});
    if (!transcriptCurrent(root, episode)) throw new Error("transcription did not produce a transcript of the bound audio");
    transcript = "transcribed";
  }
  return {episode, jobId: job.jobId, intake, transcript};
}
