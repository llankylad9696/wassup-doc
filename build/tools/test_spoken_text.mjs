import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {createAi33PronunciationDictionary} from "./lib/ai33_pronunciation_dictionary.mjs";
import {assertSpokenTextAllowed, comparePronunciationLexicon, toSpokenText, validatePronunciationLexicon, validateSpokenText} from "./lib/spoken_text.mjs";
import {requireAi33NarrationProfile, validateAi33NarrationProfile} from "./lib/narration_profile.mjs";
import {validateScriptPackage, writeScriptAuthoringManifest} from "./validate_script_package.mjs";
import {adaptRetainedS05, writeNarrationAlignmentArtifact} from "./lib/narration_alignment.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

assert.equal(toSpokenText("$48,890,995"), "forty-eight million, eight hundred ninety thousand, nine hundred ninety-five dollars");
assert.equal(toSpokenText("5€"), "five euros");
assert.equal(toSpokenText("₽100"), "one hundred rubles");
assert.equal(toSpokenText("726.4 feet"), "seven hundred twenty-six point four feet");
assert.equal(toSpokenText("726.4 feet", {locale: "en-GB"}), "seven hundred and twenty-six point four feet");
assert.equal(toSpokenText("1931"), "nineteen thirty-one");
assert.equal(toSpokenText("2026"), "twenty twenty-six");
assert.equal(toSpokenText("2027–28"), "twenty twenty-seven to twenty twenty-eight");
assert.equal(toSpokenText("18.5%"), "eighteen point five percent");
assert.equal(toSpokenText("2.5 million"), "two point five million");
assert.equal(toSpokenText("-42"), "negative forty-two");
assert.equal(toSpokenText("3/4"), "three quarters");
assert.equal(toSpokenText("Call 202-555-0146"), "Call two zero two, five five five, zero one four six");
assert.equal(toSpokenText("1,931 people"), "one thousand, nine hundred thirty-one people");
assert.equal(toSpokenText("U.S. vs. No. 5"), "United States versus number five");
assert.equal(toSpokenText("2 km", {locale: "en-GB"}), "two kilometres");
assert.equal(toSpokenText("World War II"), "World War two");
assert.equal(toSpokenText("King Henry VIII"), "King Henry the eighth");
assert.equal(toSpokenText("H.Q.", {abbreviations: [{abbreviation: "H.Q.", expansion: "headquarters"}]}), "headquarters");
assert.equal(toSpokenText("U.S. vs. H.Q.", {abbreviations: [{abbreviation: "H.Q.", expansion: "headquarters"}]}), "United States versus headquarters");
assert.equal(toSpokenText("126", {locale: "en-GB"}), "one hundred and twenty-six");
const lexicon=[{term:"Mead",pronunciation:"meed",asrVariants:["made"]},{term:"Colorado River Compact",pronunciation:"color-ADD-oh river compact"}];
assert.deepEqual(validatePronunciationLexicon(lexicon),[]);
assert.equal(comparePronunciationLexicon("Mead signed the Colorado River Compact.","Mead signed the Colorado River Compact.",lexicon).passed,true,"canonical proper nouns pass ASR pronunciation comparison");
assert.equal(comparePronunciationLexicon("Mead met the team.","Mead made a promise to the team.",lexicon).checks[0].status,"pass","a common homophone elsewhere does not override a recognized canonical proper noun");
const mispronounced=comparePronunciationLexicon("Mead signed the Colorado River Compact.","Made signed the Colorado River Compact.",lexicon);
assert.equal(mispronounced.checks.find(row=>row.term==="Mead").status,"possible-mispronunciation","a lexicon ASR variant is escalated");
assert.match(validatePronunciationLexicon([{term:"Mead",pronunciation:"meed"},{term:"mead",pronunciation:"meed"}]).join(" "),/duplicates/);
assert.throws(()=>comparePronunciationLexicon("Mead", "", lexicon),/script and ASR transcript are required/);
for (const notation of ["2026-09-27", "12 km", "18.5%", "£4.25"]) {
  assert(validateSpokenText(`Narration ${notation}.`).length > 0, `${notation} must be rejected in spoken narration`);
}
assert.deepEqual(validateSpokenText("On the twenty-seventh of September, twenty twenty-six, twelve kilometres, and eighteen point five percent.", {locale: "en-GB"}), []);
const selectedVoice = {status: "locked", voiceId: "user-selected-ai33-voice", selectionSource: "user", language: "en-GB"};
assert.equal(validateAi33NarrationProfile(selectedVoice).ok, true);
assert.equal(requireAi33NarrationProfile(selectedVoice).voiceId, selectedVoice.voiceId);
for (const invalidVoice of [
  {...selectedVoice, selectionSource: "automatic"},
  {...selectedVoice, language: "en-US"},
  {...selectedVoice, voiceId: "  "},
  {...selectedVoice, autoSelected: true},
]) assert.equal(validateAi33NarrationProfile(invalidVoice).ok, false, "AI33 refuses automatic, missing, or non-en-GB voice selection");
assert.throws(() => requireAi33NarrationProfile({...selectedVoice, language: "en-US"}), /locale must be en-GB/);

const mixed = "At 10:30, pay $5 for 50%, near 90°, then use 1st, 3/4, 2027–28, U.S., a/b & ~ ±.";
const findings = validateSpokenText(mixed);
for (const type of ["time", "currency", "percent", "degree", "ordinal", "fraction", "range", "abbreviation", "slash", "ampersand", "tilde", "plus_minus"]) {
  assert(findings.some(finding => finding.type === type), `expected ${type} finding`);
}
assert(findings.every(finding => finding.line === 1 && finding.suggestion), "findings carry a line and wording suggestion");
assert(validateSpokenText("The title is Henry VIII.").some(finding => finding.type === "roman_numeral"));
assert(validateSpokenText("The repair costs 100₽.").some(finding => finding.type === "currency"));
assert(validateSpokenText("We met at HQ.", {abbreviations: [{abbreviation: "HQ.", expansion: "headquarters"}]}).some(finding => finding.type === "abbreviation"));
assert.equal(validateSpokenText("The year was 2026.")[0].line, 1);
assert.equal(validateSpokenText("Clean line.\nThe year was 2026.")[0].line, 2);
assert.throws(() => assertSpokenTextAllowed("The cost was $5.", {label: "narration.txt"}), /narration\.txt:1 .*suggestion:/);

const requestLog = [];
const mockAi33 = {async postJson(endpoint, payload) { requestLog.push({endpoint, payload}); return {data: {dictionary_id: "dict_hualapai"}}; }};
const dictionary = await createAi33PronunciationDictionary(mockAi33, {
  name: "Example channel names",
  rules: [{from: "Hualapai", to: "wah-lah-pie", matchType: "exact", caseSensitive: false}],
});
assert.equal(dictionary.dictionaryId, "dict_hualapai");
assert.deepEqual(requestLog, [{
  endpoint: "/v3/dictionaries",
  payload: {name: "Example channel names", rules: [{from: "Hualapai", to: "wah-lah-pie", matchType: "exact", caseSensitive: false}]},
}]);
let postedInvalidRule = false;
await assert.rejects(() => createAi33PronunciationDictionary({async postJson() { postedInvalidRule = true; }}, {
  name: "Bad rules", rules: [{from: "", to: "spoken", matchType: "exact", caseSensitive: false}],
}), /\.from must be a non-empty string/);
assert.equal(postedInvalidRule, false, "invalid rules fail before the mocked transport is called");

const tempRoot = makeTestTempDir("spoken-text-contract-");
const fixtureEpisode = `EP${"9".repeat(3)}`;
try {
  const episodeDir = path.join(tempRoot, "scripts", fixtureEpisode);
  fs.mkdirSync(episodeDir, {recursive: true});
  const source = {id: "bridge_history", url: "https://example.test/bridge", title: "Bridge history", accessedAt: "2026-09-25"};
  const makeBeat = narration => ({id: "bridge_opening", narration, approxDurationSec: 8, visualAnchors: ["bridge span", "opening photograph"], queryFamilies: ["bridge history", "opening day"], anchors: {objects: ["bridge"]}, sourceIds: [source.id], claimIds: [], visualIntent: "A 3.5-mile span.", onScreenText: ["1931"]});
  const cleanScript = "The bridge opened to the public in nineteen thirty-one.\nON-SCREEN: 1931\nVISUAL: 3.5 miles across the river.\nVISUAL INTENT: 2,000-foot span.\n";
  fs.writeFileSync(path.join(episodeDir, "script.md"), cleanScript);
  fs.writeFileSync(path.join(episodeDir, "narration.txt"), "The bridge opened to the public in nineteen thirty-one.\n");
  fs.writeFileSync(path.join(episodeDir, "beats.json"), JSON.stringify({beats: [makeBeat("The bridge opened in 1931.")]}, null, 2));
  fs.writeFileSync(path.join(episodeDir, "sources.json"), JSON.stringify({sources: [source], claims: [], claimBindings: [{beatId: "bridge_opening", claimIds: [], sourceIds: [source.id]}], unmatchedFactualSentences: []}, null, 2));
  fs.writeFileSync(path.join(episodeDir, "pronunciations.json"), JSON.stringify({entries: []}, null, 2));
  fs.mkdirSync(path.join(tempRoot, "build", "intelligence"), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, "build", "intelligence", "channel_profile.json"), JSON.stringify({audience: {language: "en-US"}}));
  const transcriptDir = path.join(tempRoot, "videos", fixtureEpisode, "build", "transcript");
  fs.mkdirSync(transcriptDir, {recursive: true});
  const audioFile = path.join(tempRoot, "fixture-voice.mp3");
  fs.writeFileSync(audioFile, "fixture narration audio bytes");
  const audioHash = crypto.createHash("sha256").update(fs.readFileSync(audioFile)).digest("hex");
  const retainedTranscript = {audioSha256: audioHash, audioDurationMs: 1000, sampleRateHz: 48000, audioFile: path.relative(tempRoot, audioFile).replaceAll("\\", "/"), words: [{text: "Bridge", start: 0, end: 0.3, confidence: 0.99}]};
  fs.writeFileSync(path.join(transcriptDir, "audio.json"), JSON.stringify(retainedTranscript));
  const alignment = adaptRetainedS05({transcript: retainedTranscript, audio: {sha256: audioHash, durationMs: 1000, sampleRateHz: 48000}, chapters: [], episodeId: fixtureEpisode, engineCommit: "a".repeat(40)});
  writeNarrationAlignmentArtifact({root: tempRoot, episode: fixtureEpisode, artifact: alignment});
  fs.mkdirSync(path.join(tempRoot, "research", fixtureEpisode), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, "research", fixtureEpisode, "evidence_queries.json"), JSON.stringify({schemaVersion: 1, episode: fixtureEpisode, items: []}));
  fs.writeFileSync(path.join(tempRoot, "research", fixtureEpisode, "evidence_research.json"), JSON.stringify({schemaVersion: 1, episode: fixtureEpisode, results: []}));
  fs.mkdirSync(path.join(tempRoot, "metadata", fixtureEpisode), {recursive: true});
  fs.writeFileSync(path.join(tempRoot, "metadata", fixtureEpisode, "youtube.md"), "Bridge history\n");
  writeScriptAuthoringManifest({root: tempRoot, episode: fixtureEpisode});

  const rejected = validateScriptPackage({root: tempRoot, episode: fixtureEpisode, locale: "en-US"});
  assert.equal(rejected.ok, false);
  assert(rejected.errors.some(error => /beats\.json:\d+ .*\[digit\].*suggestion: The bridge opened in nineteen thirty-one\./.test(error)), rejected.errors.join("\n"));
  assert(!rejected.errors.some(error => /script\.md:2/.test(error)), "on-screen line is exempt from spoken-text validation");

  fs.writeFileSync(path.join(episodeDir, "beats.json"), JSON.stringify({beats: [makeBeat("The bridge opened in nineteen thirty-one.")]}, null, 2));
  fs.writeFileSync(path.join(episodeDir, "narration.txt"), "The bridge cost $5.\n");
  const narrationRejected = validateScriptPackage({root: tempRoot, episode: fixtureEpisode, locale: "en-US"});
  assert(narrationRejected.errors.some(error => /narration\.txt:1 .*\[currency\].*suggestion: The bridge cost five dollars\./.test(error)), narrationRejected.errors.join("\n"));

  fs.writeFileSync(path.join(episodeDir, "narration.txt"), "The bridge opened to the public in nineteen thirty-one.\n");
  fs.writeFileSync(path.join(episodeDir, "script.md"), "The bridge opened in 1931.\nON-SCREEN: 1931\nVISUAL: 3.5 miles across the river.\nVISUAL INTENT: 2,000-foot span.\n");
  const scriptRejected = validateScriptPackage({root: tempRoot, episode: fixtureEpisode, locale: "en-US"});
  assert(scriptRejected.errors.some(error => /script\.md:1 .*\[digit\].*suggestion: The bridge opened in nineteen thirty-one\./.test(error)), scriptRejected.errors.join("\n"));

  fs.writeFileSync(path.join(tempRoot, "build", "intelligence", "channel_profile.json"), JSON.stringify({spokenTextAbbreviations: [{abbreviation: "HQ.", expansion: "headquarters"}]}));
  fs.writeFileSync(path.join(episodeDir, "script.md"), "HQ. opened in nineteen thirty-one.\n");
  fs.writeFileSync(path.join(episodeDir, "narration.txt"), "HQ. opened in nineteen thirty-one.\n");
  fs.writeFileSync(path.join(episodeDir, "beats.json"), JSON.stringify({beats: [makeBeat("HQ. opened in nineteen thirty-one.")]}, null, 2));
  const configuredAbbreviation = validateScriptPackage({root: tempRoot, episode: fixtureEpisode});
  assert(configuredAbbreviation.errors.some(error => /\[abbreviation\].*suggestion: headquarters opened in nineteen thirty-one\./.test(error)), configuredAbbreviation.errors.join("\n"));

  fs.writeFileSync(path.join(episodeDir, "script.md"), cleanScript);
  fs.writeFileSync(path.join(episodeDir, "narration.txt"), "The bridge opened to the public in nineteen thirty-one.\n");
  fs.writeFileSync(path.join(episodeDir, "beats.json"), JSON.stringify({beats: [makeBeat("The bridge opened to the public in nineteen thirty-one.")]}, null, 2));
  fs.writeFileSync(path.join(episodeDir, "sources.json"), JSON.stringify({sources: [source], claims: [], claimBindings: [{beatId: "bridge_opening", claimIds: [], sourceIds: [source.id]}], unmatchedFactualSentences: []}, null, 2));
  writeScriptAuthoringManifest({root: tempRoot, episode: fixtureEpisode});
  const accepted = validateScriptPackage({root: tempRoot, episode: fixtureEpisode, locale: "en-US"});
  assert.equal(accepted.ok, true, accepted.errors.join("\n"));

  // A reflective beat with no concrete who/where/when keeps honestly empty anchors when its chapter has one to inherit
  // (P01 inherits per kind, same chapter first; EP001 b07-p3 2026-10-22). A chapter with no anchor at all still fails.
  const chapterBeats = anchors => [{...makeBeat("The bridge opened to the public in nineteen thirty-one."), chapterBeatId: "bridge"},
    {...makeBeat("Why does that matter to anyone today?"), id: "bridge_reflection", chapterBeatId: "bridge", anchors}];
  const writeChapter = beatsList => {
    const prose = `${beatsList.map(beat => beat.narration).join("\n\n")}\n`;
    fs.writeFileSync(path.join(episodeDir, "script.md"), prose);
    fs.writeFileSync(path.join(episodeDir, "narration.txt"), prose);
    fs.writeFileSync(path.join(episodeDir, "beats.json"), JSON.stringify({beats: beatsList}, null, 2));
    fs.writeFileSync(path.join(episodeDir, "sources.json"), JSON.stringify({sources: [source], claims: [], claimBindings: beatsList.map(beat => ({beatId: beat.id, claimIds: [], sourceIds: [source.id]})), unmatchedFactualSentences: []}, null, 2));
    writeScriptAuthoringManifest({root: tempRoot, episode: fixtureEpisode});
    return validateScriptPackage({root: tempRoot, episode: fixtureEpisode, locale: "en-US"}).errors.filter(error => /anchor/.test(error));
  };
  assert.deepEqual(writeChapter(chapterBeats({objects: [], places: []})), [], "an empty beat inherits from its anchored chapter");
  assert.ok(writeChapter(chapterBeats({objects: "bridge"})).includes("bridge_reflection: typed anchors object missing or malformed"));
  assert.deepEqual(writeChapter(chapterBeats({objects: []}).map(beat => ({...beat, anchors: {objects: []}}))), ["bridge: no beat in the chapter has a typed anchor to inherit"]);
} finally {
  const tempPath = path.resolve(tempRoot), tempBase = path.resolve(os.tmpdir()) + path.sep;
  if (!tempPath.startsWith(tempBase)) throw new Error(`refusing to remove test directory outside temp root: ${tempPath}`);
  removeTempDirSafe(tempPath);
}

const ttsSource = fs.readFileSync(fileURLToPath(new URL("./tts_ai33.mjs", import.meta.url)), "utf8");
assert.match(ttsSource, /assertSpokenTextAllowed\(dialogue\.text/);
assert.match(ttsSource, /assertSpokenTextAllowed\(transcriptText/);
assert.match(ttsSource, /spokenAbbreviations/);
assert.match(ttsSource, /voice_id:profile\.voiceId/);
const audioReviewSource = fs.readFileSync(fileURLToPath(new URL("./llm_review_audio.mjs", import.meta.url)), "utf8");
const narrationVerifierSource = fs.readFileSync(fileURLToPath(new URL("./verify_narration_review.mjs", import.meta.url)), "utf8");
assert.match(audioReviewSource, /manifest\.voiceId !== profile\.voiceId/);
assert.match(audioReviewSource, /manifest\.narrationProfileSha256 !== profileSha256/);
assert.match(narrationVerifierSource, /manifest\.voiceId!==profile\.voiceId/);
assert.match(narrationVerifierSource, /manifest\.narrationProfileSha256!==profileSha256/);
console.log("test_spoken_text: PASS (conversion, validation, S06 exemptions, TTS guards, mocked AI33 dictionary)");
