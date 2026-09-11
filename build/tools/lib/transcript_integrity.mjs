import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { CURRENT_INPUT_BINDING, readCurrentInputBinding, sha256File } from "./episode_intake.mjs";
import { isFixtureEpisode, isSyntheticArtifact } from "./fixture_episode.mjs";

export const TRANSCRIPT_CONTRACT = "assemblyai-transcript-v2";
const validHash = value => /^[a-f0-9]{64}$/i.test(String(value || ""));
const normal = value => String(value || "").replaceAll("\\", "/");

function safeRepoPath(root, file) {
  const absolute = path.resolve(file);
  const relative = normal(path.relative(root, absolute));
  if (!relative || relative === ".." || relative.startsWith("../") || path.isAbsolute(relative))
    throw new Error("transcript source audio must be inside the repository");
  return { absolute, relative };
}

export function transcriptIdentity({ root = process.cwd(), episode, audioPath, providerLanguage, providerJobId }) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3,}$/.test(normalizedEpisode)) throw new Error("transcript identity requires a valid episode");
  const source = safeRepoPath(root, audioPath);
  if (!fs.existsSync(source.absolute) || !fs.statSync(source.absolute).isFile()) throw new Error("transcript source audio is missing");
  const bindingFile = path.join(root, CURRENT_INPUT_BINDING), binding = readCurrentInputBinding(root);
  if (!binding || binding.status !== "bound" || binding.episode !== normalizedEpisode)
    throw new Error("transcript requires the current bound intake identity for its episode");
  const audioSha256 = sha256File(source.absolute);
  if (binding.audio.sha256 !== audioSha256)
    throw new Error("transcript source audio does not match the current intake binding");
  if (!providerJobId || typeof providerJobId !== "string") throw new Error("transcript provider job identity is missing");
  return {
    schemaVersion: 2,
    contract: TRANSCRIPT_CONTRACT,
    episode: normalizedEpisode,
    sourceAudio: { path: source.relative, sha256: audioSha256, bytes: fs.statSync(source.absolute).size },
    intake: { path: CURRENT_INPUT_BINDING, sha256: sha256File(bindingFile), jobId: binding.jobId },
    provider: {
      id: "assemblyai-v2",
      jobId: providerJobId,
      language: providerLanguage,
      speechModels: ["universal-3-5-pro", "universal-2"],
    },
  };
}

function validateBuild1QualificationFixtureTranscript(root, episode, doc) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  const campaignId = String(process.env.BUILD1_QUALIFICATION_CAMPAIGN_ID || "");
  const campaignEpisodeId = String(process.env.BUILD1_QUALIFICATION_EPISODE_ID || "");
  const canonicalEpisode = String(process.env.BUILD1_QUALIFICATION_CANONICAL_EPISODE || "").toUpperCase();
  if (!campaignId && !campaignEpisodeId && !canonicalEpisode) return null;
  // Qualification identity is episode-scoped. A workflow may keep one campaign episode's
  // environment while the protected hardening suite validates independent fixture episodes;
  // those transcripts must continue through the ordinary AssemblyAI contract instead of being
  // rejected as foreign qualification evidence.
  if (!canonicalEpisode || canonicalEpisode !== normalizedEpisode) return null;
  if (campaignId !== "build1-multi-context-s0-s30-v1" || !campaignEpisodeId)
    return { ok: false, reason: "Build-1 qualification transcript identity is partial or mismatched" };
  if (!isFixtureEpisode(normalizedEpisode) || !isSyntheticArtifact(doc) || doc.syntheticEpisode !== normalizedEpisode)
    return { ok: false, reason: "Build-1 qualification transcript must be synthetic evidence bound to the reserved fixture episode" };
  if (!Array.isArray(doc.segments) || !doc.segments.length || !doc.segments.every(segment => Array.isArray(segment.words) && segment.words.length))
    return { ok: false, reason: "Build-1 qualification transcript has no deterministic word-level timing evidence" };
  const binding = readCurrentInputBinding(root);
  if (!binding || binding.status !== "bound" || binding.episode !== normalizedEpisode || !validHash(binding.audio?.sha256))
    return { ok: false, reason: "Build-1 qualification transcript has no current bound intake audio identity" };
  const liveAudio = path.join(root, ...normal(binding.audio.path).split("/"));
  if (!fs.existsSync(liveAudio) || !fs.statSync(liveAudio).isFile() || sha256File(liveAudio) !== binding.audio.sha256)
    return { ok: false, reason: "Build-1 qualification live intake audio no longer matches the current bound intake audio" };
  const fixtureAudio = path.join(root, "assets", "fixtures", `${normalizedEpisode}_audio.mp3`);
  if (!fs.existsSync(fixtureAudio) || !fs.statSync(fixtureAudio).isFile())
    return { ok: false, reason: "Build-1 qualification fixture audio is missing" };
  if (sha256File(fixtureAudio) !== binding.audio.sha256)
    return { ok: false, reason: "Build-1 qualification fixture transcript no longer matches the current intake audio" };
  return { ok: true, reason: "identity-bound deterministic fixture transcript validates for the explicit Build-1 qualification route" };
}

export function validateTranscriptEvidence(root, episode, file = path.join(root, "videos", episode, "build", "transcript", "audio.json")) {
  try {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return { ok: false, reason: "canonical transcript is missing" };
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    const qualificationFixture = validateBuild1QualificationFixtureTranscript(root, episode, doc);
    if (qualificationFixture) return qualificationFixture;
    const identity = doc.identity;
    if (identity?.schemaVersion !== 2 || identity.contract !== TRANSCRIPT_CONTRACT || identity.episode !== String(episode).toUpperCase())
      return { ok: false, reason: "transcript contract or episode identity is stale" };
    if (doc.engine !== "assemblyai-v2" || !Array.isArray(doc.segments) || !doc.segments.length || !validHash(identity.sourceAudio?.sha256) || !validHash(identity.intake?.sha256) || !identity.provider?.jobId)
      return { ok: false, reason: "transcript content or provenance is incomplete" };
    const source = safeRepoPath(root, path.join(root, identity.sourceAudio.path)), bindingFile = path.join(root, CURRENT_INPUT_BINDING), binding = readCurrentInputBinding(root);
    if (!binding || binding.status !== "bound" || binding.episode !== identity.episode || binding.jobId !== identity.intake.jobId || binding.audio.sha256 !== identity.sourceAudio.sha256)
      return { ok: false, reason: "transcript intake identity no longer matches" };
    if (!fs.existsSync(source.absolute) || sha256File(source.absolute) !== identity.sourceAudio.sha256 || fs.statSync(source.absolute).size !== identity.sourceAudio.bytes || sha256File(bindingFile) !== identity.intake.sha256)
      return { ok: false, reason: "transcript source audio or intake binding changed" };
    return { ok: true, reason: "identity-bound AssemblyAI transcript and current intake audio validate" };
  } catch (error) {
    return { ok: false, reason: `transcript validation failed: ${error.message}` };
  }
}

export function atomicWriteJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp-${process.pid}-${crypto.randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: "wx" });
    JSON.parse(fs.readFileSync(temp, "utf8"));
    fs.renameSync(temp, file);
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    throw error;
  }
}

export function positiveDuration(value, fallback, name) {
  if (value === undefined || value === null || value === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new Error(`${name} must be a positive millisecond duration`);
  return Math.floor(parsed);
}
