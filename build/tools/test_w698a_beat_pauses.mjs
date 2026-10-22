#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {buildConcatArgs, narrationSpeed, planNarrationChunks, resolveNarrationPauses, reusableNarrationPart, synthesizePlannedNarration} from "./tts_ai33.mjs";
import {stageCommands, stageInputHash} from "./lib/author_episode.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const REAL_SCRIPT_DIR = path.join(ROOT, "build/tools/fixtures/w358_real/scripts/EP001");
const realScript = fs.readFileSync(path.join(REAL_SCRIPT_DIR, "narration.txt"), "utf8").trim();
const realBeats = JSON.parse(fs.readFileSync(path.join(REAL_SCRIPT_DIR, "beats.json"), "utf8")).beats;
const profile = JSON.parse(fs.readFileSync(path.join(ROOT, "build/config/narration_profile.json"), "utf8"));
const normalize = value => value.replace(/\s+/gu, " ").trim();

function legacyChunks(text, max, maxSentenceWords = Infinity) {
  const abbreviations = /\b(Dr|Mr|Mrs|Ms|Jr|Sr|vs|etc|approx|no|St|Ave|Blvd|Prof|Rev|Gen|Sgt|Capt|Lt|Col|Gov)\./gi;
  const sentinel = "\u0000", paragraphs = text.split(/\n\s*\n/).map(value => value.trim()).filter(Boolean), result = [];
  let current = "";
  for (const paragraph of paragraphs) {
    const protectedParagraph = paragraph.replace(abbreviations, (match, word) => `${word}${sentinel}`);
    const sentences = (protectedParagraph.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [protectedParagraph]).map(value => value.replaceAll(sentinel, "."));
    for (const sentence of sentences) {
      if (sentence.length > max) throw new Error("legacy fixture sentence unexpectedly exceeds the test chunk size");
      if (sentence.trim().split(/\s+/).filter(Boolean).length > maxSentenceWords) throw new Error("legacy fixture sentence unexpectedly exceeds adaptive max");
      if ((current + " " + sentence).trim().length > max) { result.push(current.trim()); current = sentence; }
      else current = (current + " " + sentence).trim();
    }
    if (current) { result.push(current.trim()); current = ""; }
  }
  return result;
}

function legacyConcatArgs(parts, out, pauseMs) {
  const ffargs = ["-y"], sequence = [];
  let inputIndex = 0;
  for (let index = 0; index < parts.length; index++) {
    ffargs.push("-i", parts[index].file); sequence.push(`[${inputIndex}:a]`); inputIndex++;
    if (index < parts.length - 1 && pauseMs > 0) {
      ffargs.push("-f", "lavfi", "-t", String(pauseMs / 1000), "-i", "anullsrc=r=44100:cl=mono");
      sequence.push(`[${inputIndex}:a]`); inputIndex++;
    }
  }
  return [...ffargs, "-filter_complex", `${sequence.join("")}concat=n=${sequence.length}:v=0:a=1[out]`, "-map", "[out]", "-c:a", "libmp3lame", "-q:a", "2", out];
}

async function testBeatAndChapterPauses() {
  assert.equal(normalize(realBeats.map(beat => beat.narration).join(" ")), normalize(realScript), "committed beat narration matches the retained narration script");
  const beats = realBeats.slice(0, 3).map((beat, index) => ({...beat, chapterId: index < 2 ? "chapter-one" : "chapter-two"}));
  const text = beats.map(beat => beat.narration).join("\n\n");
  const synthesized = [], concatenations = [];
  const result = await synthesizePlannedNarration({
    text, maxChars: 150, maxSentenceWords: Infinity, beats, pauses: profile.pauses, pauseScale: 1.5,
    synth: async row => { synthesized.push(row); return {file: `part-${String(row.index).padStart(3, "0")}.mp3`, text: row.text}; },
    concat: async value => { concatenations.push(value); return "injected-concat"; },
  });
  const expectedPausePlan = result.chunkRows.slice(0, -1).map((row, index) => {
    const next = result.chunkRows[index + 1];
    const kind = next.chapterId && next.chapterId !== row.chapterId ? "chapter" : next.beatId !== row.beatId ? "beat" : "sentence";
    const baseMs = kind === "chapter" ? profile.pauses.chapterMs : kind === "beat" ? profile.pauses.beatMs : profile.pauses.sentenceMs;
    return {afterChunk: index + 1, ms: Math.round(baseMs * 1.5), kind};
  });
  assert.deepEqual(result.pausePlan, expectedPausePlan);
  assert.ok(result.chunkRows.some((row, index) => index > 0 && row.beatId === result.chunkRows[index - 1].beatId), "a beat with multiple sentences produces inner chunks");
  assert.ok(result.chunkRows.every(row => beats.some(beat => beat.id === row.beatId)), "every chunk belongs to exactly one beat");
  for (const beat of beats) {
    assert.equal(normalize(result.chunkRows.filter(row => row.beatId === beat.id).map(row => row.text).join(" ")), normalize(beat.narration), `chunks preserve beat ${beat.id}`);
  }
  assert.ok(result.pausePlan.some(row => row.kind === "sentence" && row.ms === 270), "inner sentence chunks receive scaled sentenceMs");
  assert.equal(result.pausePlan.filter(row => row.kind === "beat" && row.ms === 675).length, 1, "same-chapter beat seam receives scaled beatMs");
  assert.equal(result.pausePlan.filter(row => row.kind === "chapter" && row.ms === 1350).length, 1, "new chapter receives scaled chapterMs");
  assert.deepEqual(synthesized, result.chunkRows.map((row, index) => ({...row, index})), "injected synth receives only one beat's chunk at a time");
  assert.equal(concatenations.length, 1);
  assert.deepEqual(concatenations[0].pausePlan, result.pausePlan);
}

async function testMismatchNamesBeatAndDoesNotSynthesize() {
  const beats = realBeats.slice(0, 2);
  const text = beats.map(beat => beat.narration).join(" ");
  const changed = beats.map(beat => ({...beat}));
  changed[1].narration = "This differs from the authored narration.";
  let synthCalls = 0, concatCalls = 0;
  await assert.rejects(synthesizePlannedNarration({
    text, maxChars: 500, beats: changed, pauses: profile.pauses,
    synth: async () => { synthCalls++; return {}; },
    concat: async () => { concatCalls++; },
  }), error => error.message.includes(changed[1].id));
  assert.equal(synthCalls, 0, "mismatched beat input fails before provider work");
  assert.equal(concatCalls, 0, "mismatched beat input fails before concat");
}

async function testNoBeatsKeepsLegacyCommands() {
  const maxChars = 800, pauseScale = 1.25, legacyPauseMs = 180;
  const expectedChunks = legacyChunks(realScript, maxChars);
  const synthCommands = [];
  let actualConcatArgs;
  const out = "narration.mp3";
  const result = await synthesizePlannedNarration({
    text: realScript, maxChars, legacyPauseMs, pauseScale,
    synth: async ({text, index}) => {
      const fields = {voice_id: "user-selected-fixture", text, speed: "1", with_transcript: "true", file_name: `Fixture_${index}.mp3`, pronunciation_dictionary_id: "fixture-dictionary"};
      synthCommands.push(fields);
      return {file: `part-${String(index).padStart(3, "0")}.mp3`, fields};
    },
    concat: async ({parts, pausePlan}) => { actualConcatArgs = buildConcatArgs(parts, out, pausePlan); },
  });
  assert.ok(expectedChunks.length > 1, "real script fixture exercises concatenation");
  assert.deepEqual(synthCommands, expectedChunks.map((text, index) => ({voice_id: "user-selected-fixture", text, speed: "1", with_transcript: "true", file_name: `Fixture_${index}.mp3`, pronunciation_dictionary_id: "fixture-dictionary"})), "without --beats the AI33 text-to-speech requests remain unchanged");
  assert.deepEqual(actualConcatArgs, legacyConcatArgs(result.parts, out, Math.round(legacyPauseMs * pauseScale)), "without --beats the ffmpeg concat command remains unchanged");
  assert.ok(result.pausePlan.every(row => row.kind === "sentence" && row.ms === 225));
}

function put(root, relative, value) {
  const target = path.join(root, relative);
  fs.mkdirSync(path.dirname(target), {recursive: true});
  fs.writeFileSync(target, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
}

function testA05PassesAndHashesBeats() {
  const root = makeTestTempDir("w698a-a05-");
  try {
    put(root, "scripts/EP001/narration.txt", realScript);
    put(root, "scripts/EP001/beats.json", {schemaVersion: 1, episode: "EP001", beats: realBeats});
    put(root, "build/config/narration_profile.json", profile);
    put(root, "build/creative_contract.json", {adaptiveContract: {kind: "fixture"}});
    put(root, "build/intelligence/channel_profile.json", {channel_id: "fixture-channel"});
    const command = stageCommands({root, episode: "EP001", channel: "fixture-channel", inputs: {}, stageId: "A05"})[0];
    assert.deepEqual(command.args, ["--episode", "EP001", "--script", "scripts/EP001/narration.txt", "--beats", "scripts/EP001/beats.json", "--out", "assets/audio/narration/EP001.mp3"]);
    const before = stageInputHash(root, "EP001", {}, "A05", []);
    put(root, "scripts/EP001/beats.json", {schemaVersion: 1, episode: "EP001", beats: realBeats.map((beat, index) => index === 0 ? {...beat, chapterId: "changed-chapter"} : beat)});
    const after = stageInputHash(root, "EP001", {}, "A05", []);
    assert.notEqual(after, before, "changing beats.json invalidates the A05 input hash");
  } finally { removeTempDirSafe(root); }
}

await testBeatAndChapterPauses();
await testMismatchNamesBeatAndDoesNotSynthesize();
await testNoBeatsKeepsLegacyCommands();
testA05PassesAndHashesBeats();
console.log("W698a beat pause checks passed");

{
  // Authored beats mark chapters with sectionStart (no chapterId): each sectionStart opens a new chapter.
  const authored = realBeats.slice(0, 3).map((beat, index) => {const {chapterId, ...rest} = beat; return {...rest, sectionStart: index !== 1};});
  const text = authored.map(beat => beat.narration).join("\n\n");
  const planned = planNarrationChunks(text, 100000, Infinity, authored);
  const chapterOf = id => planned.find(row => row.beatId === id).chapterId;
  assert.equal(chapterOf(authored[0].id), chapterOf(authored[1].id), "a beat without sectionStart stays in the open chapter");
  assert.notEqual(chapterOf(authored[1].id), chapterOf(authored[2].id), "sectionStart opens the next chapter");
}
{
  // A channel locked before W698a has no pauses in its user-locked profile: the engine default applies and is named
  // (titanic-works A05, 2026-10-22); a channel's own pauses win; a missing default fails closed.
  const root = makeTestTempDir("w698a-pauses-");
  try {
    const engineDefault = JSON.parse(fs.readFileSync(new URL("../config/narration_pauses.json", import.meta.url), "utf8"));
    assert.deepEqual(engineDefault, {schemaVersion: 1, pauses: {sentenceMs: 180, beatMs: 450, chapterMs: 900}});
    assert.throws(() => resolveNarrationPauses(root, {voiceId: "elevenlabs_x"}), /narration_pauses\.json is unreadable/u);
    fs.mkdirSync(path.join(root, "build", "config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build", "config", "narration_pauses.json"), JSON.stringify(engineDefault));
    assert.deepEqual(resolveNarrationPauses(root, {voiceId: "elevenlabs_x"}), {pauses: engineDefault.pauses, source: "build/config/narration_pauses.json"});
    const own = {sentenceMs: 100, beatMs: 300, chapterMs: 600};
    assert.deepEqual(resolveNarrationPauses(root, {pauses: own}), {pauses: own, source: "build/config/narration_profile.json"});
    fs.writeFileSync(path.join(root, "build", "config", "narration_pauses.json"), JSON.stringify({schemaVersion: 1}));
    assert.throws(() => resolveNarrationPauses(root, {}), /must be \{schemaVersion:1,pauses/u);
  } finally { removeTempDirSafe(root); }
}
{
  // User 2026-10-22: a fixed-speed voice is never retimed by the adaptive contract; script length follows the voice instead.
  assert.equal(narrationSpeed({speedPolicy: "fixed", speed: 1}, 125.775), 1);
  assert.equal(narrationSpeed({speedPolicy: "fixed", speed: 1}, null), 1);
  assert.throws(() => narrationSpeed({speedPolicy: "fixed", speed: 2}, 125), /between 0\.5 and 1\.5/u);
  assert.throws(() => narrationSpeed({speedPolicy: "fast", speed: 1}, 125), /must be "fixed" or "adaptive"/u);
  assert.equal(narrationSpeed({speed: 1}, 125.775).toFixed(4), (125.775 / 145).toFixed(4), "adaptive policy is unchanged");
  assert.equal(narrationSpeed({speed: 1, speedPolicy: "adaptive"}, null), 1);
}

// 2026-10-22: a narration part is reused only on proof - same voice, speed and locked profile in the prior manifest, the part's
// task record holding exactly the text this run sends, and the task listed by that manifest.
{
  const dir = makeTestTempDir("tts-part-reuse-");
  try {
    const out = path.join(dir, "EP900.mp3"), file = path.join(dir, "EP900.part001.mp3");
    fs.writeFileSync(file, "mp3-bytes");
    fs.writeFileSync(`${file}.task.json`, JSON.stringify({taskId: "t1", task: {status: "done", text: "First sentence.", metadata: {voice_setting: {voice_id: "voice-a"}}}}));
    const priorManifest = {voiceId: "voice-a", speed: 1, narrationProfileSha256: "p1", parts: [{taskId: "t1"}]};
    const base = {out, index: 1, text: "First sentence.", speed: 1, voiceId: "voice-a", narrationProfileSha256: "p1", priorManifest};
    assert.deepEqual(reusableNarrationPart(base), {file, taskId: "t1", taskRecord: `${file}.task.json`}, "an identical part is reused");
    for (const [label, change] of [["text", {text: "Changed sentence."}], ["speed", {speed: 1.1}], ["voice", {voiceId: "voice-b"}], ["profile", {narrationProfileSha256: "p2"}],
      ["no manifest", {priorManifest: null}], ["unlisted task", {priorManifest: {...priorManifest, parts: [{taskId: "other"}]}}], ["dialogue", {priorManifest: {...priorManifest, dialogue: true}}]])
      assert.equal(reusableNarrationPart({...base, ...change}), null, `${label} change re-synthesizes`);
    fs.writeFileSync(file, "");
    assert.equal(reusableNarrationPart(base), null, "an empty part file re-synthesizes");
  } finally { removeTempDirSafe(dir); }
  console.log("test_w698a_beat_pauses: narration part reuse PASS");
}
