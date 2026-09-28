#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {createAi33MusicClient} from "./lib/ai33_music_client.mjs";
import {readJson, writeJson, safeName, timestamp, sha256File, flagValue} from "./lib/files.mjs";
import {requireProductionReady} from "./lib/production_ready.mjs";
import {validateMusicPlan} from "./validate_music_plan.mjs";
import {channelFraming} from "./lib/channel_framing.mjs";
import {
  musicGenerationContractSha256,
  validateMusicCandidateManifest,
} from "./lib/music_candidate_manifest.mjs";

const ROOT = process.cwd();
const FRAMING = channelFraming(ROOT);
const args = process.argv.slice(2);
const value = name => flagValue(args, name);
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
const attestationFile = path.join(reviewDir, "review_attestation.json");
const runId = String(process.env.STAGE_RUN_ID || "");
const agent = String(process.env.PRODUCTION_AGENT || "unknown").toLowerCase();
const planSha256 = sha256File(planFile);
if (!runId) throw new Error("music production requires a machine-issued stage run");
fs.mkdirSync(reviewDir, {recursive: true});
const generatedCues = (plan.cues || []).filter(item => item.mode === "suno-generated");

function cuePrompt(cue) {
  const motif = `${cue.motifId} in continuity group ${cue.continuityGroup}`;
  const prompt = [
    `Instrumental underscore for ${FRAMING.toneDescriptor}, for: ${cue.narrativeFunction}`,
    `Arc: ${cue.emotionalArc}; intensity ${cue.intensity.start}/10 to ${cue.intensity.peak}/10 to ${cue.intensity.end}/10`,
    `Tempo ${cue.tempoBpm.target} BPM within ${cue.tempoBpm.min}-${cue.tempoBpm.max}; instrumentation: ${cue.instrumentation.join(", ")}`,
    `Motif: ${motif}. Transition in: ${cue.transitionIn}. Transition out: ${cue.transitionOut}`,
    `Narration density: ${cue.narrationDensity}; leave speech frequencies clear`,
    `Avoid: ${cue.avoid.join(", ")}, lyrics, vocals, named-artist imitation, recognizable copyrighted melodies`,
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

function insideProject(file) {
  const base = path.resolve(ROOT);
  const target = path.resolve(file);
  return target !== base && target.startsWith(`${base}${path.sep}`);
}

function candidateRowValid(row, requestIndex) {
  const relative = String(row?.file || "").replaceAll("\\", "/");
  const expected = String(row?.fileSha256 || "").toLowerCase();
  if (Number(row?.requestIndex) !== requestIndex || !relative || !/^[a-f0-9]{64}$/.test(expected)) return false;
  const file = path.resolve(ROOT, relative);
  return insideProject(file) && fs.existsSync(file) && fs.statSync(file).isFile() && sha256File(file) === expected;
}

function sanitizeGroup(group, cue, requested) {
  const rows = Array.isArray(group?.candidates) ? group.candidates.filter(row => {
    const requestIndex = Number(row?.requestIndex);
    return Number.isInteger(requestIndex) && requestIndex >= 1 && requestIndex <= requested && candidateRowValid(row, requestIndex);
  }) : [];
  const completedRequestIndexes = [];
  for (let index = 1; index <= requested; index += 1) if (rows.some(row => Number(row.requestIndex) === index)) completedRequestIndexes.push(index);
  return {
    cueId: cue.id,
    intendedBeatIds: cue.beatIds,
    completedRequestIndexes,
    candidates: rows.sort((a, b) => Number(a.requestIndex) - Number(b.requestIndex) || Number(a.outputIndex) - Number(b.outputIndex)),
  };
}

function generationContext(requested) {
  const cues = generatedCues.map(cue => ({id: cue.id, prompt: cuePrompt(cue)}));
  return {
    cues,
    contractSha256: musicGenerationContractSha256({
      episode: plan.episode,
      planSha256,
      requestedCandidatesPerCue: requested,
      cues,
    }),
  };
}

if (!applying) {
  const requested = Number(value("--candidates-per-cue") || policy.policy.minimumGeneratedCandidatesPerCue);
  if (!Number.isInteger(requested) || requested < policy.policy.minimumGeneratedCandidatesPerCue || requested > policy.policy.maximumGeneratedCandidatesPerCue) throw new Error(`--candidates-per-cue must be ${policy.policy.minimumGeneratedCandidatesPerCue}-${policy.policy.maximumGeneratedCandidatesPerCue}`);
  const generation = generationContext(requested);
  let prior = null;
  try { prior = readJson(candidatesFile); } catch { /* no resumable manifest */ }
  const sameContract = prior?.schemaVersion === 2 && prior.episode === plan.episode && prior.planSha256 === planSha256 &&
    Number(prior.requestedCandidatesPerCue) === requested && prior.generationContractSha256 === generation.contractSha256;
  if (sameContract) {
    const complete = validateMusicCandidateManifest({
      root: ROOT,
      manifest: prior,
      episode: plan.episode,
      planSha256,
      generationContractSha256: generation.contractSha256,
      requestedCandidatesPerCue: requested,
      generatedCueIds: generatedCues.map(cue => cue.id),
    });
    if (complete.ok) {
      console.log(`MUSIC CANDIDATES REUSED: ${generatedCues.length} cue group(s), zero provider calls; ${path.relative(ROOT, candidatesFile)} preserved byte-for-byte.`);
      process.exit(0);
    }
  }

  let manifest;
  if (sameContract) {
    manifest = {
      ...prior,
      status: "in-progress",
      resumedByRunIds: [...new Set([...(prior.resumedByRunIds || []), runId])],
      candidates: generatedCues.map(cue => sanitizeGroup(prior.candidates?.find(group => group.cueId === cue.id), cue, requested)),
      updatedAt: timestamp(),
    };
  } else {
    fs.rmSync(candidatesDir, {recursive: true, force: true});
    manifest = {
      schemaVersion: 2,
      status: "in-progress",
      episode: plan.episode,
      planFile: path.relative(ROOT, planFile),
      planSha256,
      requestedCandidatesPerCue: requested,
      generationContractSha256: generation.contractSha256,
      producerAgent: agent,
      producerRunId: runId,
      generatedAt: timestamp(),
      resumedByRunIds: [],
      candidates: generatedCues.map(cue => sanitizeGroup(null, cue, requested)),
    };
  }
  fs.mkdirSync(candidatesDir, {recursive: true});
  for (const stale of [selectionsFile, attestationFile]) fs.rmSync(stale, {force: true});
  const flush = () => {
    manifest.updatedAt = timestamp();
    writeJson(candidatesFile, manifest);
  };
  flush();

  const pendingRequests = manifest.candidates.reduce((total, group) => total + requested - group.completedRequestIndexes.length, 0);
  const client = pendingRequests ? createAi33MusicClient(ROOT) : null;
  for (const cue of generatedCues) {
    const prompt = cuePrompt(cue);
    const group = manifest.candidates.find(item => item.cueId === cue.id);
    for (let index = 1; index <= requested; index += 1) {
      if (group.completedRequestIndexes.includes(index)) continue;
      group.candidates = group.candidates.filter(row => Number(row.requestIndex) !== index);
      const complete = await client.generateInstrumental({prompt, timeoutMs: 45 * 60 * 1000});
      const urls = complete.urls;
      const stemRows = Array.isArray(complete.stems) ? complete.stems : [];
      const zeroBasedStemIndexes = stemRows.some(row => Number(row.outputIndex) === 0);
      if (urls.length > 1 && stemRows.some(row => row.outputIndex === undefined)) throw new Error("AI33 returned provider stems without a candidate binding; refusing to attach unbound stem files");
      const validStemIndexes = new Set(urls.map((_, index) => zeroBasedStemIndexes ? index : index + 1));
      if (stemRows.some(row => row.outputIndex !== undefined && !validStemIndexes.has(Number(row.outputIndex)))) throw new Error("AI33 provider stem references an unknown candidate output index");
      const generatedAt = complete.generatedAt || null;
      const model = complete.model || null;
      const generationProvenanceReason = [
        !model ? "AI33 music task response did not expose a model identity" : null,
        !generatedAt ? "AI33 music task response did not expose generatedAt" : null
      ].filter(Boolean).join("; ") || null;
      for (const [urlIndex, url] of urls.entries()) {
        const candidateId = `${safeName(cue.id)}_${String(index).padStart(2, "0")}_${String(urlIndex + 1).padStart(2, "0")}`;
        const extension = path.extname(new URL(url).pathname).slice(0, 8) || ".mp3";
        const out = path.join(candidatesDir, `${candidateId}${extension}`);
        await client.download(url, out);
        const candidateStems = stemRows.filter(row => row.outputIndex === undefined ? urls.length === 1 : Number(row.outputIndex) === (zeroBasedStemIndexes ? urlIndex : urlIndex + 1));
        const stems = [];
        for (const stem of candidateStems) {
          const stemExtension = path.extname(new URL(stem.url).pathname).slice(0, 8) || ".wav";
          const stemName = safeName(stem.name || `stem-${stems.length + 1}`);
          const stemFile = path.join(candidatesDir, "stems", candidateId, `${stemName}${stemExtension}`);
          fs.mkdirSync(path.dirname(stemFile), {recursive:true});
          await client.download(stem.url, stemFile);
          stems.push({name:stem.name||stemName,file:path.relative(ROOT,stemFile),fileSha256:sha256File(stemFile),providerSupplied:true});
        }
        group.candidates.push({
          candidateId,
          requestIndex: index,
          outputIndex: urlIndex + 1,
          file: path.relative(ROOT, out),
           fileSha256: sha256File(out),
           provider: "ai33-suno",
           model,
           modelReason:!model ? "AI33 music task response did not expose a model identity" : null,
           generationProvenanceReason,
           taskId: complete.taskId,
           requestId: complete.taskId,
          generatedAt,
          prompt,
          ...(stems.length ? {stems} : {}),
          instrumental: true,
          status: "candidate",
        });
      }
      writeJson(path.join(candidatesDir, `${safeName(cue.id)}_${String(index).padStart(2, "0")}.task.json`), {taskId: complete.taskId, cueId: cue.id, requestIndex: index, task: complete.task});
      group.completedRequestIndexes.push(index);
      group.completedRequestIndexes.sort((a, b) => a - b);
      group.candidates.sort((a, b) => Number(a.requestIndex) - Number(b.requestIndex) || Number(a.outputIndex) - Number(b.outputIndex));
      flush();
    }
    console.log(`MUSIC CANDIDATES ${cue.id}: ${group.candidates.length} (${group.completedRequestIndexes.length}/${requested} requests checkpointed)`);
  }
  manifest.status = "complete";
  manifest.completedAt = timestamp();
  flush();
  const finalCheck = validateMusicCandidateManifest({
    root: ROOT,
    manifest,
    episode: plan.episode,
    planSha256,
    generationContractSha256: generation.contractSha256,
    requestedCandidatesPerCue: requested,
    generatedCueIds: generatedCues.map(cue => cue.id),
  });
  if (!finalCheck.ok) throw new Error(`Music candidate checkpoint is incomplete:\n- ${finalCheck.errors.join("\n- ")}`);
  console.log(`Review manifest: ${path.relative(ROOT, candidatesFile)}`);
  console.log(`NEXT: listen comparatively and write ${path.relative(ROOT, selectionsFile)}; no candidate has been selected or applied.`);
} else {
  if (!fs.existsSync(candidatesFile) || !fs.existsSync(selectionsFile) || !fs.existsSync(attestationFile)) throw new Error("Apply requires current candidates, selections, and an independent music review attestation");
  const candidateManifest = readJson(candidatesFile);
  const requested = Number(candidateManifest.requestedCandidatesPerCue);
  const generation = generationContext(requested);
  const candidateCheck = validateMusicCandidateManifest({
    root: ROOT,
    manifest: candidateManifest,
    episode: plan.episode,
    planSha256,
    generationContractSha256: generation.contractSha256,
    requestedCandidatesPerCue: requested,
    generatedCueIds: generatedCues.map(cue => cue.id),
  });
  if (!candidateCheck.ok) throw new Error(`Music candidates are stale or incomplete:\n- ${candidateCheck.errors.join("\n- ")}`);
  const selectionsDocument = readJson(selectionsFile);
  const attestation = readJson(attestationFile);
  if (attestation.schemaVersion !== 1 || attestation.candidateFileSha256 !== sha256File(candidatesFile) || attestation.selectionFileSha256 !== sha256File(selectionsFile) || attestation.candidateProducerRunId !== candidateManifest.producerRunId || attestation.reviewerRunId === candidateManifest.producerRunId || attestation.reviewerRunId === runId) throw new Error("Music review attestation is stale, self-reviewed, or not separate from apply");
  const selections = selectionsDocument.selections || selectionsDocument;
  fs.mkdirSync(selectedDir, {recursive: true});
  const manifest = {schemaVersion: 2, episode: plan.episode, planFile: path.relative(ROOT, planFile), planSha256, candidateFileSha256: sha256File(candidatesFile), selectionFileSha256: sha256File(selectionsFile), reviewAttestation: path.relative(ROOT, attestationFile), reviewAttestationSha256: sha256File(attestationFile), candidateProducerRunId: candidateManifest.producerRunId, reviewerRunId: attestation.reviewerRunId, applyRunId: runId, selectedAt: timestamp(), selectedBy: process.env.PRODUCTION_AGENT || "unknown", cues: []};
  for (const cue of plan.cues) {
    const mix = {...policy.mixDefaults, ...(cue.mix || {})};
    if (cue.mode === "silence") {
      manifest.cues.push({id: cue.id, mode: cue.mode, startSec: cue.startSec, endSec: cue.endSec, beatIds: cue.beatIds, reason: cue.reason, status: "intentional-silence"});
      continue;
    }
    if (cue.mode === "owned-library") {
      const rights = cue.rights && typeof cue.rights === "object" && !Array.isArray(cue.rights)
        ? cue.rights
        : {basis: "owned-library", evidence: cue.rightsEvidence ?? null, sourceId: cue.sourceId ?? cue.libraryEntryId ?? null};
      const provenance = cue.provenance && typeof cue.provenance === "object" && !Array.isArray(cue.provenance)
        ? cue.provenance
        : {basis: "owned-library", file: cue.file, sourceId: cue.sourceId ?? cue.libraryEntryId ?? null, rightsEvidence: cue.rightsEvidence ?? null};
      manifest.cues.push({id: cue.id, mode: cue.mode, file: cue.file, fileSha256: sha256File(path.resolve(ROOT, cue.file)), rightsEvidence: cue.rightsEvidence, rights, provenance, startSec: cue.startSec, endSec: cue.endSec, beatIds: cue.beatIds, mix, status: "selected-owned"});
      continue;
    }
    const group = candidateManifest.candidates.find(item => item.cueId === cue.id);
    if (!group) throw new Error(`No generated candidate group for ${cue.id}`);
    const pick = validateSelection(selections[cue.id], cue, group.candidates);
    const extension = path.extname(pick.file) || ".mp3";
    const destination = path.join(selectedDir, `${safeName(cue.id)}${extension}`);
    fs.copyFileSync(path.resolve(ROOT, pick.file), destination);
    const provenanceReason = pick.generationProvenanceReason ?? pick.modelReason ?? (!pick.generatedAt ? "candidate generation record did not expose generatedAt" : null);
    const rights = {basis: "generated", provider: pick.provider ?? null, model: pick.model ?? null, generatedAt: pick.generatedAt ?? null, requestId: pick.requestId ?? pick.taskId ?? null};
    const provenance = {basis: "generated", provider: pick.provider ?? null, model: pick.model ?? null, generatedAt: pick.generatedAt ?? null, requestId: pick.requestId ?? pick.taskId ?? null, sourceCandidate: pick.candidateId, prompt: pick.prompt ?? null, reason: provenanceReason};
    const stems = [];
    for (const stem of pick.stems || []) {
      const source = path.resolve(ROOT, stem.file), extension = path.extname(source) || ".wav";
      const stemFile = path.join(ROOT, "videos", String(plan.episode).toUpperCase(), "build", "audio-stems", "music", safeName(cue.id), `${safeName(stem.name)}${extension}`);
      fs.mkdirSync(path.dirname(stemFile), {recursive:true}); fs.copyFileSync(source, stemFile);
      stems.push({name:stem.name,file:path.relative(ROOT,stemFile),fileSha256:sha256File(stemFile),sourceCandidate:pick.candidateId,providerSupplied:true});
    }
    manifest.cues.push({id: cue.id, mode: cue.mode, file: path.relative(ROOT, destination), fileSha256: sha256File(destination), ...(stems.length?{stems}:{}), sourceCandidate: pick.candidateId, provider: pick.provider, model: pick.model ?? null, taskId: pick.taskId, requestId: pick.requestId ?? pick.taskId ?? null, generatedAt: pick.generatedAt ?? null, prompt: pick.prompt, rights, provenance, instrumental: true, startSec: cue.startSec, endSec: cue.endSec, beatIds: cue.beatIds, motifId: cue.motifId, continuityGroup: cue.continuityGroup, mix, review: selections[cue.id], status: "selected-reviewed"});
    console.log(`MUSIC SELECTED ${cue.id}: ${pick.candidateId}`);
  }
  writeJson(path.join(selectedDir, "music_manifest.json"), manifest);
  console.log("MUSIC APPLY PASS: every generated cue has independent comparative review; owned and silence cues retain explicit provenance/intent.");
}
