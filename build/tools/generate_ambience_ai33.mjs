#!/usr/bin/env node
/** Fresh per-episode AI33/Suno ambience producer.  It never reads or reuses a prior episode batch. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { runLlmTask } from "./lib/llm_client.mjs";
import { createAi33MusicClient, requireMusicTaskGeneratedAt, requireMusicTaskModel } from "./lib/ai33_music_client.mjs";
import { resolveAmbienceSource } from "./lib/ambience_planner.mjs";
import { flagValue, readJson, writeJson, timestamp } from "./lib/files.mjs";

export class AmbiencePromptSafetyError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "AmbiencePromptSafetyError";
    this.code = code;
    this.details = details;
  }
}

export class AmbienceGenerationError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "AmbienceGenerationError";
    this.code = code;
    this.details = details;
  }
}

const text = value => String(value ?? "").trim();
const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
const sha256File = file => sha256(fs.readFileSync(file));
const SAFE = Object.freeze({
  textures: ["deep", "diffuse", "low", "distant", "subtle", "soft", "granular", "hollow", "airy", "organic", "metallic", "aqueous", "wooden", "urban", "spatial", "room", "industrial", "evolving", "steady", "continuous", "warm", "analog", "bright", "clean", "synthetic", "filtered", "digital", "archival", "dark", "restrained", "sparse", "wooden", "mechanical", "ceramic", "frozen", "windy", "rainy", "crowded", "sacred", "historical"],
  instrumentation: ["sub-bass drone", "deep sub-bass drone", "low rumble", "distant low rumble", "slow evolving pads", "distant air", "filtered noise", "soft water movement", "distant machinery", "muted city wash", "low bowed texture", "wide granular bed", "room tone", "dark low frequency layer", "soft wind", "ice resonance", "soft rain wash", "quiet fire crackle", "cave water drops", "distant crowd murmur", "cathedral air", "distant town wash", "distant battlefield air", "hospital room tone", "office room tone", "retail air conditioning", "quiet kitchen room tone", "aircraft cabin hum", "server fan wash", "filtered synthetic air", "deep ocean pressure", "river movement", "forest air", "industrial motor wash"],
  moods: ["calm", "tense", "mysterious", "watchful", "vast", "quiet", "documentary", "neutral", "meditative", "somber", "suspended", "focused", "clinical", "consumer", "historical", "unsettled"],
  adjustments: ["more diffuse", "lower variation", "softer attack"],
  safety: ["no percussion", "no vocals", "no lyrics", "no lead melody", "no hook", "no abrupt transients", "speech frequencies clear", "loopable with a gentle crossfade"],
});
const CONTROLLED = new Set(Object.values(SAFE).flatMap(values => values.map(value => value.toLowerCase())));
const ROLES = Object.freeze({
  "desert-wind": ["airy", "soft wind", "distant air", "vast"],
  "arctic-ice": ["frozen", "ice resonance", "hollow", "vast"],
  "rain-storm": ["rainy", "soft rain wash", "diffuse", "watchful"],
  "fire-crackle": ["organic", "quiet fire crackle", "warm", "steady"],
  "cave-drip": ["hollow", "cave water drops", "aqueous", "distant"],
  "night-insects-countryside": ["organic", "distant air", "quiet", "watchful"],
  "market-crowd-murmur": ["crowded", "distant crowd murmur", "urban", "steady"],
  "cathedral-temple-air": ["sacred", "cathedral air", "hollow", "suspended"],
  "medieval-town": ["historical", "distant town wash", "organic", "warm"],
  "battlefield-distant": ["distant battlefield air", "low rumble", "somber", "no percussion"],
  "hospital-lab": ["clinical", "hospital room tone", "steady", "neutral"],
  "office-courtroom": ["focused", "office room tone", "room", "neutral"],
  "retail-store-hum": ["clean", "retail air conditioning", "bright", "steady"],
  kitchen: ["warm", "quiet kitchen room tone", "organic", "steady"],
  "aircraft-cabin": ["mechanical", "aircraft cabin hum", "steady", "distant"],
  "server-room-digital": ["digital", "server fan wash", "synthetic", "steady"],
  "space-room-tone": ["spatial", "filtered synthetic air", "filtered noise", "vast"],
  "documentary-room-tone": ["quiet", "office room tone", "room", "neutral", "steady"],
  "ocean-deep-sea": ["deep", "deep ocean pressure", "aqueous", "vast"],
  river: ["aqueous", "river movement", "organic", "calm"],
  forest: ["organic", "forest air", "wide granular bed", "watchful"],
  city: ["urban", "muted city wash", "distant air", "watchful"],
  "machinery-industrial": ["industrial", "industrial motor wash", "metallic", "tense"],
  "sub-bass-drone": ["deep", "sub-bass drone", "low rumble", "mysterious"],
});
const DENYLIST = [
  "lyrics", "lyric", "vocal", "vocals", "singer", "verse", "chorus", "song", "artist", "band", "performer", "cover", "remix", "soundalike", "sound alike", "in the style of", "imitate", "imitation", "copyright", "melody-forward", "lead melody", "recognizable melody", "hook", "brand", "film", "movie", "game", "person", "celebrity", "famous",
];
const NAME_DENYLIST = ["taylor swift", "the beatles", "michael jackson", "disney", "marvel", "nintendo", "sony", "apple", "google", "youtube", "spotify", "netflix"];
const TOKEN_RE = /\b[A-Za-z][A-Za-z'-]*\b/g;

function scanPromptInput(value) {
  const raw = text(value);
  const lower = raw.toLowerCase();
  if (!raw) return;
  for (const term of [...DENYLIST, ...NAME_DENYLIST]) if (new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(lower)) throw new AmbiencePromptSafetyError("prompt-denylist", `ambience prompt contains denied term: ${term}`, { term });
  if (/['“”"`]([^'“”"`\n]{3,})['“”"`]/.test(raw) || /\r?\n/.test(raw)) throw new AmbiencePromptSafetyError("prompt-lyric-text", "ambience prompt rejects quoted or multiline lyric-like text");
  for (const token of raw.match(TOKEN_RE) || []) {
    if (/^[A-Z][a-z]{2,}$/.test(token) || /^[A-Z]{2,}$/.test(token)) throw new AmbiencePromptSafetyError("prompt-proper-noun", `ambience prompt rejects capitalized proper-noun token: ${token}`, { token });
  }
}

export function assertAmbiencePromptSafe(prompt) {
  scanPromptInput(prompt);
  return prompt;
}

function descriptorWords(descriptors) {
  const list = Array.isArray(descriptors) ? descriptors : text(descriptors).split(",").map(value => value.trim()).filter(Boolean);
  for (const descriptor of list) {
    scanPromptInput(descriptor);
    const normalized = text(descriptor).toLowerCase();
    if (!CONTROLLED.has(normalized)) throw new AmbiencePromptSafetyError("prompt-descriptor-not-controlled", `ambience descriptor is outside the controlled vocabulary: ${descriptor}`, { descriptor });
  }
  return list.map(text).filter(Boolean);
}

export function buildAmbiencePrompt({ role, durationSec, descriptors = null, sonicIdentity = null, adjustment = false } = {}) {
  const normalizedRole = text(role).toLowerCase();
  if (!ROLES[normalizedRole]) throw new AmbiencePromptSafetyError("prompt-role-not-controlled", `ambience role is not controlled: ${role}`);
  const identityDescriptors = sonicIdentity?.descriptors || sonicIdentity?.promptDescriptors || [];
  const baseDescriptors = Array.isArray(descriptors) ? descriptors : descriptors ? text(descriptors).split(",").map(value => value.trim()).filter(Boolean) : ROLES[normalizedRole];
  const selected = descriptorWords([...new Set([...baseDescriptors, ...identityDescriptors].map(text).filter(Boolean))]);
  const duration = Number(durationSec);
  if (!Number.isFinite(duration) || duration <= 0) throw new AmbiencePromptSafetyError("prompt-duration-invalid", "ambience prompt requires a positive role duration");
  const prompt = [
    `instrumental ambient texture for ${normalizedRole}`,
    selected.join(", "),
    adjustment ? "more diffuse, lower variation, softer attack" : "slow evolving and steady",
    `long enough to span ${Math.ceil(duration)} seconds`,
    "no percussion, no vocals, no lyrics, no lead melody, no hook, no abrupt transients, speech frequencies clear, loopable with a gentle crossfade",
  ].join("; ");
  const safetyTerms = SAFE.safety.map(value => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  assertAmbiencePromptSafe(prompt.replace(new RegExp(`\\b(?:${safetyTerms})\\b`, "gi"), ""));
  return prompt;
}

function roleRows(plan = []) {
  const rows = Array.isArray(plan) ? plan : [...(plan.beds || plan.cues || []), ...(plan.roomToneBedPlan ? [plan.roomToneBedPlan] : [])];
  const groups = new Map();
  for (const row of rows) {
    const role = text(row.role || row.ambienceRole).toLowerCase();
    if (!ROLES[role]) throw new AmbienceGenerationError("ambience-role-invalid", `planner emitted an unsupported ambience role: ${role}`);
    const duration = Number(row.durationSec ?? (Number(row.endSec) - Number(row.startSec)));
    const group = groups.get(role) || { role, durationSec: 0, rows: [], sonicIdentity: row.sonicIdentity || null };
    group.durationSec = Math.max(group.durationSec, Number.isFinite(duration) ? duration : 0);
    group.sonicIdentity ||= row.sonicIdentity || null;
    group.rows.push(row);
    groups.set(role, group);
  }
  return [...groups.values()];
}

function generatedProvenance({ requestId, model, prompt, generatedAt }) {
  if (!model) throw new AmbienceGenerationError("ai33-model-missing", "AI33 ambience provenance requires a model id", { requestId });
  if (!requestId) throw new AmbienceGenerationError("ai33-request-id-missing", "AI33 ambience provenance requires a request id");
  return {
    provider: "ai33", service: "suno", model, requestId,
    promptSha256: sha256(prompt), generatedAt,
    rights: { basis: "generated", commercialUseNote: "verify AI33/Suno commercial terms on the user's account" },
    basis: "generated",
  };
}

export function validateAmbienceReview(review, { producerRunId, reviewerRunId } = {}) {
  if (!review || review.auditioned !== true) return { ok: false, code: "ambience-review-not-auditioned" };
  if (!reviewerRunId || reviewerRunId === producerRunId || text(review.reviewerRunId) !== text(reviewerRunId)) return { ok: false, code: "ambience-review-not-independent" };
  const checks = review.checks || review;
  const required = ["noVocalsOrLyrics", "noRecognizableMelody", "steadyUnderNarration", "noAbruptTransients", "loopSeamPass"];
  const failed = required.filter(key => checks[key] !== true);
  if (failed.length) return { ok: false, code: "ambience-review-failed", failed };
  if (text(review.observedAudio || review.observedMusic || review.reason).length < 30) return { ok: false, code: "ambience-review-observation-missing" };
  return { ok: true, checks: Object.fromEntries(required.map(key => [key, true])) };
}

export async function reviewAmbienceCandidate({ root = process.cwd(), episode, file, role, producerRunId, reviewerRunId, reviewer = null } = {}) {
  if (!reviewerRunId || reviewerRunId === producerRunId) return { auditioned: false, reviewerRunId, checks: {}, reason: "producer and reviewer runs must differ" };
  if (typeof reviewer === "function") return reviewer({ root, episode, file, role, producerRunId, reviewerRunId });
  const extension = path.extname(file).toLowerCase();
  const mime = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".m4a": "audio/mp4", ".flac": "audio/flac" }[extension];
  if (!mime) throw new AmbienceGenerationError("ambience-audio-format-unsupported", `unsupported ambience review format: ${extension}`);
  const result = await runLlmTask(root, "music-review", {
    userText: `You are an independent ambience-bed reviewer for role ${role}. Listen to the attached audio and return ONLY JSON with auditioned, observedAudio, reason, and checks: noVocalsOrLyrics, noRecognizableMelody, steadyUnderNarration, noAbruptTransients, loopSeamPass. The checks must describe what is actually heard.`,
    media: [{ mimeType: mime, base64: fs.readFileSync(file).toString("base64") }],
    jsonMode: true, episode, transmissionPurpose: "audio-review", disableCache: true,
  });
  if (!result?.text) return { auditioned: false, reviewerRunId, checks: {}, reason: result?.reason || "reviewer returned no text", authoredBy: result?.authoredBy || null };
  let parsed;
  try { parsed = JSON.parse(result.text); } catch { return { auditioned: false, reviewerRunId, checks: {}, reason: "reviewer returned malformed JSON", authoredBy: result.authoredBy || null }; }
  return { ...parsed, reviewerRunId, reviewerAgent: result.authoredBy?.provider || null, reviewerModel: result.authoredBy?.model || null, authoredBy: result.authoredBy || null };
}

export async function generateAmbienceBeds({ root = process.cwd(), episode, plan, producerRunId, reviewerRunId, ai33 = null, reviewer = null, fallbackResolvers = {}, policy = {}, outputDir = null, now = () => new Date().toISOString() } = {}) {
  const maxPerRole = Number(policy.maxGenerationsPerRole ?? 2), maxEpisode = Number(policy.maxGenerationsPerEpisode ?? 8);
  if (!/^EP\d{3}$/.test(String(episode || "").toUpperCase())) throw new AmbienceGenerationError("episode-invalid", "ambience generation requires an EP### episode");
  if (!Number.isInteger(maxPerRole) || maxPerRole < 1 || maxPerRole > 2 || !Number.isInteger(maxEpisode) || maxEpisode < 1 || maxEpisode > 8) throw new AmbienceGenerationError("ambience-policy-invalid", "ambience generation caps must be integer values of at most 2 per role and 8 per episode", { maxPerRole, maxEpisode });
  if (!producerRunId || !reviewerRunId || producerRunId === reviewerRunId) throw new AmbienceGenerationError("reviewer-not-independent", "ambience producer and reviewer run ids must differ");
  const groups = roleRows(plan);
  const materialRoot = outputDir || path.join(root, "build", "runtime", "media-cache", "ambience", String(episode).toUpperCase(), `${producerRunId}-${crypto.randomBytes(4).toString("hex")}`);
  const projectRoot = path.resolve(root), resolvedMaterialRoot = path.resolve(materialRoot);
  if (resolvedMaterialRoot === projectRoot || !resolvedMaterialRoot.startsWith(`${projectRoot}${path.sep}`)) throw new AmbienceGenerationError("ambience-output-escape", "ambience output must remain inside the project");
  const episodeRoot = path.resolve(root, "build", "runtime", "media-cache", "ambience", String(episode).toUpperCase());
  if (resolvedMaterialRoot !== episodeRoot && !resolvedMaterialRoot.startsWith(`${episodeRoot}${path.sep}`)) throw new AmbienceGenerationError("ambience-output-episode-mismatch", "ambience output must be scoped to the current episode");
  if (fs.existsSync(materialRoot)) throw new AmbienceGenerationError("ambience-output-reuse", "ambience output directory already exists; cross-run reuse is forbidden", { materialRoot });
  fs.mkdirSync(materialRoot, { recursive: true });
  const client = ai33 || createAi33MusicClient(root), generatedFiles = [], beds = [], roles = [], fallbackOptions = { ...fallbackResolvers, generated: null };
  let attempts = 0;
  try {
    for (const group of groups) {
      const initial = buildAmbiencePrompt({ role: group.role, durationSec: group.durationSec, sonicIdentity: group.sonicIdentity });
      let accepted = null, lastFailure = null;
      for (let attempt = 1; attempt <= maxPerRole; attempt += 1) {
        if (attempts >= maxEpisode) { lastFailure = { code: "ambience-generation-cap", maxEpisode }; break; }
        attempts += 1;
        const prompt = attempt === 1 ? initial : buildAmbiencePrompt({ role: group.role, durationSec: group.durationSec, sonicIdentity: group.sonicIdentity, adjustment: true });
        let generated;
        try { generated = await client.generateInstrumental({ prompt, durationSec: group.durationSec, includeDuration: true }); }
        catch (error) { lastFailure = { code: "ai33-unavailable", message: error.message }; break; }
        const model = requireMusicTaskModel(generated.task, generated.requestId);
        const requestId = generated.requestId;
        const generatedAt = requireMusicTaskGeneratedAt(generated.task, requestId);
        const provenance = generatedProvenance({ requestId, model, prompt, generatedAt });
        const url = generated.urls[0];
        const extension = path.extname(new URL(url).pathname).toLowerCase() || ".mp3";
        const file = path.join(materialRoot, `${group.role}-${attempt}${extension}`);
        await client.download(url, file);
        generatedFiles.push(file);
        let review;
        try {
          review = await reviewAmbienceCandidate({ root, episode, file, role: group.role, producerRunId, reviewerRunId, reviewer });
        } catch (error) {
          review = { auditioned: false, reviewerRunId, checks: {}, reason: error.message, reviewerErrorCode: error.code || "ambience-review-error" };
        }
        const verdict = validateAmbienceReview(review, { producerRunId, reviewerRunId });
        if (verdict.ok) { accepted = { file, prompt, provenance, review, sha256: sha256File(file), attempt }; break; }
        lastFailure = { code: verdict.code, failed: verdict.failed || [], attempt };
        fs.rmSync(file, { force: true });
        generatedFiles.splice(generatedFiles.indexOf(file), 1);
      }
      if (!accepted) {
        const fallback = await resolveAmbienceSource({ ...group.rows[0], role: group.role, durationSec: group.durationSec }, fallbackOptions);
        const reason = lastFailure || { code: "ai33-generation-miss" };
        if (fallback.source !== "unresolved") {
          for (const row of group.rows) beds.push({ ...row, role: group.role, file: path.relative(root, path.resolve(root, fallback.file)).replaceAll("\\", "/"), fileSha256: fallback.fileSha256 || fallback.sha256, source: fallback.source, status: "selected-fallback", fallbackReason: reason, provenance: fallback.provenance || { basis: fallback.license || fallback.source } });
          roles.push({ role: group.role, source: fallback.source, status: "fallback", reason });
        } else {
          for (const row of group.rows) beds.push({ ...row, role: group.role, status: "intentional-silence", reason: { code: "ambience-no-approved-bed", after: reason } });
          roles.push({ role: group.role, source: "none", status: "no-bed", reason });
        }
        continue;
      }
      for (const row of group.rows) beds.push({ ...row, role: group.role, file: path.relative(root, accepted.file).replaceAll("\\", "/"), fileSha256: accepted.sha256, source: "ai33-reviewed-generated", status: "selected-reviewed", provenance: accepted.provenance, review: { ...accepted.review, producerRunId, reviewerRunId } });
      roles.push({ role: group.role, source: "ai33-reviewed-generated", status: "selected", attempt: accepted.attempt, provenance: accepted.provenance });
    }
    return { schemaVersion: 1, episode: String(episode).toUpperCase(), producerRunId, reviewerRunId, generatedAt: now(), roomToneBed: beds.some(row => row.roomTone === true && row.status !== "intentional-silence" && Boolean(row.file)), roles, beds, transientFiles: generatedFiles.map(file => ({ path: path.relative(root, file).replaceAll("\\", "/"), sha256: sha256File(file), lifetime: "transient-candidate" })), generationAttempts: attempts, maxGenerationsPerRole: maxPerRole, maxGenerationsPerEpisode: maxEpisode };
  } catch (error) {
    for (const file of generatedFiles) fs.rmSync(file, { force: true });
    throw error;
  }
}

export async function runCli(argv = process.argv.slice(2)) {
  const value = flag => flagValue(argv, flag);
  const episode = String(value("--episode")).toUpperCase(), planFile = path.resolve(value("--plan") || "build/ambience_plan.json"), outFile = path.resolve(value("--out") || "build/ambience_manifest.json");
  const producerRunId = String(process.env.STAGE_RUN_ID || value("--producer-run-id")), reviewerRunId = String(process.env.AMBIENCE_REVIEW_RUN_ID || value("--reviewer-run-id"));
  if (!producerRunId || !reviewerRunId) throw new AmbienceGenerationError("stage-run-missing", "ambience producer and independent reviewer run ids are required");
  const manifest = await generateAmbienceBeds({ root: process.cwd(), episode, plan: readJson(planFile), producerRunId, reviewerRunId, policy: readJson(path.join(process.cwd(), "build/config/ambience_policy.json")) });
  writeJson(outFile, manifest);
  console.log(`AMBIENCE GENERATION PASS -> ${path.relative(process.cwd(), outFile)}`);
  return manifest;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) runCli().catch(error => { console.error(`AMBIENCE GENERATION REFUSED [${error.code || "error"}]: ${error.message}`); process.exitCode = 1; });
