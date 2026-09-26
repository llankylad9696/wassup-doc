#!/usr/bin/env node
// LLM STORYBOARD REVIEW DRAFT (2026-07-27). A fresh local Claude Opus session critiques the LATEST submitted storyboard
// revision against its bound media census and writes a review_draft.json in the exact shape
// storyboard_cycle.mjs --submit-review expects. This tool never authors a revision itself --
// scene-graph authorship (beats/media/timing) must exactly match build/storyboard/media_census.json
// or storyboard_cycle.mjs's censusErrors() check refuses it, and an LLM inventing or reshuffling
// media bindings risks a plausible-looking but non-matching scene graph. Critique is text-only and
// carries no such invention risk, so that is the safe half to automate here.
//
// Output is a DRAFT: a human/Claude still runs
//   npm run storyboard:cycle -- --submit-review <review_draft.json>
// as its own stage (a different STAGE_RUN_ID from the revision's authorRunId), which is what
// actually enforces reviewer independence, beat coverage, and verdict/findings substance.
//
// Usage: node build/tools/llm_draft_storyboard.mjs [--out <path>]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {flagValue} from "./lib/files.mjs";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_draft_storyboard.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";
import { chunkWithOverlap, runWithConcurrency } from "./lib/llm_limits.mjs";

const ROOT = process.cwd();
const creativePolicy = JSON.parse(fs.readFileSync(path.join(ROOT, "production", "SUPERVISOR_POLICY.json"), "utf8")).creativeAuthor;
const reviewBudget = {taskName: "storyboard-review-draft", maxCalls: Number(creativePolicy?.maxCallsPerEpisode?.["storyboard-review-draft"] || 0)};
if (!Number.isInteger(reviewBudget.maxCalls) || reviewBudget.maxCalls < 1) throw new Error("storyboard review has no policy-pinned Opus call ceiling");
const argv = process.argv.slice(2);
const arg = (flag, fallback = "") => flagValue(argv, flag, fallback);
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const sha256 = (value) => crypto.createHash("sha256").update(String(value ?? "")).digest("hex");

const SB = path.join(ROOT, "build", "storyboard");
const REV = path.join(SB, "revisions");
const CENSUS = path.join(SB, "media_census.json");
const POLICY = path.join(ROOT, "build", "config", "storyboard_intelligence.json");
const OUT = path.resolve(ROOT, arg("--out") || path.join(SB, "llm_review_draft.json"));

if (!fs.existsSync(CENSUS)) { console.error(`missing ${path.relative(ROOT, CENSUS)} -- run the census stage first`); process.exit(1); }
const numbered = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => /^\d{3}\.json$/.test(n)).sort() : []);
const revisionFiles = numbered(REV);
if (!revisionFiles.length) { console.error("no storyboard revisions submitted yet"); process.exit(1); }
const latestFile = path.join(REV, revisionFiles.at(-1));
const rev = read(latestFile);
const census = read(CENSUS);
const requiredSkills = (fs.existsSync(POLICY) ? read(POLICY).workflow?.requiredReviewSkills : []) || [];
// The synthesis prompt interpolates census.durationSec directly; a malformed census silently sent
// "duration undefined s" to the model, which then judged whole-episode pacing against a nonsense
// number. Fail closed instead of drafting a review off an unreadable census.
if (!Number.isFinite(Number(census.durationSec)) || Number(census.durationSec) <= 0) {
  console.error(`llm_draft_storyboard: ${path.relative(ROOT, CENSUS)} has no usable durationSec (${JSON.stringify(census.durationSec)}) -- refusing to draft a pacing review against an unknown episode duration`);
  process.exit(1);
}

const beats = rev.storyboard.beats || [];
if (!beats.length) { console.error(`llm_draft_storyboard: latest revision (${path.relative(ROOT, latestFile)}) has no beats -- refusing to draft a pass review of an empty storyboard`); process.exit(1); }
const beatSummaries = beats.map((b) => ({
  id: b.id, type: b.type, timelineStartSec: b.timelineStartSec, timelineEndSec: b.timelineEndSec,
  heroMoment: !!b.heroMoment, transition: b.transition,
  mediaFile: b.media?.file, mediaType: b.media?.mediaType,
  treatment: b.media?.motionTreatment,
  heroRationale: b.heroMoment ? (typeof b.heroMoment === "object" ? b.heroMoment.rationale : null) || b.media?.heroRationale || b.media?.motionRationale : undefined,
  sourceType: b.media?.sourceType,
  designRationale: b.media?.sourceType === "designed-scene" ? b.media?.designRationale : undefined,
  cardHeadline: b.media?.sourceType === "designed-scene" ? b.media?.cardHeadline : undefined,
  cardClaim: b.media?.sourceType === "designed-scene" ? b.media?.cardClaim : undefined,
}));

// A real EP001 revision has 194 beats -- far past what one call fits inside
// storyboard-review-draft's 3500-token cap. chunkWithOverlap (lib/llm_limits.mjs) windows beats
// with a small overlap so cross-chunk transitions aren't judged blind; collect per-chunk
// beatVerdicts/findings, then a final lightweight synthesis call reads only the aggregated chunk
// output (not full beat data again) to produce the whole-episode sequence/coverage/pacing verdicts.
const chunkBeats = (list) => chunkWithOverlap(list);

const beatLine = (b, i) => `${i + 1}. ${b.id} [${b.type}]${b.heroMoment ? ` HERO(${b.heroRationale || "no rationale recorded"})` : ""} ${b.timelineStartSec}-${b.timelineEndSec}s treatment=${b.treatment || "none"} transition=${b.transition || "none"} media=${b.sourceType === "designed-scene" ? `DESIGNED-SCENE card headline="${b.cardHeadline || "(none)"}" claim="${b.cardClaim || "(none)"}" (native motion-graphics render, no file by design)` : b.mediaFile || "(none)"}`;

const chunkPrompt = (chunk, chunkIndex, totalChunks) => `You are an independent storyboard critic reviewing PART ${chunkIndex + 1} of ${totalChunks} of a
documentary episode (${rev.episode}), revision ${rev.revisionHash.slice(0, 12)}. You do NOT propose new media
or timing -- only judge what is here: pacing and whether each beat's treatment/transition genuinely serves
its narrative role. You are seeing only this slice of the full beat sequence, so do NOT judge overall
episode-level sequencing here -- that happens in a separate synthesis pass. Judge only per-beat fit.

IMPORTANT constraint on duration findings: every beat's timelineStartSec/timelineEndSec is locked to
this episode's narration audio (the beat plays only as long as its corresponding spoken line takes) --
it is NOT an editorial choice available to change here, and stretching it to "fix" pacing would desync
the narration, a strictly worse defect. Do NOT raise a finding whose only complaint is that a beat's
duration is short or its motion "can't fully register" in the time available -- that critique cannot be
acted on and re-raising it every revision blocks this storyboard from ever locking. Only raise a duration
finding if the SEQUENCE around it is genuinely broken (e.g. a beat's media file is wrong for its cue, or
a treatment is applied that the media type cannot support) -- not for duration or motion-completion alone.

IMPORTANT constraint on designed-scene beats: a beat shown as "media=DESIGNED-SCENE" has deliberately NO
file -- it renders as a native HyperFrames motion-graphics/rank-comparison card built at render time from
its headline/claim text (shown inline as card headline="..." claim="..."), not a sourced photo or clip.
This is a real, approved, first-class coverage choice (used when no on-topic sourced media cleared
independent review after real search), not a missing-media defect. Do NOT raise a finding calling this a
"blank screen," "missing media," or "visual gap" -- the headline/claim text shown IS the card's full visual
content specification (documentary Lower-third/rank-card style: a short headline plus one factual claim
line, not a multi-element layout brief). Only flag a DESIGNED-SCENE beat if its headline or claim is
literally empty/"(none)", contradicts the cue, or the beat is marked HERO with no rationale at all.

Beats in this slice (in episode order):
${chunk.map(beatLine).join("\n")}

Reply with ONLY a JSON object, no prose outside it:
{
  "beatVerdicts": [${chunk.map((b) => `{"beatId": "${b.id}", "status": "pass"|"fail", "notes": "<substantive note on this beat's pacing/treatment fit, min 20 chars>"}`).join(", ")}],
  "findings": [{"id": "<short-id>", "beatId": "<beatId>", "problem": "<min 24 chars>", "requiredChange": "<min 24 chars>"}]
}`;

const synthesisPrompt = (summary) => `You are synthesizing a whole-episode storyboard review from ${summary.chunkCount} already-completed
per-beat review passes for documentary episode (${rev.episode}), revision ${rev.revisionHash.slice(0, 12)}
(${summary.totalBeats} beats total, duration ${census.durationSec}s, ${(census.allocations || []).length} media
allocations). Per-beat results: ${summary.passCount} pass, ${summary.failCount} fail, ${summary.findingCount} finding(s) raised.

Revision summary: ${rev.revisionSummary}

Based on this aggregate, reply with ONLY a JSON object:
{
  "sequenceVerdict": "<does the beat order build tension/momentum correctly across the whole episode, min 30 chars>",
  "coverageVerdict": "<does the episode as a whole have media/treatment that serves every beat, min 30 chars>",
  "pacingVerdict": "<is the overall pacing plan (hold times, transitions, hero-moment placement) sound, min 30 chars>"
}`;

const run = async () => {
  const chunks = chunkBeats(beatSummaries);
  const beatVerdictsById = new Map();
  const allFindings = [];
  let authoredBySample = null;

  // Chunk reviews are independent text judgements. Four lanes keep the provider busy without
  // turning merge order into completion order: results are reduced below by canonical chunk index.
  // runLlmTask's exact task/model/prompt cache makes an interrupted retry pay only for unfinished
  // chunks, while the synthesis still waits for complete, gap-free beat coverage.
  const chunkResults=await runWithConcurrency(chunks,async (chunk,i)=>{
    const prompt = chunkPrompt(chunks[i], i, chunks.length);
    const result = await runLlmTask(ROOT, "storyboard-review-draft", { userText: prompt, jsonMode: true, episode: rev.episode, providerMaxOutputTokens: 9000, disableCache: true, creativeCallBudget: reviewBudget });
    if(result.fallback){const error=new Error(`chunk ${i+1}/${chunks.length}: ${result.reason} -- independent Claude review unavailable`);error.exitCode=3;throw error;}
    if(result.authoredBy?.provider !== "claude-local") { const error=new Error(`chunk ${i+1}/${chunks.length}: review provider must be claude-local`); error.exitCode=3; throw error; }
    let parsed;
    try { parsed = JSON.parse(result.text); }
    catch(error){throw new Error(`chunk ${i+1}/${chunks.length}: model did not return valid JSON: ${error.message}\n${result.text.slice(0,400)}`);}
    console.log(`  chunk ${i + 1}/${chunks.length}: ${(parsed.beatVerdicts || []).length} beat verdict(s), ${(parsed.findings || []).length} finding(s)`);
    return {parsed,authoredBy:result.authoredBy,promptSha256:sha256(prompt),outputSha256:sha256(result.text),completionTelemetry:result.completionTelemetry||null};
  },Math.min(4,chunks.length));

  for(let i=0;i<chunkResults.length;i+=1){
    const {parsed,authoredBy}=chunkResults[i];
    for (const v of parsed.beatVerdicts || []) if (!beatVerdictsById.has(v.beatId)) beatVerdictsById.set(v.beatId, v); // overlap: first chunk's verdict wins for a beat seen twice
    for (const f of parsed.findings || []) allFindings.push({ ...f, id: `c${i + 1}-${f.id}` }); // prefix with chunk index: the model numbers findings independently per chunk (F1, F2, ...), so raw ids collide across chunks once merged
    authoredBySample=authoredBySample||authoredBy;
  }

  const missingVerdicts = beatSummaries.filter((b) => !beatVerdictsById.has(b.id)).map((b) => b.id);
  if (missingVerdicts.length) { console.error(`llm_draft_storyboard: model omitted beat verdict(s) for: ${missingVerdicts.join(", ")} -- fail closed, not silently passing an unevaluated beat`); process.exit(1); }
  const beatVerdicts = beatSummaries.map((b) => beatVerdictsById.get(b.id));
  const passCount = beatVerdicts.filter((v) => v.status === "pass").length;
  const failCount = beatVerdicts.filter((v) => v.status === "fail").length;

  const synthPrompt = synthesisPrompt({ chunkCount: chunks.length, totalBeats: beatSummaries.length, passCount, failCount, findingCount: allFindings.length });
  const synthResult = await runLlmTask(ROOT, "storyboard-review-draft", {
    userText: synthPrompt,
    jsonMode: true, episode: rev.episode, providerMaxOutputTokens: 9000, disableCache: true, creativeCallBudget: reviewBudget,
  });
  if (synthResult.fallback) { console.error(`llm_draft_storyboard: synthesis: ${synthResult.reason} -- independent Claude review unavailable`); process.exit(3); }
  if (synthResult.authoredBy?.provider !== "claude-local") { console.error("llm_draft_storyboard: synthesis provider must be claude-local"); process.exit(3); }
  let synthParsed;
  try { synthParsed = JSON.parse(synthResult.text); }
  catch (error) { console.error(`llm_draft_storyboard: synthesis: model did not return valid JSON: ${error.message}\n${synthResult.text.slice(0, 400)}`); process.exit(1); }

  const verdict = failCount === 0 && allFindings.length === 0 ? "pass" : "fail";
  const draft = {
    revisionHash: rev.revisionHash,
    reviewerRole: "independent-storyboard-critic",
    skillsInvoked: requiredSkills,
    verdict,
    beatVerdicts,
    sequenceVerdict: synthParsed.sequenceVerdict,
    coverageVerdict: synthParsed.coverageVerdict,
    pacingVerdict: synthParsed.pacingVerdict,
    findings: allFindings,
    authoredBy: authoredBySample,
    chunked: chunks.length > 1,
    chunkCount: chunks.length,
    reviewEvidence: {
      schemaVersion: 1,
      isolation: "fresh-claude-local-session-per-review-call",
      chunks: chunkResults.map((row, index) => ({index, promptSha256: row.promptSha256, outputSha256: row.outputSha256, completionTelemetry: row.completionTelemetry})),
      synthesis: {promptSha256: sha256(synthPrompt), outputSha256: sha256(synthResult.text), completionTelemetry: synthResult.completionTelemetry || null},
    },
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, `${JSON.stringify(draft, null, 2)}\n`);
  console.log(`llm_draft_storyboard: wrote ${path.relative(ROOT, OUT)} (verdict=${draft.verdict}, ${draft.findings.length} finding(s), ${chunks.length} chunk(s)). This is a DRAFT -- run as a separate stage:\n  npm run storyboard:cycle -- --submit-review ${path.relative(ROOT, OUT)}`);
};

run().catch((error) => { console.error(`llm_draft_storyboard: ${error.message}`); process.exit(error.exitCode||1); });
