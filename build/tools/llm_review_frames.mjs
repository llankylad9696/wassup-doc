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
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_review_frames.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const EP = (argv.find((a) => /^EP\d{3}$/i.test(a)) || process.env.EPISODE_ID || "").toUpperCase();
if (!EP) { console.error("usage: llm_review_frames.mjs <EPxxx>"); process.exit(2); }

const QA_DIR = path.join(ROOT, "build", "semantic_qa", EP);
const SHEET = path.join(QA_DIR, "review_sheet.json");
const PASS = path.join(ROOT, "build", "semantic_qa_pass.json");
if (!fs.existsSync(SHEET)) { console.error(`missing ${path.relative(ROOT, SHEET)} -- run audit_semantic_frames.mjs ${EP} first`); process.exit(1); }
const sheet = JSON.parse(fs.readFileSync(SHEET, "utf8"));
if (sheet.episode !== EP) { console.error(`review sheet is for ${sheet.episode}, not ${EP}`); process.exit(1); }

const reviewerRunId = String(process.env.STAGE_RUN_ID || "");
if (reviewerRunId && sheet.producerRunId && reviewerRunId === sheet.producerRunId) {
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

const run = async () => {
  const verdicts = [];
  for (const frame of sheet.frames || []) {
    const framePath = path.resolve(ROOT, frame.frame);
    if (!fs.existsSync(framePath)) { console.error(`llm_review_frames: frame missing for beat ${frame.beat}: ${frame.frame}`); process.exit(1); }
    const b64 = fs.readFileSync(framePath).toString("base64");
    const result = await runLlmTask(ROOT, "semantic-frame-review", {
      userText: promptFor(frame), media: [{ mimeType: "image/png", base64: b64 }], jsonMode: true, episode: EP,
    });
    if (result.fallback) { console.error(`llm_review_frames: ${result.reason} for beat ${frame.beat} -- falling back to Claude/manual review`); process.exit(3); }
    let parsed;
    try { parsed = JSON.parse(result.text); }
    catch (error) { console.error(`llm_review_frames: beat ${frame.beat} did not return valid JSON: ${error.message}`); process.exit(1); }
    verdicts.push({ beat: frame.beat, frame: frame.frame, frameSha256: frame.frameSha256, verdict: parsed.verdict, note: parsed.note, authoredBy: result.authoredBy });
    console.log(`  ${parsed.verdict === "PASS" ? "✓" : "✘"} ${frame.beat}: ${String(parsed.note || "").slice(0, 90)}...`);
  }
  const out = { episode: EP, at: new Date().toISOString(), reviewerRunId, reviewSheetSha256: (await import("node:crypto")).createHash("sha256").update(fs.readFileSync(SHEET)).digest("hex"), verdicts };
  fs.writeFileSync(PASS, `${JSON.stringify(out, null, 2)}\n`);
  console.log(`\nllm_review_frames: wrote ${verdicts.length} verdict(s) to ${path.relative(ROOT, PASS)}. Run: node build/tools/audit_semantic_frames.mjs ${EP} --verify`);
};

run().catch((error) => { console.error(`llm_review_frames: ${error.message}`); process.exit(1); });
