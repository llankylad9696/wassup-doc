import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {readCurrentInputBinding, writeValidatedCurrentInputBinding, writeValidatedIntakeRecord} from "./episode_intake.mjs";
import {probeDurationMs} from "./media_duration.mjs";
import {renameWithRetry} from "./files.mjs";

export const P_INPUT_REVISION_SCOPE = "narration-audio-and-transcript";
const digest = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const maybeDigest = file => { try { return fs.statSync(file).isFile() ? digest(file) : null; } catch { return null; } };
const rel = (base, file) => path.relative(base, file).replaceAll("\\", "/");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const atomicBytes = (file, bytes) => { fs.mkdirSync(path.dirname(file), {recursive: true}); const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(temp, bytes, {flag: "wx"}); renameWithRetry(temp, file, {removeSourceOnFailure: true}); };

export function inspectPAudioRevisionState({root, jobDir, job, pending = job?.state?.pendingRevision || null} = {}) {
  try {
    const episode = String(job?.episode || "").toUpperCase(), binding = readCurrentInputBinding(root), intake = readJson(path.join(root, "build", "intake", `${episode}.json`)), reservation = readJson(path.join(root, "production", "reservations", episode, "reservation.json"));
    if (job.pipelineId !== "p00-p13-v1") throw new Error("P audio revision binding requires a P pipeline job");
    if (binding?.status !== "bound" || binding.episode !== episode || binding.jobId !== job.jobId || intake.schemaVersion !== 2 || String(intake.episode).toUpperCase() !== episode || intake.supervisor?.jobId !== job.jobId || reservation.episode !== episode || reservation.jobId !== job.jobId || maybeDigest(path.join(root, binding.script.path)) !== binding.script.sha256 || binding.script.sha256 !== intake.inputs.script.sha256 || (intake.inputs.structure?.sha256 || null) !== (binding.structure?.sha256 || null)) throw new Error("the P retained-input binding does not agree with its intake, reservation and canonical script");
    const from = pending ? pending.from : {audioSha256: job.sourceHashes?.audio || maybeDigest(path.join(jobDir, job.inputs.audio)), scriptSha256: job.sourceHashes?.script || maybeDigest(path.join(jobDir, job.inputs.script))};
    if (pending && (pending.to.scriptSha256 !== pending.from.scriptSha256 || (pending.to.structureSha256 || null) !== (pending.from.structureSha256 || null) || (pending.to.sotSha256 || null) !== (pending.from.sotSha256 || null))) throw new Error("P input revisions may change only the narration audio and its transcript; a script, structure or SOT change needs a new episode intake");
    const canonical = maybeDigest(path.join(root, binding.audio.path)), b = binding.audio.sha256, i = intake.inputs.audio.sha256;
    let phase;
    if (b === from.audioSha256 && canonical === from.audioSha256 && i === from.audioSha256 && binding.script.sha256 === from.scriptSha256) phase = "original";
    else if (pending && b === pending.to.audioSha256 && canonical === pending.to.audioSha256 && i === pending.to.audioSha256 && intake.inputs.transcript?.audioSha256 === pending.to.audioSha256) phase = "bound";
    else if (pending && canonical === pending.to.audioSha256 && [from.audioSha256, pending.to.audioSha256].includes(b) && [from.audioSha256, pending.to.audioSha256].includes(i)) phase = "partial";
    else throw new Error("the retained narration is neither the active job narration nor the pending revision");
    if (!pending && phase !== "original") throw new Error("the retained narration is neither the active job narration nor the pending revision");
    return {ok: true, phase};
  } catch (error) { return {ok: false, reason: String(error?.message || error)}; }
}

export function bindPAudioRevision({root, jobDir, job, revision, now = () => new Date().toISOString(), probeDuration = probeDurationMs} = {}) {
  const pending = job?.state?.pendingRevision;
  if (!pending || pending.revision !== revision || job.pipelineId !== "p00-p13-v1") throw new Error("P audio revision is not the active published revision");
  const state = inspectPAudioRevisionState({root, jobDir, job, pending});
  if (!state.ok) throw new Error(state.reason);
  const base = path.join(jobDir, "revisions", `r${revision}`), revAudio = path.join(base, pending.inputs.audio), revScript = path.join(base, pending.inputs.script), revTranscript = pending.inputs.transcript ? path.join(base, pending.inputs.transcript) : null;
  const binding = readCurrentInputBinding(root), episode = String(job.episode).toUpperCase(), intake = readJson(path.join(root, "build", "intake", `${episode}.json`));
  if (!revTranscript || maybeDigest(revAudio) !== pending.to.audioSha256 || maybeDigest(revScript) !== binding.script.sha256) throw new Error("published P revision audio, script or transcript is missing or has an unexpected hash");
  const transcript = readJson(revTranscript);
  if (transcript.engine !== "assemblyai-v2" || String(transcript.audioSha256 || "").replace(/^sha256:/, "") !== pending.to.audioSha256 || typeof transcript.language !== "string" || !transcript.language.trim() || !Number.isSafeInteger(transcript.audioDurationMs)) throw new Error("the revision transcript is not a valid AssemblyAI transcript bound to the revision narration");
  const durationMs = probeDuration(revAudio);
  if (transcript.audioDurationMs !== durationMs) throw new Error("the revision transcript duration differs from the revision narration");
  const dir = path.join(root, "build", "runtime", "pipeline", episode, "input_revisions", `r${revision}`), receiptFile = path.join(dir, "receipt.json"), priorFile = path.join(dir, "prior_transcript.json"), retainedFile = path.join(root, "videos", episode, "build", "transcript", "audio.json");
  if (state.phase === "bound" && fs.existsSync(receiptFile)) {
    const receipt = readJson(receiptFile);
    if (receipt.schemaVersion === "PInputRevisionReceiptV1" && receipt.episodeId === episode && receipt.jobId === job.jobId && receipt.revision === revision && receipt.scope === P_INPUT_REVISION_SCOPE) return {ok: true, changedInputs: receipt.changedInputs, receiptPath: rel(root, receiptFile)};
  }
  if (!fs.existsSync(receiptFile) && !fs.existsSync(priorFile) && fs.existsSync(retainedFile)) atomicBytes(priorFile, fs.readFileSync(retainedFile));
  const priorTranscriptSha = maybeDigest(priorFile), target = path.join(root, binding.audio.path);
  if (maybeDigest(target) !== pending.to.audioSha256) atomicBytes(target, fs.readFileSync(revAudio));
  if (maybeDigest(target) !== pending.to.audioSha256) throw new Error("the retained narration copy did not match the published revision");
  const bytes = Buffer.from(`${JSON.stringify({...transcript, audioFile: binding.audio.path}, null, 2)}\n`, "utf8");
  if (maybeDigest(retainedFile) !== crypto.createHash("sha256").update(bytes).digest("hex")) atomicBytes(retainedFile, bytes);
  writeValidatedCurrentInputBinding(root, {...binding, audio: {path: binding.audio.path, sha256: pending.to.audioSha256, source: rel(jobDir, revAudio)}, script: {...binding.script, source: rel(jobDir, revScript)}, preparedAt: now()});
  writeValidatedIntakeRecord(root, {...intake, preparedAt: now(), inputs: {...intake.inputs, audio: {originalPath: revAudio, file: binding.audio.path, bytes: fs.statSync(target).size, sha256: pending.to.audioSha256, durationMs}, script: {...intake.inputs.script, originalPath: revScript}, transcript: {file: rel(root, revTranscript), sha256: digest(revTranscript), audioSha256: pending.to.audioSha256}}});
  const changedInputs = [binding.audio.path, `videos/${episode}/build/transcript/audio.json`, `build/intake/${episode}.json`, "build/intake/current_input_binding.json"].sort();
  const receipt = {schemaVersion: "PInputRevisionReceiptV1", episodeId: episode, jobId: job.jobId, revision, scope: P_INPUT_REVISION_SCOPE, reason: pending.reason, from: {audioSha256: pending.from.audioSha256, transcriptSha256: priorTranscriptSha}, to: {audioSha256: pending.to.audioSha256, transcriptSha256: digest(revTranscript), retainedTranscriptSha256: digest(retainedFile)}, changedInputs, boundAt: now()};
  atomicBytes(receiptFile, `${JSON.stringify(receipt, null, 2)}\n`);
  return {ok: true, changedInputs, receiptPath: rel(root, receiptFile)};
}
