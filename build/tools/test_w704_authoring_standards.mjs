#!/usr/bin/env node
// W704: the A04 writers' room scores drafts against the REAL channel hard standards (research/channels/engineering-megaprojects/
// channel_standards.json), revises failures in the structure-retention pass, and only a passing draft becomes the package, which
// then passes the package gate with the same standards. P02 binds the chapter count to the channel band, not a literal.
import {typedAnchorReply} from "./fixtures/typed_anchor_responder.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {attachTypedAnchors, authorScript, groundTypedAnchors, writeP01Package} from "./lib/script_authoring.mjs";
import {flattenChapterDraft, standardsChecks, structureDeclaration} from "./lib/authored_structure.mjs";
import {validateP02} from "./lib/p_stage_gates/P02.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const standardsRelative = "research/channels/engineering-megaprojects/channel_standards.json";
const standards = JSON.parse(fs.readFileSync(path.join(root, standardsRelative), "utf8"));
const languagePolicy = JSON.parse(fs.readFileSync(path.join(root, "build/config/script_language_policy.json"), "utf8"));
const research = {
  schemaVersion: "ClaimLedgerV1",
  claims: [{id: "C1", status: "verified", claim: "Engineers diverted the river through tunnels in 1931 before the dam rose.", sourceIds: ["S1", "S2"]}],
  sources: [
    {id: "S1", title: "Primary record", url: "https://example.org/primary", accessedAt: "2026-10-20", publisher: "Primary Archive"},
    {id: "S2", title: "Independent account", url: "https://example.net/independent", accessedAt: "2026-10-20", publisher: "Independent Archive"},
  ],
};
const shotBank = {items: [{id: "B1", title: "River canyon", description: "The canyon where the river was diverted.", visualIntent: "Show the canyon and the diversion tunnels.",
  visualAnchors: ["river canyon", "diversion tunnel"], queryFamilies: ["canyon diversion tunnel", "river canyon dam site"],
  anchors: {orgs: [], people: [], places: ["Black Canyon"], dates: [], objects: ["diversion tunnel"], actions: ["diverting a river"]}}]};
const benchmark = {bands: {
  "wpm.overall": {p25: 140, p50: 150, p75: 160}, "hook.wordsFirst30s": {p25: 0, p50: 25, p75: 200},
  "hook.firstQuestionMs": {p25: 1000, p50: 600000, p75: 600000}, "hook.promiseCount60s": {p25: 0, p50: 0, p75: 2},
  "hook.specificsFirst60s": {p25: 0, p50: 0, p75: 3}, openLoopsPerMin: {p25: 0, p50: 0, p75: 2},
  patternInterruptsPerMin: {p25: 0, p50: 0, p75: 4}, "sentenceWords.p50": {p25: 1, p50: 14, p75: 40},
  "chapters.meanMs": {p25: 20000, p50: 56000, p75: 120000}, durationMs: {p25: 400000, p50: 448000, p75: 500000},
}};
const channel = {channel_id: "titanic-works", targetWpm: 150, targetWords: 1120, locale: "en-GB"};
const competitors = [
  {id: "competitor-one", opening: "A survey crew records a route through the western valley.", transcript: "A survey crew records a route through the western valley."},
  {id: "competitor-two", opening: "An engineer traces the river before the workers arrive.", transcript: "An engineer traces the river before the workers arrive."},
];
const title = "How Engineers Built Hoover Dam Across a Wild River Canyon";
const places = ["quarry", "tunnel", "spillway", "intake", "powerhouse", "highway", "railhead"];
const rehooks = places.map(place => `But what still stood in the way of the crews at the ${place} camp?`);
const loops = [
  {open: "Nobody yet knew whether the cofferdam would hold the spring flood.", openChapter: 0, payoff: "The cofferdam held through the spring flood without a breach.", payoffChapter: 1},
  {open: "Nobody yet knew where the cement would cool fast enough.", openChapter: 2, payoff: "Cold water pipes cooled the cement inside every block.", payoffChapter: 3},
  {open: "Nobody yet knew how the turbines would reach the canyon floor.", openChapter: 4, payoff: "A cableway lowered the turbines onto the canyon floor.", payoffChapter: 5},
  {open: "Nobody yet knew who would run the plant once the crews left.", openChapter: 5, payoff: "Operators moved into the town and ran the plant for decades.", payoffChapter: 6},
];
const payoffSentence = "There were tunnels cut through the canyon walls to carry the whole river.";
const contradiction = "the concrete still holds";
const stake = "the lake behind it keeps falling";
const hookVariants = [
  {device: "present-day-stake", narration: "Look closely: the concrete still holds, but the lake behind it keeps falling each summer.", claimIds: ["C1"]},
  {device: "mystery-question", narration: "Ask why the concrete still holds while the lake behind it keeps falling so fast.", claimIds: ["C1"]},
  {device: "human-story", narration: "A ranger sees that the concrete still holds as the lake behind it keeps falling away.", claimIds: ["C1"]},
  {device: "scale-shock", narration: "Across the canyon the concrete still holds and the lake behind it keeps falling lower.", claimIds: ["C1"]},
  {device: "reversal", narration: "The concrete still holds, even as the lake behind it keeps falling below the old marks.", claimIds: ["C1"]},
];
const outline = {beats: Array.from({length: 8}, (_, index) => ({
  beatId: `ch-${index + 1}`, purpose: `Chapter ${index + 1} of the canyon story`, claimIds: ["C1"], shotBankIds: ["B1"],
  ...(index ? {rehook: rehooks[index - 1]} : {}),
  ...(index === 0 ? {openLoop: loops[0].open} : {}), ...(index === 1 ? {payoffOf: "ch-1"} : {}),
}))};
const filler = ["crews", "measured", "the", "river", "canyon", "walls", "before", "winter", "floods", "arrived", "again", "today"];
const fillerSentence = index => `${Array.from({length: 11}, (_, offset) => filler[(index + offset) % filler.length]).join(" ")}.`.replace(/^./u, c => c.toUpperCase());

function paragraph(lead, extra = []) {
  const sentences = [lead, ...extra];
  let words = sentences.join(" ").split(/\s+/u).length, index = 0;
  while (words < 70) { const next = fillerSentence(index++); sentences.push(next); words += next.split(/\s+/u).length; }
  return sentences.join(" ");
}

function chapterDraft(hook, {dropRehook = false} = {}) {
  const chapters = outline.beats.map((beat, chapter) => {
    const first = chapter === 0 ? paragraph(hook) : paragraph(dropRehook && chapter === 3 ? "The crews returned to work at the next camp." : rehooks[chapter - 1]);
    const extras = loops.filter(loop => loop.openChapter === chapter).map(loop => loop.open)
      .concat(loops.filter(loop => loop.payoffChapter === chapter).map(loop => loop.payoff));
    if (chapter === 1) extras.unshift(payoffSentence);
    if (chapter === 7) extras.push("In the next story, we follow another river into the desert.");
    const second = paragraph(extras[0] || "The work moved on through the canyon.", extras.slice(1));
    return {beatId: beat.beatId, title: `The canyon, ${places[chapter] || "the river"} chapter`, paragraphs: [first, second].map(narration => ({narration, claimIds: ["C1"], shotBankIds: ["B1"]}))};
  });
  return {title, structure: {hookContradiction: contradiction, hookStake: stake, promisePhrase: "how engineers built the dam across a wild river",
    firstMechanismPayoff: payoffSentence, rehooks, openLoops: loops.map(loop => ({open: loop.open, payoff: loop.payoff}))}, beats: chapters};
}

function makeCallModel() {
  const calls = [];
  let lockedHook = null, revisions = 0;
  const callModel = async (task, input) => {
    calls.push({task, input});
    if (task === "script-brief") return JSON.stringify({angle: "Follow the river diversion.", promise: "Explain how the dam was built across the river.",
      viewerQuestions: [{question: "How was the river moved?", answerClaimIds: ["C1"]}], outOfScope: [], mistakesToAvoid: ["Do not overstate the records."],
      competitorMoves: competitors.map(row => ({competitorId: row.id, device: "concrete question", whatWorks: "Clear stakes.", howWeBeatIt: "Verified evidence."})),
      priorEpisodeExclusions: [], mustInclude: ["Explain the verified river diversion."]});
    if (task === "script-outline") return JSON.stringify(outline);
    if (task === "script-hook-variants") return JSON.stringify({variants: hookVariants});
    if (task === "script-hook-tournament") {
      const payload = JSON.parse(input.user.split("BLIND COMPARISONS:\n")[1]);
      return JSON.stringify({comparisons: payload.map(row => ({comparisonId: row.comparisonId, winner: "A", reason: "Clearer stakes."}))});
    }
    if (task === "script-draft") {
      lockedHook = JSON.parse(input.user.split("LOCKED COLD OPEN:\n")[1].split("\n\nTOPIC:")[0]);
      assert.match(input.user, /CHANNEL HARD STANDARDS/u, "the draft prompt carries the channel hard standards");
      assert.match(input.user, /Never name a source/u, "the draft prompt forbids spoken source attribution");
      return JSON.stringify(chapterDraft(lockedHook.narration, {dropRehook: true}));
    }
    if (task === "script-revise") {
      revisions += 1;
      if (!lockedHook) lockedHook = JSON.parse(input.user.split("LOCKED COLD OPEN REFERENCE:\n")[1].split("\n\nCURRENT DRAFT:")[0]);
      return JSON.stringify(chapterDraft(lockedHook.narration));
    }
    if (task === "script-independent-review") {
      const score = JSON.parse(input.user.split("SCORE CARD:\n")[1].split("\n\nBENCHMARK BANDS:")[0]);
      return JSON.stringify({findings: score.checks.filter(row => row.status !== "PASS").map((row, index) => ({rank: index + 1, retentionImpact: "high",
        failedCheckId: row.id, benchmark: {target: row.target ?? "configured"}, reason: "Below target.", recommendedChange: "Fix it."})), summary: "ok"});
    }
    if (task === "script-pairwise-review") {
      const payload = JSON.parse(input.user.split("COMPARISONS:\n")[1]);
      return JSON.stringify({comparisons: payload.map(row => ({comparisonId: row.comparisonId, winner: "A", reason: "Clearer question."}))});
    }
    if (task === "script-anchors") return typedAnchorReply(input.user);
    throw new Error(`unexpected task ${task}`);
  };
  return {callModel, calls};
}

function fixtureRoot() {
  // W704_FIXTURE_DIR keeps the authored fixture (used to prove plan/tools/pilot_trim.mjs on a real-shape A04 package).
  const keep = process.env.W704_FIXTURE_DIR;
  const temp = keep ? (fs.mkdirSync(keep, {recursive: true}), keep) : fs.mkdtempSync(path.join(os.tmpdir(), "w704-standards-"));
  const put = (relative, value) => { const file = path.join(temp, relative); fs.mkdirSync(path.dirname(file), {recursive: true}); fs.writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value, null, 2)); };
  put(standardsRelative, fs.readFileSync(path.join(root, standardsRelative), "utf8"));
  put("build/intelligence/channel_profile.json", {channel_id: "titanic-works", channel_standards_file: standardsRelative,
    research: {claimsFile: "research/episodes/EP###/claims.json", sourcesFile: "research/episodes/EP###/sources.json"}});
  put("research/episodes/EP902/claims.json", {claims: research.claims});
  put("research/episodes/EP902/sources.json", {sources: research.sources});
  put("research/EP902/evidence_queries.json", {schemaVersion: 1, episode: "EP902", items: []});
  put("research/EP902/evidence_research.json", {schemaVersion: 1, episode: "EP902", results: []});
  return temp;
}

async function testWritersRoomMeetsChannelStandards() {
  const temp = fixtureRoot();
  try {
    const fake = makeCallModel();
    const result = await authorScript({root: temp, topic: {id: "dam", title: "Hoover Dam"}, research, shotBank, benchmark, policy: {sensitive: {titleThumbnailForbiddenTerms: []}},
      channel, competitorTranscripts: competitors, callModel: fake.callModel, languagePolicy, episodeInputs: {episode: "EP902", title: "Hoover Dam", angle: "river"},
      researchSlug: "engineering-megaprojects", audienceInsights: {schemaVersion: 1, source: "competitor", channelSlug: "engineering-megaprojects", createdAt: "2026-10-20T00:00:00.000Z", commentCount: 1, videoCount: 1, inputSha256: "a".repeat(64),
        questions: [{text: "How was the river moved?", likes: 3, videoId: "v1"}], corrections: [], complaints: {}, praise: {}, topicRequests: []},
      improvementRules: "Answer the opening question with evidence.", seed: "w704", standards, maxRevisions: 4});
    const first = result.drafts[0].score.checks;
    assert.equal(first.find(row => row.id === "standards.structureAnchors")?.status, "FAIL", "a draft whose re-hook phrase is not spoken fails the structure anchors");
    assert.equal(first.find(row => row.id === "standards.channelHard")?.status, "FAIL");
    const firstRevise = fake.calls.find(call => call.task === "script-revise");
    assert.match(firstRevise.input.system, /structure-retention/u, "standards failures go to the structure-retention pass");
    assert.match(firstRevise.input.user, /standards\.structureAnchors/u, "the revision prompt names the failed channel standard");
    assert.equal(result.final.score.checks.find(row => row.id === "standards.channelHard")?.status, "PASS", "only a draft meeting every channel hard standard is selected");
    const flat = flattenChapterDraft(result.final.beats, {targetWpm: 150});
    assert.equal(flat.filter(beat => beat.sectionStart).length, 8, "eight chapters, each a section start");
    const packaged = writeP01Package({root: temp, episode: "EP902", final: result.final, research, channel});
    assert.equal(packaged.validation.ok, true, packaged.validation.errors.join("; "));
    const declaration = JSON.parse(fs.readFileSync(path.join(temp, "scripts/EP902/structure.json"), "utf8"));
    assert.equal(declaration.kind, "A04-authored-structure");
    const beatsDoc = JSON.parse(fs.readFileSync(path.join(temp, "scripts/EP902/beats.json"), "utf8"));
    assert.equal(beatsDoc.directorStructure?.path, "scripts/EP902/structure.json", "the package gate binds the authored declaration");
    assert.equal(beatsDoc.channelStandards.rehooks.length, 7);
  } finally { if (!process.env.W704_FIXTURE_DIR) fs.rmSync(temp, {recursive: true, force: true}); }
}

function testAnchorsMustBeSpoken() {
  const draft = chapterDraft(hookVariants[0].narration);
  const flat = flattenChapterDraft(draft.beats.map(beat => ({...beat, paragraphs: beat.paragraphs})), {targetWpm: 150}).map(beat => ({...beat, claimType: "factual", sourceIds: ["S1", "S2"]}));
  const good = standardsChecks({standards, title, flatBeats: flat, declaration: structureDeclaration(draft.structure), sources: research.sources});
  assert.equal(good.find(row => row.id === "standards.channelHard").status, "PASS", JSON.stringify(good.filter(row => row.status === "FAIL")));
  const bad = standardsChecks({standards, title, flatBeats: flat, declaration: structureDeclaration({...draft.structure, firstMechanismPayoff: "A sentence nobody speaks."}), sources: research.sources});
  assert.equal(bad.find(row => row.id === "standards.structureAnchors").status, "FAIL", "an anchor that is not spoken exactly fails");
}

function testP02ChapterBand() {
  const temp = fixtureRoot();
  try {
    const check = count => {
      fs.mkdirSync(path.join(temp, "scripts/EP902"), {recursive: true});
      fs.writeFileSync(path.join(temp, "scripts/EP902/script_package.v2.json"), JSON.stringify({beats: [{}], chapters: Array.from({length: count}, () => ({}))}));
      const spans = Array.from({length: count}, () => ({}));
      const result = validateP02({context: {root: temp, episode: "EP902", paths: {receipts: temp}}, outputs: [
        {role: "alignment-binding", payload: {beatWordSpans: [{}], chapterWordSpans: spans, audioInput: {}}},
        {role: "narration-alignment", payload: {words: [], audio: {}}}]});
      return (result.errors || []).filter(message => /^P02 chapter/u.test(message));
    };
    assert.deepEqual(check(9), [], "nine chapters sit inside the channel band");
    assert.ok(check(5).some(message => /outside the channel hard gate/u.test(message)), "five chapters are refused");
    assert.ok(check(11).some(message => /outside the channel hard gate/u.test(message)), "eleven chapters are refused");
  } finally { fs.rmSync(temp, {recursive: true, force: true}); }
}

testAnchorsMustBeSpoken();
testP02ChapterBand();
await testWritersRoomMeetsChannelStandards();
console.log("test_w704_authoring_standards: all assertions passed");

// 2026-10-22 EP001: typed anchors are grounded model output (no shot-bank fallback); an ungrounded label is dropped, an episode
// without any grounded place/date/action/entity fails closed, and a reply that skips a beat is refused.
{
  const grounded = groundTypedAnchors({places: ["Black Canyon", "Mars"], dates: ["June 1933", "1999"], actions: ["pouring concrete"], people: ["Frank Crowe"]},
    {narration: "Crews poured concrete into Black Canyon.", claimText: "From June 1933 Frank Crowe led the work."});
  assert.deepEqual(grounded.anchors, {orgs: [], people: ["Frank Crowe"], places: ["Black Canyon"], dates: ["June 1933"], objects: [], actions: ["pouring concrete"]});
  assert.deepEqual(grounded.rejected.map(row => row.label), ["Mars", "1999"], "invented place and an unstated year are rejected");
  const beatsIn = [{id: "b1", narration: "Crews poured concrete into Black Canyon.", claimIds: ["C1"]}], researchIn = {claims: [{id: "C1", claim: "From June 1933 Frank Crowe led the work."}]};
  const reply = rows => async (task, {user}) => { assert.equal(task, "script-anchors"); return JSON.stringify({beats: rows(JSON.parse(user).beats)}); };
  const anchored = await attachTypedAnchors({beats: beatsIn, research: researchIn, callModel: reply(beats => beats.map(beat => ({beatId: beat.beatId, orgs: [], people: ["Frank Crowe"], places: ["Black Canyon"], dates: ["June 1933"], objects: ["concrete"], actions: ["pouring concrete"]})))});
  assert.deepEqual(anchored[0].anchors.places, ["Black Canyon"]);
  await assert.rejects(attachTypedAnchors({beats: beatsIn, research: researchIn, callModel: reply(beats => beats.map(beat => ({beatId: beat.beatId, orgs: [], people: [], places: ["Mars"], dates: [], objects: [], actions: []})))}), /no grounded places, dates, actions/);
  await assert.rejects(attachTypedAnchors({beats: beatsIn, research: researchIn, callModel: reply(() => [])}), /returned 0 rows/);
  console.log("test_w704_authoring_standards: typed anchors PASS");
}
