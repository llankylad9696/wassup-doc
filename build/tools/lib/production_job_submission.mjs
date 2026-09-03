import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {validateProfilePackReceipt} from "./profile_pack.mjs";

const JOB_ID_RE = /^[a-z0-9][a-z0-9_-]{2,80}$/i;
const EPISODE_RE = /^EP\d{3,}$/i;
const SCRIPT_EXTENSIONS = new Set([".md", ".txt"]);

const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const safeBytes = file => fs.statSync(file).size;

function requireFile(file, label) {
  const resolved = path.resolve(String(file || ""));
  if (!file || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) throw new Error(`${label} must be an existing file`);
  return resolved;
}

export function validateProductionJobSubmission({jobId, episode = null, audio, script} = {}) {
  const normalizedJobId = String(jobId || "");
  if (!JOB_ID_RE.test(normalizedJobId)) throw new Error("jobId must be a stable filesystem-safe identifier");

  const normalizedEpisode = episode == null || episode === "" ? null : String(episode).toUpperCase();
  if (normalizedEpisode !== null && !EPISODE_RE.test(normalizedEpisode)) throw new Error("episode must match EP### when supplied");

  const audioSource = requireFile(audio, "audio");
  const scriptSource = requireFile(script, "script");
  if (path.extname(audioSource).toLowerCase() !== ".mp3") throw new Error("audio must be a final MP3");
  const scriptExtension = path.extname(scriptSource).toLowerCase();
  if (!SCRIPT_EXTENSIONS.has(scriptExtension)) throw new Error("script must be Markdown (.md) or plain text (.txt)");

  return {jobId: normalizedJobId, episode: normalizedEpisode, audioSource, scriptSource, scriptExtension};
}

export function validateProductionJobManifest(manifest) {
  if (!manifest || !JOB_ID_RE.test(String(manifest.jobId || ""))) throw new Error("production job manifest has invalid jobId");
  if (manifest.episode != null && !EPISODE_RE.test(String(manifest.episode))) throw new Error("production job manifest has invalid episode");
  if (!manifest.inputs || manifest.inputs.audio !== "narration.mp3" || !/^script\.(?:md|txt)$/.test(String(manifest.inputs.script || ""))) throw new Error("production job manifest has invalid inputs");
  return manifest;
}

function verifyStagedPayload(stagingDir, manifest, expected) {
  validateProductionJobManifest(manifest);
  const audio = path.join(stagingDir, manifest.inputs.audio);
  const script = path.join(stagingDir, manifest.inputs.script);
  if (!fs.existsSync(audio) || !fs.statSync(audio).isFile() || !fs.existsSync(script) || !fs.statSync(script).isFile()) throw new Error("staged production job payload is incomplete");
  if (sha256File(audio) !== expected.audio.sha256 || safeBytes(audio) !== expected.audio.bytes) throw new Error("staged audio bytes do not match the requested source");
  if (sha256File(script) !== expected.script.sha256 || safeBytes(script) !== expected.script.bytes) throw new Error("staged script bytes do not match the requested source");
}

export function publishProductionJob({
  root = process.cwd(),
  jobId,
  episode = null,
  audio,
  script,
  _beforePublish = null,
} = {}) {
  const input = validateProductionJobSubmission({jobId, episode, audio, script});
  const workspace = path.resolve(root);
  const profilePack = validateProfilePackReceipt(workspace);
  if (!profilePack.ok) throw new Error(`production job submission requires a valid initialized ProfilePack before publication: ${profilePack.errors.join("; ")}`);
  const inbox = path.join(workspace, "production", "inbox");
  const target = path.join(inbox, input.jobId);
  fs.mkdirSync(inbox, {recursive: true});
  if (fs.existsSync(target)) throw new Error(`production inbox target already exists: ${input.jobId}; duplicate submission is refused`);

  const staging = path.join(inbox, `.incoming-${input.jobId}-${process.pid}-${crypto.randomUUID()}`);
  const scriptName = `script${input.scriptExtension}`;
  const audioDestination = path.join(staging, "narration.mp3");
  const scriptDestination = path.join(staging, scriptName);
  const manifestFile = path.join(staging, "job.json");
  const expected = {
    audio: {sha256: sha256File(input.audioSource), bytes: safeBytes(input.audioSource)},
    script: {sha256: sha256File(input.scriptSource), bytes: safeBytes(input.scriptSource)},
  };

  let stagingOwned = false;
  try {
    fs.mkdirSync(staging, {recursive: false});
    stagingOwned = true;
    fs.copyFileSync(input.audioSource, audioDestination, fs.constants.COPYFILE_EXCL);
    fs.copyFileSync(input.scriptSource, scriptDestination, fs.constants.COPYFILE_EXCL);

    if (sha256File(input.audioSource) !== expected.audio.sha256 || safeBytes(input.audioSource) !== expected.audio.bytes) throw new Error("audio source changed while the production job was being staged");
    if (sha256File(input.scriptSource) !== expected.script.sha256 || safeBytes(input.scriptSource) !== expected.script.bytes) throw new Error("script source changed while the production job was being staged");

    const manifest = validateProductionJobManifest({
      jobId: input.jobId,
      ...(input.episode ? {episode: input.episode} : {}),
      inputs: {audio: "narration.mp3", script: scriptName},
    });

    // job.json is deliberately the final staged write. The persistent supervisor ignores the
    // hidden directory, so no partial payload is visible as claimable work before the rename.
    fs.writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`, {flag: "wx"});
    const persisted = validateProductionJobManifest(JSON.parse(fs.readFileSync(manifestFile, "utf8").replace(/^\uFEFF/, "")));
    verifyStagedPayload(staging, persisted, expected);

    if (typeof _beforePublish === "function") _beforePublish({inbox, staging, target, manifest: persisted});
    if (fs.existsSync(target)) throw new Error(`production inbox target already exists: ${input.jobId}; duplicate submission is refused`);
    fs.renameSync(staging, target);
    stagingOwned = false;

    return {
      schemaVersion: 1,
      kind: "production-job-publication-receipt",
      jobId: input.jobId,
      episode: input.episode,
      jobDir: path.relative(workspace, target).replaceAll("\\", "/"),
      manifest: path.relative(workspace, path.join(target, "job.json")).replaceAll("\\", "/"),
      inputs: {
        audio: {path: path.relative(workspace, path.join(target, "narration.mp3")).replaceAll("\\", "/"), ...expected.audio},
        script: {path: path.relative(workspace, path.join(target, scriptName)).replaceAll("\\", "/"), ...expected.script},
      },
      truthBoundary: "This receipt proves only atomic inbox publication of local input bytes. Episode reservation, supervisor ownership, provider execution, production proof, and completion remain separate authorities.",
    };
  } catch (error) {
    if (stagingOwned && fs.existsSync(staging)) fs.rmSync(staging, {recursive: true, force: true});
    throw error;
  }
}
