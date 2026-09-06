#!/usr/bin/env node
// LLM SEMANTIC FRAME REVIEW (2026-07-26). Producer side of S27: reads
// build/semantic_qa/<EP>/review_sheet.json (written by audit_semantic_frames.mjs's extraction half),
// asks Gemini to judge each extracted frame against its bound beat intent, and writes
// build/semantic_qa_pass.json in the exact shape audit_semantic_frames.mjs --verify already checks --
// including the four anti-rubber-stamp controls added there this session: the "shows:|intent:|verdict
// because:" observation format, authoredBy provenance, the vision-capability gate, and the
// producerRunId != reviewerRunId independence check. This tool does not touch that verify logic --
// it only writes the artifact for it to judge, same as `git diff` doesn't grade its own review.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_review_frames.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";
import { loadEnv } from "./lib/env.mjs";
import { configuredGeminiKeyCount, mediaReviewConcurrency, recentGeminiSharedScopeSignal, runWithConcurrency } from "./lib/llm_limits.mjs";
import { build1QualificationFixtureSemanticFrameReviewDraft } from "./lib/build1_qualification_fixture_reasoning.mjs";

const ROOT = process.cwd();
const MEDIA_REVIEW_LANES = mediaReviewConcurrency({
  keyCount: configuredGeminiKeyCount(loadEnv(ROOT)),
  sharedScope: recentGeminiSharedScopeSignal(ROOT),
});
const argv = process.argv.slice(2);
const EP = (argv.find((a) => /^EP\d{3}$/i.test(a)) || process.env.EPISODE_ID || "").toUpperCase();
if (!EP) { console.error("usage: llm_review_frames.mjs <EPxxx>"); process.exit(2); }

const QA_DIR = path.join(ROOT, "build", "semantic_qa", EP);
const SHEET = path.join(QA_DIR, "review_sheet.json");
const PASS = path.join(ROOT, "build", "semantic_qa_pass.json");
const ROUTING = path.join(ROOT, "build", "config", "llm_routing.json");
const REVIEWER_SOURCE = fileURLToPath(import.meta.url);
const VERIFIER_SOURCE = path.join(ROOT,"build","tools","audit_semantic_frames.mjs");
if (!fs.existsSync(SHEET)) { console.error(`missing ${path.relative(ROOT, SHEET)} -- run audit_semantic_frames.mjs ${EP} first`); process.exit(1); }
const sheet = JSON.parse(fs.readFileSync(SHEET, "utf8"));
if (sheet.episode !== EP) { console.error(`review sheet is for ${sheet.episode}, not ${EP}`); process.exit(1); }

const reviewerRunId = String(process.env.STAGE_RUN_ID || "");
// FAIL CLOSED (2026-08-06): this used to read `if (reviewerRunId && sheet.producerRunId && ...)`, so
// an unset STAGE_RUN_ID made reviewerRunId "" and skipped the independence check altogether -- the
// one condition under which independence CANNOT be established was the one that waved it through.
// Same for a sheet with no recorded producerRunId. stage_runner always sets STAGE_RUN_ID, so this
// costs a correct invocation nothing; it only closes the bypass.
if (!reviewerRunId) {
  console.error("llm_review_frames: STAGE_RUN_ID is not set, so this run's independence from the frame-extraction producer cannot be established. Run via the npm script so stage_runner issues a stage identity; do not invoke this tool directly.");
  process.exit(1);
}
if (!sheet.producerRunId) {
  console.error("llm_review_frames: the review sheet records no producerRunId, so independence cannot be checked. Re-run the frame-extraction step under stage_runner so it stamps its own run id.");
  process.exit(1);
}
if (reviewerRunId === sheet.producerRunId) {
  console.error(`llm_review_frames: this stage run (${reviewerRunId}) is the SAME as the frame-extraction producer run -- independence requires a separate stage_runner invocation; re-run audit_semantic_frames.mjs's extraction step as its own stage, then this tool as another`);
  process.exit(1);
}

const promptFor = (frame) => `You are an independent semantic-QA reviewer for a documentary video frame.
Bound intent for this beat:
  viewer_takeaway: ${frame.intent?.viewer_takeaway || "(none recorded)"}
  must_show: ${JSON.stringify(frame.intent?.must_show || [])}
  avoid: ${JSON.stringify(frame.intent?.avoid || [])}
  visual_intent: ${frame.intent?.visual_intent || "(none recorded)"}

Look at the attached frame. Reply with ONLY a JSON object:
{"verdict": "PASS"|"FAIL", "note": "shows: <concrete elements ACTUALLY visible in the frame, be literal> | intent: <restate the bound intent above> | verdict because: <why what you see satisfies or violates it>"}
The note MUST follow that exact three-part "shows: ... | intent: ... | verdict because: ..." format -- a reviewer who did not look at the frame cannot produce a plausible "shows:" clause, so this format is mechanically checked.`;

// CONCURRENCY + INCREMENTAL FLUSH (2026-07-28, same fix as llm_triage_candidates.mjs): frames are
// independent of each other, and a plain serial loop leaves the same idle 7-key/5-model capacity on
// the table. Flush after every completed frame so killing the process mid-run loses only the
// handful of frames in flight, not every verdict written before the kill.
const run = async () => {
  const sha256 = value => crypto.createHash("sha256").update(value).digest("hex");
  const reviewSheetSha256 = sha256(fs.readFileSync(SHEET));
  const routingSha256 = sha256(fs.readFileSync(ROUTING));
  const reviewerSourceSha256=sha256(fs.readFileSync(REVIEWER_SOURCE));
  const verifierSourceSha256=sha256(fs.readFileSync(VERIFIER_SOURCE));
  const inputHashFor = frame => sha256(JSON.stringify({
    schemaVersion:2,
    task:"semantic-frame-review",
    routingSha256,
    reviewerSourceSha256,
    verifierSourceSha256,
    episode:EP,
    reviewSheetSchemaVersion:sheet.schemaVersion,
    beat:frame.beat,
    frame:frame.frame,
    frameSha256:frame.frameSha256,
    window:frame.window,
    chapter:frame.chapter,
    prompt:promptFor(frame),
  }));
  const qualificationReplay = build1QualificationFixtureSemanticFrameReviewDraft({root: ROOT, env: process.env, episode: EP, sheet, reviewerRunId});
  if (qualificationReplay) {
    const verdicts = qualificationReplay.verdicts.map((verdict, index) => ({...verdict, reviewInputSha256: inputHashFor(sheet.frames[index])}));
    const temp=`${PASS}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp,`${JSON.stringify({episode:EP,at:new Date().toISOString(),reviewerRunId,reviewSheetSha256,routingSha256,qualificationReplay:{source:"qualification-committed-review-evidence",providerCalls:0,networkRequests:0,transmissionOpened:false},verdicts},null,2)}\n`);
    fs.renameSync(temp,PASS);
    console.log(`\nllm_review_frames: replayed ${verdicts.length} exact independently committed qualification verdict(s); providerCalls=0 networkRequests=0 -> ${path.relative(ROOT, PASS)}`);
    return;
  }
  const verdicts = new Array((sheet.frames || []).length);
  let prior=null;
  try { prior=JSON.parse(fs.readFileSync(PASS,"utf8")); } catch { /* no resumable evidence */ }
  const priorRows=prior?.episode===EP&&prior?.reviewerRunId&&prior.reviewerRunId!==sheet.producerRunId&&Array.isArray(prior.verdicts)?prior.verdicts:[];
  const priorCounts=new Map();
  for(const verdict of priorRows)priorCounts.set(verdict.beat,(priorCounts.get(verdict.beat)||0)+1);
  const priorByBeat=new Map(priorRows.filter(verdict=>priorCounts.get(verdict.beat)===1).map(verdict=>[verdict.beat,verdict]));
  if([...priorCounts.values()].some(count=>count!==1))console.warn("llm_review_frames: duplicate prior beat verdicts are ambiguous and will be reviewed again");
  for(let index=0;index<(sheet.frames||[]).length;index++){
    const frame=sheet.frames[index],cached=priorByBeat.get(frame.beat),reviewInputSha256=inputHashFor(frame);
    if(cached?.frame===frame.frame&&cached?.frameSha256===frame.frameSha256&&cached?.reviewInputSha256===reviewInputSha256&&["PASS","FAIL"].includes(cached?.verdict)&&cached?.authoredBy?.model){
      verdicts[index]={...cached,reusedFromReviewerRunId:prior.reviewerRunId};
    }
  }
  const flush = () => {
    const temp=`${PASS}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp,`${JSON.stringify({episode:EP,at:new Date().toISOString(),reviewerRunId,reviewSheetSha256,routingSha256,verdicts:verdicts.filter(Boolean)},null,2)}\n`);
    fs.renameSync(temp,PASS);
  };
  const pending=(sheet.frames||[]).map((frame,index)=>({frame,index})).filter(({index})=>!verdicts[index]);
  if(verdicts.some(Boolean))console.log(`  ↻ reused ${verdicts.filter(Boolean).length} exact frame/input verdict(s); ${pending.length} remain`);

  await runWithConcurrency(pending, async ({frame,index}) => {
    const framePath = path.resolve(ROOT, frame.frame || "");
    if (framePath !== ROOT && !framePath.startsWith(ROOT + path.sep)) { console.error(`llm_review_frames: frame path escapes project root for beat ${frame.beat}: ${frame.frame}`); process.exit(1); }
    if (!fs.existsSync(framePath)) { console.error(`llm_review_frames: frame missing for beat ${frame.beat}: ${frame.frame}`); process.exit(1); }
    const b64 = fs.readFileSync(framePath).toString("base64");
    const result = await runLlmTask(ROOT, "semantic-frame-review", {
      userText: promptFor(frame), media: [{ mimeType: "image/png", base64: b64 }], jsonMode: true, episode: EP, transmissionPurpose: "semantic-frame-review",
    });
    if (result.fallback) { console.error(`llm_review_frames: ${result.reason} for beat ${frame.beat} -- falling back to Claude/manual review`); process.exit(3); }
    let parsed;
    try { parsed = JSON.parse(result.text); }
    catch (error) { console.error(`llm_review_frames: beat ${frame.beat} did not return valid JSON: ${error.message}`); process.exit(1); }
    verdicts[index] = { beat: frame.beat, frame: frame.frame, frameSha256: frame.frameSha256, reviewInputSha256:inputHashFor(frame), verdict: parsed.verdict, note: parsed.note, authoredBy: result.authoredBy };
    console.log(`  ${parsed.verdict === "PASS" ? "✓" : "✘"} ${frame.beat}: ${String(parsed.note || "").slice(0, 90)}...`);
    flush();
  }, MEDIA_REVIEW_LANES);

  flush();
  console.log(`\nllm_review_frames: wrote ${verdicts.filter(Boolean).length} verdict(s) to ${path.relative(ROOT, PASS)}. Run: node build/tools/audit_semantic_frames.mjs ${EP} --verify`);
};

run().catch((error) => { console.error(`llm_review_frames: ${error.message}`); process.exit(1); });
