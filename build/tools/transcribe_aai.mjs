#!/usr/bin/env node
// AssemblyAI-backed transcription — cloud STT, MANDATORY first choice (§2.2, §14).
// NO FALLBACK: if this fails, STOP and tell the user. Never silently drop to local whisper.
// Drop-in replacement for transcribe_fast.py: same CLI contract, same output JSON shape
// (segments[].start/end/text + words[].start/end/word, all in SECONDS).
// Usage: npm run transcribe -- <audio.mp3> --language de --output_dir videos/EpXXX/build/transcript/
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
import {episodeFrom} from "./lib/stage_journal.mjs";
import {normalizeAssemblyAiLanguage} from "./lib/assemblyai_language.mjs";
import {probeAudioSampleRateHz, probeDurationMs} from "./lib/media_duration.mjs";
import {flagValue, renameWithRetry, sha256File} from "./lib/files.mjs";
import {assemblyAiRequest} from "./lib/assemblyai_http.mjs";
import {loadEnv as loadResolvedEnv, credential} from "./lib/env.mjs";
import {adaptRetainedS05, writeNarrationAlignmentArtifact} from "./lib/narration_alignment.mjs";
verifyGateIntegrity("transcribe_aai.mjs");

const ROOT = process.cwd();
import { autoLogInvocation } from "./lib/invocation_log.mjs";
autoLogInvocation("transcribe_aai.mjs", process.argv.slice(2));
const resolvedEnv = loadResolvedEnv(ROOT);
function loadEnv(name, required = false) {
  const value = process.env[name] || credential(resolvedEnv, name);
  if (value) return value;
  if (required) {
    console.error(`\n${"#".repeat(70)}\n# ✘ MISSING KEY: ${name} not found in environment or .env\n# Add it to .env and run npm run preflight to verify.\n${"#".repeat(70)}\n`);
    process.exit(2);
  }
  return null;
}

/** Persist the word-level timing adapter beside the retained S05 transcript. */
export function retainS05NarrationAlignment({root = ROOT, transcript, audio, chapters = [], episodeId, engineCommit} = {}) {
  const artifact = adaptRetainedS05({transcript, audio, chapters, episodeId, engineCommit});
  return writeNarrationAlignmentArtifact({root, episode: episodeId, artifact});
}

function currentEngineCommit(root) {
  let engineRoot = root;
  try {
    const pointer = JSON.parse(fs.readFileSync(path.join(root, "build", "channel_project.json"), "utf8"));
    if (pointer?.schemaVersion === 1 && typeof pointer.engineRoot === "string" && pointer.engineRoot.trim()) engineRoot = path.resolve(root, pointer.engineRoot);
  } catch {}
  const result = spawnSync("git", ["rev-parse", "HEAD"], {cwd: engineRoot, encoding: "utf8", windowsHide: true, shell: false});
  const commit = result.status === 0 ? String(result.stdout || "").trim() : "";
  if (!/^[a-f0-9]{40,64}$/i.test(commit)) throw new Error("cannot retain NarrationAlignmentV1 without a valid engine commit");
  return commit.toLowerCase();
}
const argv = process.argv.slice(2);
// Skip the value that belongs to a preceding --flag, so `--language de audio.mp3` (flags before
// the positional arg, a common invocation style) doesn't pick up "de" as the audio path.
let audioPath = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith("--")) { i++; continue; }
  audioPath = argv[i];
  break;
}
const flag = (name, dflt = null) => flagValue(argv, `--${name}`, dflt);
const sourceInterviewNavigation = argv.includes("--source-interview-navigation");
const navigationFlags = {speaker_labels: argv.includes("--speaker-labels"), entity_detection: argv.includes("--entity-detection"), auto_highlights: argv.includes("--key-phrases")};
const requestedNavigationFlags = Object.values(navigationFlags).some(Boolean);
if (!audioPath) { console.error("usage: npm run transcribe -- <audio.mp3> [--language de] [--output_dir dir] [--source-interview-navigation --speaker-labels --entity-detection --key-phrases]"); process.exit(2); }
if (requestedNavigationFlags && !sourceInterviewNavigation) { console.error("navigation metadata flags require --source-interview-navigation; narration transcription never enables them"); process.exit(2); }
if (sourceInterviewNavigation && !requestedNavigationFlags) { console.error("source interview navigation requires at least one opt-in metadata flag"); process.exit(2); }
if (sourceInterviewNavigation && !flag("output_dir", null)) { console.error("source interview navigation requires an explicit --output_dir and never writes the narration audio.json path"); process.exit(2); }
if (!fs.existsSync(audioPath)) { console.error(`✘ audio file not found: ${audioPath}`); process.exit(2); }
let audioDurationMs;
try { audioDurationMs = probeDurationMs(audioPath); }
catch (error) { console.error(`✘ could not determine real audio duration for ${audioPath}: ${error.message}`); process.exit(1); }
const language = flag("language");
let providerLanguage;
try {
  providerLanguage = normalizeAssemblyAiLanguage(language);
} catch (error) {
  console.error(`\n✘ ${error.message}`);
  process.exit(2);
}
const KEY = loadEnv("ASSEMBLYAI_API_KEY", true);
// FAIL-CLOSED (2026-07-28): without --output_dir this used to default to "." (repo root),
// silently misplacing the transcript instead of videos/<EP>/build/transcript/ -- caught during
// an episode restart when the transcript landed at the repo root and had to be moved by hand.
// Derive the destination from the declared episode instead of trusting the caller to remember
// the exact flag every time.
const explicitOutputDir = flag("output_dir", null);
let outputDir = explicitOutputDir;
if (!outputDir) {
  const episode = episodeFrom(ROOT);
  if (!episode) { console.error("✘ no --output_dir given and no episode declared (build/production_mode.json) to derive one from"); process.exit(2); }
  outputDir = path.join("videos", episode, "build", "transcript");
}
fs.mkdirSync(outputDir, { recursive: true });

// STOP-AND-TELL rule: 401/402/403/429 = key problem. No fallback, no silence.
function quotaFail(status, body = "") {
  const reason = status === 429 ? "RATE-LIMITED / QUOTA EXHAUSTED"
    : status === 401 ? "INVALID OR EXPIRED KEY"
    : status === 402 ? "OUT OF CREDIT"
    : status === 403 ? "ACCESS DENIED"
    : `HTTP ${status}`;
  console.error(`\n${"#".repeat(70)}`);
  console.error(`# ✘ ASSEMBLYAI API ERROR: ${reason}`);
  console.error(`# HTTP status: ${status}`);
  if (body) console.error(`# Response: ${body.slice(0, 200)}`);
  console.error(`#`);
  console.error(`# ACTION REQUIRED — do NOT fall back to local whisper:`);
  console.error(`#   401/403: check ASSEMBLYAI_API_KEY in .env — it may be invalid or rotated`);
  console.error(`#   402: top up AssemblyAI credit at assemblyai.com`);
  console.error(`#   429: quota exhausted — wait or upgrade your AssemblyAI plan`);
  console.error(`# After fixing, re-run: npm run transcribe -- ${audioPath} --language ${language || "de"} --output_dir ${outputDir}`);
  console.error(`${"#".repeat(70)}\n`);
  process.exit(1);
}

// Uploads can be large, so allow 15 minutes for the full exchange. Submission and polling
// requests get two minutes. POSTs are deliberately not retried: their remote outcome can be
// ambiguous after a transport failure and replaying them may create duplicate transcription jobs.
const UPLOAD_TIMEOUT_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 2 * 60 * 1000;
const httpsPost = (hostname, urlPath, headers, body, timeoutMs = REQUEST_TIMEOUT_MS) => assemblyAiRequest({hostname, path: urlPath, method: "POST", headers, body, timeoutMs});
const httpsGet = (hostname, urlPath, headers) => assemblyAiRequest({hostname, path: urlPath, method: "GET", headers, timeoutMs: REQUEST_TIMEOUT_MS});

async function upload(filePath) {
  const data = fs.readFileSync(filePath);
  const sizeMb = (data.length / 1024 / 1024).toFixed(1);
  console.log(`→ uploading ${path.basename(filePath)} (${sizeMb} MiB) to AssemblyAI…`);
  const t = Date.now();
  const { status, body } = await httpsPost("api.assemblyai.com", "/v2/upload",
    { authorization: KEY, "content-type": "application/octet-stream", "content-length": data.length },
    data, UPLOAD_TIMEOUT_MS);
  if (status !== 200) quotaFail(status, body);
  console.log(`  upload done in ${((Date.now() - t) / 1000).toFixed(1)}s`);
  const uploadUrl = JSON.parse(body).upload_url;
  if (!uploadUrl) { console.error(`\n✘ AssemblyAI /v2/upload returned 200 but no upload_url in the response body:\n${body.slice(0, 300)}`); process.exit(1); }
  return uploadUrl;
}

async function submit(audio_url) {
  const payload = { audio_url, speech_models: ["universal-3-5-pro", "universal-2"], punctuate: true, format_text: true };
  if (sourceInterviewNavigation) Object.assign(payload, navigationFlags);
  payload.language_code = providerLanguage;
  const { status, body } = await httpsPost("api.assemblyai.com", "/v2/transcript",
    { authorization: KEY, "content-type": "application/json" },
    JSON.stringify(payload));
  if (status !== 200) quotaFail(status, body);
  const { id } = JSON.parse(body);
  console.log(`  job submitted: ${id}`);
  return id;
}

async function poll(id) {
  let dots = 0;
  while (true) {
    const { status, body } = await httpsGet("api.assemblyai.com", `/v2/transcript/${id}`, { authorization: KEY });
    if (status !== 200) quotaFail(status, body);
    const json = JSON.parse(body);
    if (json.status === "completed") { process.stdout.write("\n"); return json; }
    if (json.status === "error") { console.error(`\n✘ AssemblyAI job error: ${json.error}`); process.exit(1); }
    // The stage may outlive a caller's terminal/tool window. Progress output to a closed
    // inherited pipe raises EPIPE and can discard an otherwise completed AssemblyAI job;
    // heartbeat state already records liveness, so keep polling pipe-safe and quiet.
    dots++;
    await new Promise(r => setTimeout(r, 3000));
  }
}

function toSegments(words, gapMs = 700) {
  const segments = [];
  let cur = null;
  for (const w of words) {
    const start = w.start / 1000, end = w.end / 1000;
    if (!cur || (w.start - cur._lastEndMs) > gapMs) {
      if (cur) segments.push(cur);
      cur = { id: segments.length, start, end, text: "", words: [], _lastEndMs: w.end };
    }
    cur.words.push({ start, end, word: ` ${w.text}`, confidence: w.confidence });
    cur.text += (cur.text ? " " : "") + w.text;
    cur.end = end;
    cur._lastEndMs = w.end;
  }
  if (cur) segments.push(cur);
  for (const s of segments) delete s._lastEndMs;
  return segments;
}

const t0 = Date.now();
const upload_url = await upload(audioPath);
const id = await submit(upload_url);
const result = await poll(id);
// NO FALLBACK / fail-closed: a "completed" job with zero words is not a valid transcription
// (silent audio, wrong language detection, API bug). Writing an empty-segments audio.json would
// look like a successful transcript to every downstream consumer (gen.mjs burns in zero captions)
// instead of stopping and telling the user, per this file's own header doctrine.
if (!Array.isArray(result.words) || result.words.length === 0) {
  console.error(`\n${"#".repeat(70)}\n# ✘ ASSEMBLYAI RETURNED ZERO WORDS for a "completed" job (id ${id})\n# This is not a valid transcription -- do not write audio.json and continue.\n# Check the source audio (silence? wrong --language?) and re-run.\n${"#".repeat(70)}\n`);
  process.exit(1);
}
if (sourceInterviewNavigation) {
  const name = path.basename(audioPath, path.extname(audioPath));
  const navigation = {
    schemaVersion: 1,
    kind: "source-audio-navigation-metadata",
    navigationOnly: true,
    sourceKind: "interview-or-credited-excerpt",
    provider: "assemblyai-v2",
    providerTranscriptId: result.id || id,
    audioDurationMs,
    requestedFeatures: navigationFlags,
    utterances: Array.isArray(result.utterances) ? result.utterances.map(row => ({start: Number(row.start || 0) / 1000, end: Number(row.end || 0) / 1000, speaker: row.speaker || null, text: String(row.text || "")})) : [],
    entities: Array.isArray(result.entities) ? result.entities.map(row => ({entityType: row.entity_type || row.entityType || null, text: String(row.text || ""), start: Number(row.start || 0) / 1000, end: Number(row.end || 0) / 1000})) : [],
    keyPhrases: Array.isArray(result.auto_highlights_result?.results) ? result.auto_highlights_result.results.map(row => ({text: String(row.text || ""), count: Number(row.count || 0), rank: Number(row.rank || 0), timestamps: Array.isArray(row.timestamps) ? row.timestamps.map(time => ({start: Number(time.start || 0) / 1000, end: Number(time.end || 0) / 1000})) : []})) : [],
    transcribedAt: new Date().toISOString(),
  };
  const outputPath = path.join(outputDir, `${name}.navigation.json`);
  const temporary = `${outputPath}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(navigation, null, 2), {flag: "wx"});
  renameWithRetry(temporary, outputPath, {removeSourceOnFailure: true});
  console.log(`✔ transcribe_aai: source navigation metadata only → ${outputPath}`);
  process.exit(0);
}
const segments = toSegments(result.words || []);

// PROVENANCE ATTESTATION (2026-07-12): the output shape is identical to transcribe_fast.py's
// by design (drop-in contract, see header) — a file's shape can never prove which engine ran.
// `engine` is the only reliable signal audit_all.mjs's PROVENANCE gate can check; never remove.
const out = { text: result.text || "", segments, language: result.language_code || providerLanguage, engine: "assemblyai-v2", audioDurationMs, audioFile: path.relative(ROOT, path.resolve(audioPath)).replaceAll("\\", "/"), audioSha256: sha256File(audioPath), providerTranscriptId: result.id || id, transcribed_at: new Date().toISOString() };
// Naming-contract fix (2026-07-11): gen.mjs/audit_all.mjs/audit_gloss.mjs all hardcode
// videos/EpXXX/build/transcript/audio.json as the read path, regardless of the source audio
// file's own name (TH_Converted.mp3 per master §2 step 2). Writing only "<inputbasename>.json"
// silently disabled burned-in captions (gen.mjs WARN, easy to miss) and failed the audit
// provenance gate's transcript check. Always emit audio.json (the contract every downstream
// consumer expects) — also keep the input-named copy for traceability/debugging.
const name = path.basename(audioPath, path.extname(audioPath));
const namedPath = path.join(outputDir, `${name}.json`);
const canonicalPath = path.join(outputDir, "audio.json");
fs.writeFileSync(namedPath, JSON.stringify(out, null, 2), "utf8");
if (path.resolve(namedPath) !== path.resolve(canonicalPath))
  fs.writeFileSync(canonicalPath, JSON.stringify(out, null, 2), "utf8");
console.log(`✔ transcribe_aai: ${segments.length} segments, ${((Date.now() - t0) / 1000).toFixed(1)}s → ${canonicalPath}`);

const alignmentEpisodeMatch = outputDir.match(/(?:^|[\\/])videos[\\/](EP\d{3})[\\/]/i);
if (alignmentEpisodeMatch) {
  const episodeId = alignmentEpisodeMatch[1].toUpperCase();
  const alignmentPath = retainS05NarrationAlignment({
    root: ROOT,
    transcript: out,
    audio: {sha256: out.audioSha256, durationMs: audioDurationMs, sampleRateHz: probeAudioSampleRateHz(audioPath)},
    chapters: Array.isArray(out.chapters) ? out.chapters : [],
    episodeId,
    engineCommit: currentEngineCommit(ROOT),
  });
  console.log(`transcribe_aai: retained word alignment at ${alignmentPath}`);
}

// AUTO-LOG (2026-07-12): state updates are tooling, not agent discipline (§0) — this step now
// logs itself instead of relying on an agent to remember to write PIPELINE_STATE.md by hand.
const epMatch = outputDir.match(/videos[\\/](Ep\w+)[\\/]/);
const stateSubject = epMatch ? `transcribe ${path.basename(audioPath)} ${epMatch[1]} (assemblyai-v2)` : `transcribe ${path.basename(audioPath)} (assemblyai-v2)`;
spawnSync("node", [path.join(ROOT, "build", "tools", "state.mjs"), "step", stateSubject, "--status", "done", "--note", `${segments.length} segments`, "--auto"], { stdio: "inherit", env: { ...process.env, PIPELINE_INTERNAL_CALL: "1" } });
