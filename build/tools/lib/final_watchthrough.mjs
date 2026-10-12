import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {renameWithRetry} from "./files.mjs";
import {CRITIC_DEFECT_PROMPT, validateCriticDefect} from "./p12_critic_defect.mjs";

export const FINAL_WATCHTHROUGH_PASS = "build/final_watchthrough_pass.json";
export const FINAL_WATCHTHROUGH_REVIEW = "build/final_watchthrough_review.json";
export const FINAL_WATCHTHROUGH_DIRECTORY = "_final_watchthrough";

export const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
export const jsonSha256 = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function finalWatchthroughSheetPath(episode) {
  return `build/semantic_qa/${episode}/final_watchthrough_sheet.json`;
}

export function safeProjectFile(root, relative, label = "file") {
  if (typeof relative !== "string" || !relative || path.isAbsolute(relative) || relative.split(/[\\/]/).includes("..")) throw new Error(`${label} path is unsafe`);
  const base = path.resolve(root), target = path.resolve(root, relative);
  if (target === base || !target.startsWith(`${base}${path.sep}`)) throw new Error(`${label} path escapes the project`);
  let cursor = base;
  const rootStat = fs.lstatSync(base);
  if (rootStat.isSymbolicLink()) throw new Error(`${label} project root is a symbolic link`);
  for (const segment of path.relative(base, target).split(path.sep)) {
    cursor = path.join(cursor, segment);
    try {
      if (fs.lstatSync(cursor).isSymbolicLink()) throw new Error(`${label} path crosses a symbolic link`);
    } catch (error) {
      if (error.code === "ENOENT") break;
      throw error;
    }
  }
  return target;
}

export function atomicJson(root, relative, value) {
  const output = safeProjectFile(root, relative, "JSON output");
  fs.mkdirSync(path.dirname(output), {recursive: true});
  const temp = `${output}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, {flag: "wx"});
  renameWithRetry(temp, output, {removeSourceOnFailure: true});
}

export function finalWatchthroughPrompt(sample) {
  return `You are the independent final watch-through reviewer for an assembled documentary.
The attached images are chronological samples from one exact segment of the final MP4. They were extracted after concat, so judge the actual delivered picture, including text composited into its pixels.

Episode narration for this segment:
${sample.narration}

Bound visual intent:
${sample.intent?.visual_intent || sample.intent?.visualIntent || sample.intent?.viewer_takeaway || "(no visual intent recorded)"}
Must show: ${JSON.stringify(sample.intent?.must_show || sample.intent?.mustShow || [])}
Avoid: ${JSON.stringify(sample.intent?.avoid || [])}
Segment: ${Number(sample.window[0]).toFixed(3)}s to ${Number(sample.window[1]).toFixed(3)}s.

Check whether the actual visuals support the spoken sentence throughout this segment, whether the imagery creates a factual or timing mismatch, and whether any composited text is clipped, cut off, or pushed beyond a safe picture edge. Do not infer details absent from the images. Return ONLY this JSON shape:
{"verdict":"PASS"|"FAIL","narrationVisualMatch":true|false,"textOverflow":true|false,"observedNarration":"short description of the visual content actually shown","note":"shows: <concrete visible detail> | narration: <how it relates to the supplied sentence> | verdict because: <specific reason>"}

${CRITIC_DEFECT_PROMPT}`;
}

export function buildFinalWatchthroughSampleTimes(window) {
  if (!Array.isArray(window) || window.length !== 2) throw new Error("final watch-through sample has no exact beat window");
  const start = Number(window[0]), end = Number(window[1]);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start) throw new Error("final watch-through sample window is invalid");
  const span = end - start;
  const offsets = span >= 0.15 ? [0.2, 0.5, 0.8] : [0.5];
  return [...new Set(offsets.map(offset => Number((start + span * offset).toFixed(3))))];
}

export function validateFinalWatchthroughReview({episode, sheet, review, reviewerRunId, expectedSheetSha256 = null, sourceHashes = null} = {}) {
  const errors = [];
  if (!/^EP\d{3}$/.test(String(episode || "")) || sheet?.schemaVersion !== 1 || sheet?.episode !== episode) errors.push("final watch-through sheet identity/schema is invalid");
  if (!review || review.schemaVersion !== 1 || review.episode !== episode) errors.push("final watch-through review identity/schema is invalid");
  const producerRunId = String(sheet?.producerRunId || "");
  const actualReviewerRunId = String(reviewerRunId || review?.reviewerRunId || "");
  if (!producerRunId || !actualReviewerRunId || producerRunId === actualReviewerRunId || review?.reviewerRunId !== actualReviewerRunId) errors.push("final watch-through producer and reviewer must be distinct stage runs");
  if (expectedSheetSha256 && review?.reviewSheetSha256 !== expectedSheetSha256) errors.push("final watch-through review is not bound to the exact current sheet");
  if (!/^[a-f0-9]{64}$/i.test(String(review?.finalSha256 || "")) || review?.finalSha256 !== sheet?.finalSha256) errors.push("final watch-through review is not bound to the exact assembled MP4 hash");
  const sheetFrames = Array.isArray(sheet?.samples) ? sheet.samples : [];
  const verdicts = Array.isArray(review?.verdicts) ? review.verdicts : [];
  const byBeat = new Map(verdicts.map(row => [row?.beat, row]));
  if (!sheetFrames.length || verdicts.length !== sheetFrames.length || byBeat.size !== verdicts.length) errors.push("final watch-through review lacks complete unique sample coverage");
  const expectedSources = sourceHashes || sheet?.sourceHashes || {};
  if (!expectedSources || !Object.keys(expectedSources).length || JSON.stringify(review?.sourceHashes) !== JSON.stringify(expectedSources)) errors.push("final watch-through review source hashes do not match the current sheet");
  for (const sample of sheetFrames) {
    const row = byBeat.get(sample.beat);
    if (!sample.beat || !sample.narration || !Array.isArray(sample.frames) || !sample.frames.length) {
      errors.push(`final watch-through sample ${sample.beat || "unknown"} is incomplete`);
      continue;
    }
    if (!row || !["PASS", "FAIL"].includes(row.verdict) || typeof row.narrationVisualMatch !== "boolean" || typeof row.textOverflow !== "boolean" ||
        typeof row.note !== "string" || row.note.trim().length < 40 || !/^shows:.+\| narration:.+\| verdict because:.+/is.test(row.note) ||
        typeof row.observedNarration !== "string" || row.observedNarration.trim().length < 8 || !row.authoredBy?.model ||
        row.reviewInputSha256 !== review.inputHashes?.[sample.beat] || JSON.stringify(row.frames) !== JSON.stringify(sample.frames)) {
      errors.push(`final watch-through review is malformed or not bound to sample ${sample.beat}`);
      continue;
    }
    if (review.observerContract === "p12-split-watchthrough-v1") {
      const parts = row.modalityVerdicts;
      if (!Array.isArray(parts) || parts.length !== 2 || parts[0]?.authoredBy?.provider !== "codex-subscription" || parts[0]?.authoredBy?.model !== "gpt-6-luna" || parts[0]?.authoredBy?.modality !== "image/jpeg" ||
          parts[1]?.authoredBy?.provider !== "gemini" || parts[1]?.authoredBy?.model !== "gemini-3-flash-preview" || parts[1]?.authoredBy?.modality !== "audio/wav" ||
          !parts[0].receipt || !parts[1].receipt || JSON.stringify(parts[0].mediaHashes) !== JSON.stringify(sample.frames.map(frame => `sha256:${frame.sha256}`)) && JSON.stringify(parts[0].mediaHashes) !== JSON.stringify(sample.frames.map(frame => frame.sha256)) ||
          ![sample.audio?.sha256, `sha256:${sample.audio?.sha256}`].includes(parts[1].mediaHashes?.[0]) || parts[1].mediaHashes?.length !== 1 ||
          row.verdict !== (parts[0].verdict === "PASS" && parts[0].narrationVisualMatch === true && parts[0].textOverflow === false && parts[1].verdict === "PASS" ? "PASS" : "FAIL") ||
          (row.verdict === "FAIL" && !["image/jpeg", "audio/wav"].includes(row.defect?.modality))) errors.push(`final watch-through split authorship is invalid for ${sample.beat}`);
      const imageReceipt=parts?.[0]?.receipt,audioReceipt=parts?.[1]?.receipt;
      if(imageReceipt?.provider!=="codex-subscription"||imageReceipt.selectedModel!=="gpt-6-luna"||imageReceipt.reasoningEffort!=="high"||imageReceipt.taskName!=="p12-independent-review"||imageReceipt.requestId===producerRunId||
          JSON.stringify((imageReceipt?.outputBudget?.boundedResponse?.request?.imageAttachments||[]).map(item=>String(item.sha256).replace(/^sha256:/,"")))!==JSON.stringify(sample.frames.map(frame=>frame.sha256))||
          audioReceipt?.provider!=="gemini"||audioReceipt.model!=="gemini-3-flash-preview"||audioReceipt.endpoint!=="generateContent"||audioReceipt.finishReason!=="STOP"||audioReceipt.requestId===producerRunId||
          audioReceipt.media?.length!==2||audioReceipt.media[0].sha256!==sample.frames[0].sha256||audioReceipt.media[1].sha256!==sample.audio?.sha256||audioReceipt.media[1].mimeType!=="audio/wav")errors.push(`final watch-through media receipts are invalid for ${sample.beat}`);
    }
    // W515: the optional repair routing hint is checked against the sample it is bound to; absent is valid.
    const defectErrors = validateCriticDefect(row.defect, {verdict: row.verdict, sample});
    if (defectErrors.length) { errors.push(...defectErrors); continue; }
    if (row.verdict !== "PASS" || row.narrationVisualMatch !== true || row.textOverflow !== false) errors.push(`final watch-through failed for beat ${sample.beat}`);
  }
  return {ok: errors.length === 0, errors, producerRunId, reviewerRunId: actualReviewerRunId, sampleCount: sheetFrames.length, verdicts};
}

export function validateFinalWatchthroughBundle({root = process.cwd(), episode, finalSha256, purgedFrameHashes = {}} = {}) {
  const ep = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(ep)) throw new Error("final watch-through requires explicit EP###");
  const sheetRelative = finalWatchthroughSheetPath(ep), sheetFile = safeProjectFile(root, sheetRelative, "final watch-through sheet");
  const reviewFile = safeProjectFile(root, FINAL_WATCHTHROUGH_REVIEW, "final watch-through review");
  const passFile = safeProjectFile(root, FINAL_WATCHTHROUGH_PASS, "final watch-through pass");
  for (const [relative, file] of [[sheetRelative, sheetFile], [FINAL_WATCHTHROUGH_REVIEW, reviewFile], [FINAL_WATCHTHROUGH_PASS, passFile]]) {
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`missing required final watch-through evidence: ${relative}`);
  }
  const sheet = JSON.parse(fs.readFileSync(sheetFile, "utf8"));
  const review = JSON.parse(fs.readFileSync(reviewFile, "utf8"));
  const pass = JSON.parse(fs.readFileSync(passFile, "utf8"));
  const sheetSha256 = sha256File(sheetFile), reviewSha256 = sha256File(reviewFile);
  if (pass.status !== "PASS" || pass.episode !== ep || pass.finalSha256 !== finalSha256 || pass.reviewSheet?.path !== sheetRelative || pass.reviewSheet?.sha256 !== sheetSha256 ||
      pass.review?.path !== FINAL_WATCHTHROUGH_REVIEW || pass.review?.sha256 !== reviewSha256 || pass.sampleCount !== sheet.samples?.length) throw new Error("final watch-through pass is stale or not bound to the current final file and sheet");
  const sourceHashes = sheet.sourceHashes || {};
  for (const [relative, expected] of Object.entries(sourceHashes)) {
    const file = safeProjectFile(root, relative, "final watch-through source");
    if (!fs.existsSync(file) || !fs.statSync(file).isFile() || sha256File(file) !== expected) throw new Error(`final watch-through source changed: ${relative}`);
  }
  const validation = validateFinalWatchthroughReview({episode: ep, sheet, review, expectedSheetSha256: sheetSha256, sourceHashes});
  if (!validation.ok) throw new Error(`final watch-through review failed validation: ${validation.errors.join("; ")}`);
  for (const sample of sheet.samples) for (const frame of sample.frames) {
    const file = safeProjectFile(root, frame.path, "final watch-through sampled frame");
    const episodeSampleRoot = path.resolve(root, "videos", ep, FINAL_WATCHTHROUGH_DIRECTORY) + path.sep;
    if (!file.startsWith(episodeSampleRoot)) throw new Error(`final watch-through sample escapes its transient episode folder: ${frame.path}`);
    if (!fs.existsSync(file)) {
      if (purgedFrameHashes?.[frame.path] !== frame.sha256) throw new Error(`final watch-through sample is missing without a hash-bound S30 purge receipt: ${frame.path}`);
    } else if (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink() || sha256File(file) !== frame.sha256) {
      throw new Error(`final watch-through sample changed or escapes its transient episode folder: ${frame.path}`);
    }
  }
  if (!/^[a-f0-9]{64}$/i.test(String(finalSha256 || "")) || sheet.finalSha256 !== finalSha256) throw new Error("final watch-through evidence is not bound to the current final MP4");
  return {sheet, review, pass, sheetRelative, sheetSha256, reviewSha256, passSha256: sha256File(passFile), passRelative: FINAL_WATCHTHROUGH_PASS};
}
