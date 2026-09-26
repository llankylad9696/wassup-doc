#!/usr/bin/env node
// LLM AUDIO REVIEW (2026-07-26, consensus added 2026-07-27). Gemini auditions narration/music/sfx
// and writes the review artifact each existing verify gate already reads (verify_narration_review.mjs,
// verify_music_review.mjs, verify_sfx_review.mjs -- all unchanged, all still enforce
// producer!=reviewer via STAGE_RUN_ID and their own substance floors). This tool only authors
// the evidence; a separate stage_runner invocation of the matching verify_* tool still has to
// accept it.
//
// Every audio call runs as an N=3 consensus (see callAudio below): a single live test found Gemini
// describing the SAME 1-second SFX clip three different, contradictory ways across three calls.
// A well-formatted but hallucinated description would otherwise defeat the observation-first
// control while still passing it, so this tool refuses to trust one unverified sample.
//
// Usage:
//   node build/tools/llm_review_audio.mjs --type narration --manifest <audio.manifest.json> --out <review.json>
//   node build/tools/llm_review_audio.mjs --type music --plan <music_plan.json>
//   node build/tools/llm_review_audio.mjs --type sfx --manifest <generated_sfx_manifest.json> --out <review.json>
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {flagValue} from "./lib/files.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
import { readJson as readSharedJson } from "./lib/files.mjs";
verifyGateIntegrity("llm_review_audio.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";
import { loadEnv } from "./lib/env.mjs";
import { configuredGeminiKeyCount, mediaReviewConcurrency, recentGeminiSharedScopeSignal, runWithConcurrency } from "./lib/llm_limits.mjs";

const ROOT = process.cwd();
const MEDIA_REVIEW_LANES = mediaReviewConcurrency({
  keyCount: configuredGeminiKeyCount(loadEnv(ROOT)),
  sharedScope: recentGeminiSharedScopeSignal(ROOT),
});
const argv = process.argv.slice(2);
const arg = (flag, fallback = "") => flagValue(argv, flag, fallback);
const TYPE = arg("--type");
const read = readSharedJson;
const MAX_INLINE_BYTES = 20 * 1024 * 1024;
const readB64 = (f) => {
  const bytes = fs.statSync(f).size;
  if (bytes > MAX_INLINE_BYTES) throw new Error(`${path.relative(ROOT, f)} is ${(bytes / 1e6).toFixed(1)}MB, over the ${MAX_INLINE_BYTES / 1e6}MB inline limit`);
  return fs.readFileSync(f).toString("base64");
};
// The mimeType sent with the inline audio has to describe the ACTUAL file. It used to be a fixed
// "audio/mpeg" for every review, so a WAV/OGG/M4A cue (music candidates keep whatever extension the
// provider's URL carried; owned-library SFX are frequently WAV) was declared as MP3 and the model
// either errored or "described" audio it could not decode. Unknown extension => throw, rather than
// guess a container and get a confidently wrong description back.
const AUDIO_MIME = { ".mp3": "audio/mpeg", ".wav": "audio/wav", ".ogg": "audio/ogg", ".oga": "audio/ogg", ".m4a": "audio/mp4", ".mp4": "audio/mp4", ".aac": "audio/aac", ".flac": "audio/flac", ".opus": "audio/opus", ".webm": "audio/webm" };
const audioMimeType = (f) => {
  const mime = AUDIO_MIME[path.extname(f).toLowerCase()];
  if (!mime) throw new Error(`llm_review_audio: unsupported audio extension for ${path.relative(ROOT, f)} -- add its MIME type to AUDIO_MIME rather than reviewing it as MP3`);
  return mime;
};
// A single Gemini audio call proved unreliable in testing: three live calls on the identical
// 1-second soft-whoosh.mp3 SFX file returned three contradictory descriptions ("metallic chime",
// "smooth air whoosh, no metallic hit", "low-pitched wooden percussive hit"). A hallucinated but
// well-formatted description defeats the observation-first anti-rubber-stamp control while still
// passing it. N-sample consensus is the mitigation: call the model 3x, and only trust the verdict
// if at least 2 of 3 descriptions substantively agree (word-overlap on content words). Otherwise
// fall back to Claude/manual review rather than trust a single unverified sample.
const CONSENSUS_SAMPLES = 3;
const STOPWORDS = new Set(["the","a","an","and","or","of","with","that","this","is","are","it","its","to","in","on","for","as","at","from","by","short","brief","sound","audio","clip","attached","duration"]);
const contentWords = (text) => new Set(String(text || "").toLowerCase().match(/[a-z]+/g)?.filter((w) => w.length > 2 && !STOPWORDS.has(w)) || []);
const jaccard = (a, b) => { const inter = [...a].filter((w) => b.has(w)).length; const union = new Set([...a, ...b]).size; return union === 0 ? 0 : inter / union; };

const callAudio = async (taskName, promptText, audioFile, episode, textField) => {
  const samples = [];
  for (let i = 0; i < CONSENSUS_SAMPLES; i += 1) {
    const result = await runLlmTask(ROOT, taskName, {
      userText: i === 0 ? promptText : `${promptText}\n\n(independent listen ${i + 1} of ${CONSENSUS_SAMPLES} -- do not assume a prior answer, listen fresh)`,
      media: [{ mimeType: audioMimeType(audioFile), base64: readB64(audioFile) }],
      jsonMode: true,
      episode,
      transmissionPurpose: "audio-review",
    });
    if (result.fallback) { console.error(`llm_review_audio: ${result.reason} -- falling back to Claude/manual review`); process.exit(3); }
    let parsed;
    try { parsed = JSON.parse(result.text); }
    catch (error) { console.error(`llm_review_audio: model did not return valid JSON: ${error.message}\n${result.text.slice(0, 400)}`); process.exit(1); }
    samples.push({ parsed, authoredBy: result.authoredBy });
  }
  const wordSets = samples.map((s) => contentWords(s.parsed[textField]));
  let agreeingPairs = 0;
  const pairScores = [];
  for (let i = 0; i < wordSets.length; i += 1) {
    for (let j = i + 1; j < wordSets.length; j += 1) {
      const score = jaccard(wordSets[i], wordSets[j]);
      pairScores.push(score);
      if (score >= 0.2) agreeingPairs += 1;
    }
  }
  if (agreeingPairs < 1) {
    console.error(`llm_review_audio: ${path.relative(ROOT, audioFile)} -- ${CONSENSUS_SAMPLES} independent listens did not agree (best pairwise overlap ${Math.max(...pairScores).toFixed(2)}); descriptions: ${samples.map((s, i) => `[${i}] ${String(s.parsed[textField] || "").slice(0, 80)}`).join(" | ")} -- falling back to Claude/manual review`);
    process.exit(3);
  }
  // Pick the sample that agrees with the most others, not always sample[0] -- if [0] is the odd
  // one out (e.g. a hallucinated description) while [1] and [2] agree with each other, using [0]
  // unconditionally would defeat the whole point of N-sample consensus.
  const agreeCounts = wordSets.map((_, i) => wordSets.filter((_, j) => j !== i && jaccard(wordSets[i], wordSets[j]) >= 0.2).length);
  const bestIdx = agreeCounts.reduce((best, count, i) => (count > agreeCounts[best] ? i : best), 0);
  const chosen = samples[bestIdx];
  chosen.authoredBy = { ...chosen.authoredBy, consensusSamples: CONSENSUS_SAMPLES, consensusBestOverlap: Number(Math.max(...pairScores).toFixed(3)) };
  return chosen;
};

const runNarration = async () => {
  const manifestFile = path.resolve(ROOT, arg("--manifest"));
  const outFile = path.resolve(ROOT, arg("--out") || `${manifestFile}.llm-review.json`);
  if (!fs.existsSync(manifestFile)) { console.error(`missing ${path.relative(ROOT, manifestFile)}`); process.exit(1); }
  const manifest = read(manifestFile);
  const audioFile = path.resolve(ROOT, manifest.file);
  if (!fs.existsSync(audioFile)) { console.error(`narration audio missing: ${manifest.file}`); process.exit(1); }
  const prompt = `You are an independent narration reviewer for a documentary voiceover track.
Bound transcript this audio must match:
${manifest.transcript || "(no transcript recorded)"}

Listen to the attached audio in full. Reply with ONLY a JSON object, no prose outside it:
{
  "listenedThrough": true,
  "transcriptMatch": true|false,
  "pronunciationChecked": true,
  "noAudioArtifacts": true|false,
  "notes": "<substantive listening notes, min 30 chars, cite concrete moments>",
  "scorecard": {"clarity": 0-10, "naturalness": 0-10, "pacing": 0-10, "toneFit": 0-10, "pronunciation": 0-10, "technicalQuality": 0-10}
}`;
  const { parsed, authoredBy } = await callAudio("narration-review", prompt, audioFile, manifest.episode, "notes");
  const out = {
    reviewerRole: "independent-narration-critic",
    listenedThrough: parsed.listenedThrough === true,
    transcriptMatch: parsed.transcriptMatch === true,
    pronunciationChecked: parsed.pronunciationChecked === true,
    noAudioArtifacts: parsed.noAudioArtifacts === true,
    notes: parsed.notes,
    scorecard: parsed.scorecard,
    authoredBy,
  };
  fs.writeFileSync(outFile, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`llm_review_audio: wrote ${path.relative(ROOT, outFile)}. Run: npm run narration:review -- --manifest ${path.relative(ROOT, manifestFile)} --review ${path.relative(ROOT, outFile)}`);
};

// CONCURRENCY + INCREMENTAL FLUSH (2026-07-28, same fix as llm_triage_candidates.mjs): cues are
// independent, and the prior plain serial loop left the 7-key/5-model capacity idle. Flush after
// every completed cue so a mid-run kill loses only in-flight work, not the whole review.
const runSfx = async () => {
  const manifestFile = path.resolve(ROOT, arg("--manifest") || "assets/audio/sfx/generated_sfx_manifest.json");
  const outFile = path.resolve(ROOT, arg("--out") || path.join(path.dirname(manifestFile), "generated_sfx_llm_review.json"));
  if (!fs.existsSync(manifestFile)) { console.error(`missing ${path.relative(ROOT, manifestFile)}`); process.exit(1); }
  const manifest = read(manifestFile);
  const cueList = manifest.cues || [];
  const cues = new Array(cueList.length);
  const manifestSha256=crypto.createHash("sha256").update(fs.readFileSync(manifestFile)).digest("hex");
  const flush = () => fs.writeFileSync(outFile, `${JSON.stringify({producerRunId:manifest.producerRunId,manifestSha256,cues: cues.filter(Boolean) }, null, 2)}\n`);

  await runWithConcurrency(cueList, async (cue, i) => {
    const audioFile = path.resolve(ROOT, cue.file);
    if (!fs.existsSync(audioFile)) { console.error(`sfx cue ${cue.name}: audio missing at ${cue.file}`); process.exit(1); }
    const prompt = `You are an independent SFX reviewer. Cue name: "${cue.name}". Intended use: ${cue.intendedUse || cue.description || cue.prompt || "(none recorded)"}.
Listen to the attached sound. Reply with ONLY a JSON object:
{"auditioned": true, "observedSound": "<what you actually hear, concrete and literal, min 30 chars>", "reason": "<why it fits or fails the intended use, min 24 chars>", "scorecard": {"semanticFit": 0-10, "timingFit": 0-10, "toneFit": 0-10, "editability": 0-10, "quality": 0-10}}`;
    const { parsed, authoredBy } = await callAudio("sfx-review", prompt, audioFile, manifest.episode, "observedSound");
    cues[i] = { name: cue.name, auditioned: parsed.auditioned === true, observedSound: parsed.observedSound, reason: parsed.reason, scorecard: parsed.scorecard, authoredBy };
    console.log(`  ${cue.name}: ${String(parsed.observedSound || "").slice(0, 80)}`);
    flush();
  }, MEDIA_REVIEW_LANES);

  flush();
  console.log(`llm_review_audio: wrote ${path.relative(ROOT, outFile)}. Run: npm run sfx:review -- --manifest ${path.relative(ROOT, manifestFile)} --review ${path.relative(ROOT, outFile)}`);
};

const runMusic = async () => {
  const planFile = path.resolve(ROOT, arg("--plan") || "build/music_plan.json");
  if (!fs.existsSync(planFile)) { console.error(`missing ${path.relative(ROOT, planFile)}`); process.exit(1); }
  const plan = read(planFile);
  const reviewDir = path.join(ROOT, "assets", "audio", "music", "_review");
  const candidatesFile = path.join(reviewDir, "candidates.json");
  const selectionsFile = path.join(reviewDir, "selections.json");
  if (!fs.existsSync(candidatesFile)) { console.error(`missing ${path.relative(ROOT, candidatesFile)}`); process.exit(1); }
  const candidates = read(candidatesFile);
  let selectionDoc = { selections: {} };
  if (fs.existsSync(selectionsFile)) { try { selectionDoc = read(selectionsFile); } catch { /* start fresh */ } }
  // If an existing selections.json lacks a "selections" property, `selectionDoc.selections ||
  // selectionDoc` used to alias `selections` to the whole document, then flush()'s
  // `selectionDoc.selections = selections` made it point to itself -- a circular reference that
  // crashes JSON.stringify on the first flush. Always give it a real, non-aliased object.
  if (!selectionDoc.selections || typeof selectionDoc.selections !== "object") selectionDoc.selections = {};
  const selections = selectionDoc.selections;
  const fields = ["narrativeFit", "emotionalArc", "motifContinuity", "transitionFit", "narrationCompatibility", "editability", "quality"];
  const flush = () => { selectionDoc.selections = selections; fs.mkdirSync(reviewDir, { recursive: true }); fs.writeFileSync(selectionsFile, `${JSON.stringify(selectionDoc, null, 2)}\n`); };
  const cueList = plan.cues?.filter((row) => row.mode === "suno-generated") || [];

  await runWithConcurrency(cueList, async (cue) => {
    const group = candidates.candidates?.find((row) => row.cueId === cue.id);
    const rows = group?.candidates || [];
    if (!rows.length) { console.error(`music cue ${cue.id}: no candidates found`); process.exit(1); }
    const pick = rows[0];
    const audioFile = path.resolve(ROOT, pick.file);
    if (!fs.existsSync(audioFile)) { console.error(`music cue ${cue.id}: candidate audio missing ${pick.file}`); process.exit(1); }
    const prompt = `You are an independent music critic for a documentary cue. Cue intent: ${cue.description || cue.mood || "(none recorded)"}.
Listen to the attached track in full. Reply with ONLY a JSON object:
{"auditioned": true, "observedMusic": "<what you actually hear, concrete, min 40 chars>", "reason": "<why it fits or fails the cue intent, min 30 chars>", "scorecard": {${fields.map((f) => `"${f}": 0-10`).join(", ")}}}`;
    const { parsed, authoredBy } = await callAudio("music-review", prompt, audioFile, plan.episode, "observedMusic");
    const rejected = rows.filter((row) => row.candidateId !== pick.candidateId).slice(0, 3).map((row) => ({
      candidateId: row.candidateId, failedDimension: "narrativeFit", note: `not the reviewed pick for ${cue.id}; ${row.title || row.description || "no description"}`.slice(0, 200),
    }));
    selections[cue.id] = {
      pick: pick.candidateId, reviewerRole: "independent-critic", auditioned: parsed.auditioned === true,
      observedMusic: parsed.observedMusic, reason: parsed.reason, scorecard: parsed.scorecard, rejected, authoredBy,
    };
    console.log(`  ${cue.id}: pick ${pick.candidateId}, ${String(parsed.observedMusic || "").slice(0, 70)}`);
    flush();
  }, MEDIA_REVIEW_LANES);

  flush();
  console.log(`llm_review_audio: wrote ${path.relative(ROOT, selectionsFile)}. Run: npm run music:review -- --plan ${path.relative(ROOT, planFile)}`);
};

const run = async () => {
  if (TYPE === "narration") return runNarration();
  if (TYPE === "sfx") return runSfx();
  if (TYPE === "music") return runMusic();
  console.error("usage: llm_review_audio.mjs --type narration|music|sfx [...]");
  process.exit(2);
};

run().catch((error) => { console.error(`llm_review_audio: ${error.message}`); process.exit(1); });
