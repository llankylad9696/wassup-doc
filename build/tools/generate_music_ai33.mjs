#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createAi33Client} from "./lib/ai33_client.mjs";
import {readJson, writeJson, safeName, timestamp, sha256File} from "./lib/files.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {validateMusicPlan} from "./validate_music_plan.mjs";
import {channelFraming} from "./lib/channel_framing.mjs";

const ROOT = process.cwd();
const FRAMING = channelFraming(ROOT);
const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : ""; };
const applying = args.includes("--apply-selections");
const planValue = value("--plan");
if (!planValue || !fs.existsSync(path.resolve(ROOT, planValue))) throw new Error("Usage: npm run music -- --plan build/music_plan.json [--candidates-per-cue 2] OR npm run music:apply -- --plan build/music_plan.json");
requireProductionReady(ROOT, "full");
const planFile = path.resolve(ROOT, planValue);
const plan = readJson(planFile);
const validation = validateMusicPlan(plan, ROOT);
const policy = readJson(path.join(ROOT, "build", "config", "music_scoring_policy.json"));
const reviewDir = path.join(ROOT, "assets", "audio", "music", "_review");
const candidatesDir = path.join(reviewDir, "candidates");
const candidatesFile = path.join(reviewDir, "candidates.json");
const selectionsFile = path.join(reviewDir, "selections.json");
const selectedDir = path.join(ROOT, "assets", "audio", "music");
const attestationFile=path.join(reviewDir,"review_attestation.json"),runId=String(process.env.STAGE_RUN_ID||""),agent=String(process.env.PRODUCTION_AGENT||"unknown").toLowerCase();
if(!runId)throw new Error("music production requires a machine-issued stage run");
fs.mkdirSync(reviewDir, {recursive: true});
const generatedCues = (plan.cues || []).filter(item => item.mode === "suno-generated");

function cuePrompt(cue) {
  const motif = `${cue.motifId} in continuity group ${cue.continuityGroup}`;
  const prompt = [
    // "documentary" was hardcoded here (2026-08-06): every channel on this pipeline got documentary
    // underscore regardless of format, so a true-crime or explainer episode was scored and generated
    // against the wrong genre. The channel's own profile already states its format.
    `Instrumental underscore for ${FRAMING.toneDescriptor}, for: ${cue.narrativeFunction}`,
    `Arc: ${cue.emotionalArc}; intensity ${cue.intensity.start}/10 to ${cue.intensity.peak}/10 to ${cue.intensity.end}/10`,
    `Tempo ${cue.tempoBpm.target} BPM within ${cue.tempoBpm.min}-${cue.tempoBpm.max}; instrumentation: ${cue.instrumentation.join(", ")}`,
    `Motif: ${motif}. Transition in: ${cue.transitionIn}. Transition out: ${cue.transitionOut}`,
    `Narration density: ${cue.narrationDensity}; leave speech frequencies clear`,
    `Avoid: ${cue.avoid.join(", ")}, lyrics, vocals, named-artist imitation, recognizable copyrighted melodies`
  ].join(". ");
  if (prompt.length > 500) throw new Error(`${cue.id}: structured Suno prompt exceeds the 500-character API ceiling; tighten the plan without removing required intent`);
  return prompt;
}

function validateSelection(selection, cue, candidates) {
  const errors = [];
  const scoreFields = validation.scoreFields;
  if (selection?.reviewerRole !== "independent-critic") errors.push("reviewerRole must be independent-critic");
  if (String(selection?.observedMusic || "").length < 40) errors.push("observedMusic must describe what was actually heard");
  if (String(selection?.reason || "").length < 30) errors.push("reason must explain why the selected cue fits this storyboard section");
  for (const field of scoreFields) {
    const score = selection?.scorecard?.[field];
    if (!Number.isFinite(score) || score < policy.policy.minimumReviewScore || score > 10) errors.push(`scorecard.${field} must be ${policy.policy.minimumReviewScore}-10`);
  }
  const pick = candidates.find(candidate => candidate.candidateId === selection?.pick);
  if (!pick) errors.push("pick does not identify a generated candidate");
  const rejectedIds = new Set((selection?.rejected || []).map(item => item.candidateId));
  for (const candidate of candidates) if (candidate.candidateId !== selection?.pick && !rejectedIds.has(candidate.candidateId)) errors.push(`missing comparative rejection for ${candidate.candidateId}`);
  for (const rejected of selection?.rejected || []) if (String(rejected.failedDimension || "").length < 3 || String(rejected.note || "").length < 15) errors.push(`rejection ${rejected.candidateId || "unknown"} lacks failedDimension/note`);
  if (errors.length) throw new Error(`MUSIC SELECTION FAIL ${cue.id}:\n- ${errors.join("\n- ")}`);
  return pick;
}

if (!applying) {
  const requested = Number(value("--candidates-per-cue") || policy.policy.minimumGeneratedCandidatesPerCue);
  if (!Number.isInteger(requested) || requested < policy.policy.minimumGeneratedCandidatesPerCue || requested > policy.policy.maximumGeneratedCandidatesPerCue) throw new Error(`--candidates-per-cue must be ${policy.policy.minimumGeneratedCandidatesPerCue}-${policy.policy.maximumGeneratedCandidatesPerCue}`);
  // Owned music and intentional silence are complete production decisions, not a reason to open
  // a paid generation client. Still write the empty, plan-bound candidate manifest so the normal
  // independent-review/attestation workflow remains uniform and recovery-safe.
  const client = generatedCues.length ? createAi33Client(ROOT) : null;
  fs.mkdirSync(candidatesDir, {recursive: true});
  for(const stale of [selectionsFile,attestationFile])fs.rmSync(stale,{force:true});
  const manifest = {schemaVersion: 2, episode: plan.episode, planFile: path.relative(ROOT, planFile), planSha256: sha256File(planFile), producerAgent:agent,producerRunId:runId,generatedAt: timestamp(), candidates: []};
  for (const cue of generatedCues) {
    const prompt = cuePrompt(cue);
    const cueCandidates = [];
    for (let index = 1; index <= requested; index++) {
      const created = await client.postJson("/v1s/task/music-generation", {create_mode: "simple", gpt_description_prompt: prompt, make_instrumental: true});
      const complete = await client.poll(created, {timeoutMs: 45 * 60 * 1000});
      const urls = client.outputUrls(complete.task);
      if (!urls.length) throw new Error(`Music task ${complete.taskId} completed without audio URL`);
      for (const [urlIndex, url] of urls.entries()) {
        const candidateId = `${safeName(cue.id)}_${String(index).padStart(2, "0")}_${String(urlIndex + 1).padStart(2, "0")}`;
        const extension = path.extname(new URL(url).pathname).slice(0, 8) || ".mp3";
        const out = path.join(candidatesDir, `${candidateId}${extension}`);
        await client.download(url, out);
        cueCandidates.push({candidateId, file: path.relative(ROOT, out), provider: "ai33-suno", taskId: complete.taskId, prompt, instrumental: true, status: "candidate"});
      }
      writeJson(path.join(candidatesDir, `${safeName(cue.id)}_${String(index).padStart(2, "0")}.task.json`), {taskId: complete.taskId, cueId: cue.id, task: complete.task});
    }
    manifest.candidates.push({cueId: cue.id, intendedBeatIds: cue.beatIds, candidates: cueCandidates});
    console.log(`MUSIC CANDIDATES ${cue.id}: ${cueCandidates.length}`);
  }
  writeJson(candidatesFile, manifest);
  console.log(`Review manifest: ${path.relative(ROOT, candidatesFile)}`);
  console.log(`NEXT: listen comparatively and write ${path.relative(ROOT, selectionsFile)}; no candidate has been selected or applied.`);
} else {
  if (!fs.existsSync(candidatesFile) || !fs.existsSync(selectionsFile)||!fs.existsSync(attestationFile)) throw new Error(`Apply requires current candidates, selections, and an independent music review attestation`);
  const candidateManifest = readJson(candidatesFile);
  if (candidateManifest.episode !== plan.episode || candidateManifest.planSha256 !== sha256File(planFile)) throw new Error("Music candidates were generated from a different or changed plan; regenerate candidates and review them again");
  const selectionsDocument = readJson(selectionsFile);
  const attestation=readJson(attestationFile);
  if(attestation.schemaVersion!==1||attestation.candidateFileSha256!==sha256File(candidatesFile)||attestation.selectionFileSha256!==sha256File(selectionsFile)||attestation.candidateProducerRunId!==candidateManifest.producerRunId||attestation.reviewerRunId===candidateManifest.producerRunId||attestation.reviewerRunId===runId)throw new Error("Music review attestation is stale, self-reviewed, or not separate from apply");
  const selections = selectionsDocument.selections || selectionsDocument;
  fs.mkdirSync(selectedDir, {recursive: true});
  const manifest = {schemaVersion: 2, episode: plan.episode, planFile: path.relative(ROOT, planFile), planSha256: sha256File(planFile),candidateFileSha256:sha256File(candidatesFile),selectionFileSha256:sha256File(selectionsFile),reviewAttestation:path.relative(ROOT,attestationFile),reviewAttestationSha256:sha256File(attestationFile),candidateProducerRunId:candidateManifest.producerRunId,reviewerRunId:attestation.reviewerRunId,applyRunId:runId, selectedAt: timestamp(), selectedBy: process.env.PRODUCTION_AGENT || "unknown", cues: []};
  for (const cue of plan.cues) {
    const mix = {...policy.mixDefaults, ...(cue.mix || {})};
    if (cue.mode === "silence") {
      manifest.cues.push({id: cue.id, mode: cue.mode, startSec: cue.startSec, endSec: cue.endSec, beatIds: cue.beatIds, reason: cue.reason, status: "intentional-silence"});
      continue;
    }
    if (cue.mode === "owned-library") {
      manifest.cues.push({id: cue.id, mode: cue.mode, file: cue.file, fileSha256: sha256File(path.resolve(ROOT,cue.file)), rightsEvidence: cue.rightsEvidence, startSec: cue.startSec, endSec: cue.endSec, beatIds: cue.beatIds, mix, status: "selected-owned"});
      continue;
    }
    const group = candidateManifest.candidates.find(item => item.cueId === cue.id);
    if (!group) throw new Error(`No generated candidate group for ${cue.id}`);
    const pick = validateSelection(selections[cue.id], cue, group.candidates);
    const extension = path.extname(pick.file) || ".mp3";
    const destination = path.join(selectedDir, `${safeName(cue.id)}${extension}`);
    fs.copyFileSync(path.resolve(ROOT, pick.file), destination);
    manifest.cues.push({id: cue.id, mode: cue.mode, file: path.relative(ROOT, destination), fileSha256: sha256File(destination), sourceCandidate: pick.candidateId, provider: pick.provider, taskId: pick.taskId, prompt: pick.prompt, instrumental: true, startSec: cue.startSec, endSec: cue.endSec, beatIds: cue.beatIds, motifId: cue.motifId, continuityGroup: cue.continuityGroup, mix, review: selections[cue.id], status: "selected-reviewed"});
    console.log(`MUSIC SELECTED ${cue.id}: ${pick.candidateId}`);
  }
  writeJson(path.join(selectedDir, "music_manifest.json"), manifest);
  console.log("MUSIC APPLY PASS: every generated cue has independent comparative review; owned and silence cues retain explicit provenance/intent.");
}
