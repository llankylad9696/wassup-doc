import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createClipUseDecision } from "./clip_use_decision.mjs";

const sha = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const text = value => typeof value === "string" ? value.trim() : "";
const safeRelative = value => typeof value === "string" && value.length > 0 && !value.includes("\0") && !path.isAbsolute(value) && !path.win32.isAbsolute(value) && !/^[a-z]:/i.test(value) && value.split(/[\\/]+/).every(part => part && part !== "." && part !== "..");
const inside = (parent, child) => { const rel = path.relative(parent, child); return rel !== "" && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel); };

export function validateSotManifest(document, { root = process.cwd(), episode = null, sourceRoot = root, requireFiles = true } = {}) {
  const errors = [];
  const clips = document?.clips;
  if (!document || ![1, 2].includes(document.schemaVersion) || !Array.isArray(clips)) errors.push("sot.json must have schemaVersion 1 or 2 and clips[]");
  if (document?.episode && episode && String(document.episode).toUpperCase() !== String(episode).toUpperCase()) errors.push("sot.json episode does not match the active episode");
  const ids = new Set();
  for (const [index, clip] of (Array.isArray(clips) ? clips : []).entries()) {
    const label = `clips[${index}]`;
    if (!/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(text(clip?.id))) errors.push(`${label}.id is missing or invalid`);
    if (ids.has(clip.id)) errors.push(`${label}.id is duplicated`);
    ids.add(clip?.id);
    if (!safeRelative(clip?.file)) errors.push(`${label}.file must be a safe relative path`);
    else {
      const absolute = path.resolve(sourceRoot, clip.file);
      if (!inside(path.resolve(sourceRoot), absolute)) errors.push(`${label}.file escapes its input root`);
      else if (requireFiles && (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile())) errors.push(`${label}.file is missing`);
    }
    if (!/^https:\/\//i.test(text(clip?.sourceUrl))) errors.push(`${label}.sourceUrl must be HTTPS`);
    if (!text(clip?.rightsBasis) || !text(clip?.rightsEvidence)) errors.push(`${label} requires rightsBasis and rightsEvidence`);
    const sourceStart = Number(clip?.sourceStartSec), sourceEnd = Number(clip?.sourceEndSec), sourceLength = Number(clip?.sourceLengthSec);
    if (!Number.isFinite(sourceStart) || sourceStart < 0 || !Number.isFinite(sourceEnd) || sourceEnd <= sourceStart || !Number.isFinite(sourceLength) || sourceLength < sourceEnd) errors.push(`${label} requires truthful sourceStartSec/sourceEndSec/sourceLengthSec for the dispute record`);
    if (!/^Source:\s*\S.{0,120}$/i.test(text(clip?.attributionLine || clip?.creditText))) errors.push(`${label} requires a one-line Source: attribution`);
    const start = Number(clip?.startSec), end = Number(clip?.endSec);
    if (!Number.isFinite(start) || start < 0 || !Number.isFinite(end) || end <= start) errors.push(`${label} has invalid narration startSec/endSec`);
    if (!text(clip?.speakerRole)) errors.push(`${label}.speakerRole is required`);
    if (!text(clip?.transcript)) errors.push(`${label}.transcript is required`);
    if (clip?.audioMode !== undefined && !["baked-in-narration", "separate-source"].includes(clip.audioMode)) errors.push(`${label}.audioMode must be baked-in-narration or separate-source`);
  }
  const sorted = (clips || []).slice().sort((a, b) => Number(a.startSec) - Number(b.startSec));
  for (let i = 1; i < sorted.length; i++) if (Number(sorted[i].startSec) < Number(sorted[i - 1].endSec) - 0.001) errors.push(`SOT windows overlap: ${sorted[i - 1].id} and ${sorted[i].id}`);
  if (errors.length) throw new Error(`invalid sot.json: ${errors.join("; ")}`);
  return document;
}

export function readSotManifest(root, episode, { file = `scripts/${episode}/sot.json`, requireFiles = true } = {}) {
  const manifestPath = path.resolve(root, file);
  if (!inside(path.resolve(root), manifestPath) || !fs.existsSync(manifestPath)) return null;
  const document = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  validateSotManifest(document, { root, episode, sourceRoot: root, requireFiles });
  return { file: path.relative(root, manifestPath).replaceAll("\\", "/"), sha256: sha(manifestPath), document };
}

function decisionForSot(clip, root) {
  const audioMode = clip.audioMode || "baked-in-narration";
  const sourceStartSec = Number(clip.sourceStartSec);
  const sourceEndSec = Number(clip.sourceEndSec);
  const sourceLengthSec = Number(clip.sourceLengthSec);
  const usedStartSec = Number(clip.startSec), usedEndSec = Number(clip.endSec);
  const sensitivity = new Set(clip.sensitivityFlags || []);
  const privateFamilyNotReleased = sensitivity.has("private-victim-family") && clip.publiclyReleasedByFamily !== true;
  const privateIndividual = clip.privateIndividual === true || privateFamilyNotReleased;
  const sotPolicy = JSON.parse(fs.readFileSync(path.join(root, "build", "config", "sot_policy.json"), "utf8"));
  const safetyRequired = ["true-crime", "minor", "private-victim-family", "graphic", "ongoing-case", "caller", "victim"].some(flag => sensitivity.has(flag)) || ["caller", "victim"].includes(String(clip.speakerRole).toLowerCase());
  const safetyReasons = [];
  if (privateFamilyNotReleased) safetyReasons.push("private-victim-family-audio-not-publicly-released");
  if (safetyRequired && !clip.sotSafety?.typedStatus) safetyReasons.push("sensitive-SOT-missing-current-typed-sot-policy-attestation");
  if (sensitivity.has("minor") && sotPolicy.trueCrime?.rejectIdentifiableMinors) safetyReasons.push("identifiable-minor-audio-or-identity");
  if (safetyRequired && clip.sotSafety?.decision === "reject") safetyReasons.push(...(clip.sotSafety.reasons || ["sot-policy-rejected"]));
  const sotSafety = safetyReasons.length ? { decision: "reject", typedStatus: "SOT_REJECTED", reasons: [...new Set(safetyReasons)] } : clip.sotSafety;
  const decision = createClipUseDecision({
    id: clip.id,
    mediaType: clip.mediaType || (String(clip.file).match(/\.(?:mp3|wav|m4a|flac|ogg)$/i) ? "audio" : "video"),
    sourceUrl: clip.sourceUrl,
    sourceTitle: clip.sourceTitle || clip.title || `${clip.sourceOwner || clip.owner || clip.channel || text(clip.attributionLine || clip.creditText).replace(/^Source:\s*/i, "")} — ${clip.speakerRole}`,
    sourceOwner: clip.sourceOwner || clip.owner || clip.channel || text(clip.attributionLine || clip.creditText).replace(/^Source:\s*/i, ""),
    sourceStartSec,
    sourceEndSec,
    sourceLengthSec,
    usedStartSec,
    usedEndSec,
    rightsBasis: clip.rightsBasis,
    rightsEvidence: clip.rightsEvidence,
    creditText: clip.attributionLine || clip.creditText,
    sourceAudioRetained: audioMode === "separate-source" || audioMode === "baked-in-narration",
    audioMode,
    audioRights: clip.audioRights,
    narrationQuote: clip.narrationQuote || clip.transcript,
    commentaryPurpose: clip.commentaryPurpose,
    fourFactors: clip.fourFactors,
    natureKind: clip.natureKind,
    natureNote: clip.natureNote,
    amountAssessment: clip.amountAssessment,
    marketEffect: clip.marketEffect,
    privateIndividual,
    flags: clip.flags,
    sotSafety,
  });
  if (decision.decision === "reject") throw new Error(`SOT ${clip.id} rejected: ${decision.reasons.join(", ")}`);
  const absolute = path.resolve(root, clip.file);
  if (!inside(path.resolve(root), absolute) || !fs.existsSync(absolute)) throw new Error(`SOT ${clip.id} source file is missing or outside the project`);
  const relativeFile = path.relative(root, absolute).replaceAll("\\", "/"), fileSha256 = sha(absolute);
  return { ...decision, file: relativeFile, fileSha256, localMedia: { file: relativeFile, sha256: fileSha256 }, speakerRole: clip.speakerRole, transcript: clip.transcript, audioMode, visualMode: clip.visualMode || (decision.mediaType === "video" ? "source-footage" : "quote-card"), sourceStartSec, sourceEndSec, localFileStartSec: Number(clip.localFileStartSec ?? 0) };
}

export function buildSotStoryboardBeats(manifest, { root = process.cwd(), episode = manifest?.episode } = {}) {
  if (!manifest) return [];
  validateSotManifest(manifest, { root, episode, sourceRoot: root });
  return manifest.clips.map(clip => ({ ...decisionForSot(clip, root), kind: "sot", timelineStartSec: Number(clip.startSec), timelineEndSec: Number(clip.endSec), creditOverlay: { text: clip.attributionLine || clip.creditText, position: "top-left", visible: true, requiredForEntireClip: true } }));
}

/** Project locked SOT beats onto a chapter render window; gen.mjs consumes these exact windows. */
export function buildSotRenderWindows(beats = [], { chapterStartSec = 0, chapterEndSec = Infinity } = {}) {
  const chapterStart = Number(chapterStartSec), chapterEnd = Number(chapterEndSec);
  if (!Number.isFinite(chapterStart) || chapterStart < 0 || !(Number.isFinite(chapterEnd) || chapterEnd === Infinity) || chapterEnd <= chapterStart) throw new Error("SOT render window requires a valid chapter interval");
  return beats.flatMap(clip => {
    const startSec = Math.max(Number(clip.timelineStartSec), chapterStart), endSec = Math.min(Number(clip.timelineEndSec), chapterEnd);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) return [];
    return [{ clip, startSec, endSec, durationSec: endSec - startSec, sourceOffsetSec: Number(clip.localFileStartSec ?? 0), visualMode: clip.visualMode, muted: clip.mediaType === "video", credit: clip.credit?.text || "", creditOverlay: clip.creditOverlay }];
  });
}

export function buildSotMixCues(manifest, { root = process.cwd(), episode = manifest?.episode, durationSec = Infinity, policy = null } = {}) {
  if (!manifest) return [];
  const mix = policy || JSON.parse(fs.readFileSync(path.join(root, "build", "config", "sot_policy.json"), "utf8"));
  validateSotManifest(manifest, { root, episode, sourceRoot: root });
  return manifest.clips.filter(clip => (clip.audioMode || "baked-in-narration") === "separate-source").map(clip => {
    const startSec = Number(clip.startSec), endSec = Number(clip.endSec);
    if (endSec > durationSec) throw new Error(`SOT ${clip.id} ends after the narration/render duration`);
    const absolute = path.resolve(root, clip.file);
    if (!inside(path.resolve(root), absolute) || !fs.existsSync(absolute)) throw new Error(`SOT ${clip.id} audio source is missing or outside the project`);
    const defaults = mix.defaultMix || {};
    return {
      id: clip.id,
      file: absolute,
      path: absolute,
      fileSha256: sha(absolute),
      sourceStartSec: Number(clip.localFileStartSec ?? 0),
      startSec,
      endSec,
      durationSeconds: endSec - startSec,
      volume: Number.isFinite(Number(clip.volume)) ? Number(clip.volume) : 1,
      duckMusicDb: Number(clip.duckMusicDb ?? defaults.duckMusicDb ?? -18),
      ambienceDb: Number(clip.ambienceDb ?? defaults.ambienceDb ?? -30),
      fadeInMs: Number(clip.fadeInMs ?? defaults.fadeInMs ?? 80),
      fadeOutMs: Number(clip.fadeOutMs ?? defaults.fadeOutMs ?? 120),
      audioMode: "separate-source",
    };
  });
}

export function stageJobSotManifest({ root, episode, jobDir, sourceRelative, targetFile, assetPrefix = null, replace = false }) {
  if (!safeRelative(sourceRelative)) throw new Error("job SOT input must be a safe relative path");
  const jobRoot = fs.realpathSync.native(jobDir), source = fs.realpathSync.native(path.resolve(jobDir, sourceRelative));
  if (!inside(jobRoot, source) || !fs.statSync(source).isFile()) throw new Error("job sot.json escapes the active job or is not a file");
  const input = JSON.parse(fs.readFileSync(source, "utf8"));
  validateSotManifest(input, { root, episode, sourceRoot: jobRoot });
  const stagedClips = [];
  for (const clip of input.clips) {
    const clipPath = fs.realpathSync.native(path.resolve(jobRoot, clip.file));
    if (!inside(jobRoot, clipPath) || !fs.statSync(clipPath).isFile()) throw new Error(`job SOT ${clip.id} file escapes the active job`);
    const ext = path.extname(clipPath).toLowerCase().replace(/[^a-z0-9.]/g, "") || ".bin";
    const relative = `${assetPrefix || `assets/sot/${episode}`}/${clip.id}${ext}`;
    const destination = path.join(root, relative);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (fs.existsSync(destination) && sha(destination) !== sha(clipPath) && !replace) throw new Error(`SOT intake hash-conflict: ${relative}`);
    if (!fs.existsSync(destination) || replace && sha(destination) !== sha(clipPath)) fs.copyFileSync(clipPath, destination);
    stagedClips.push({ ...clip, file: relative, fileSha256: sha(destination) });
  }
  const normalized = { ...input, episode: String(episode).toUpperCase(), clips: stagedClips, sourceInput: { file: sourceRelative, sha256: sha(source) } };
  const destination = path.resolve(root, targetFile);
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const bytes = `${JSON.stringify(normalized, null, 2)}\n`;
  if (fs.existsSync(destination) && fs.readFileSync(destination, "utf8") !== bytes && !replace) throw new Error(`SOT intake hash-conflict: ${targetFile}`);
  if (!fs.existsSync(destination) || replace && fs.readFileSync(destination, "utf8") !== bytes) fs.writeFileSync(destination, bytes);
  return { file: targetFile, sha256: sha(destination), sourceSha256: sha(source), clips: stagedClips };
}
