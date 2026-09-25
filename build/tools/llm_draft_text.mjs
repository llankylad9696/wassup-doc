#!/usr/bin/env node
// LLM TEXT DRAFTING (2026-07-27). Claude-local drafts text-only artifacts that the bounded
// Opus/Astra script loop and deterministic validators then review and sign;
// signs -- CLAUDE.md's two permanent editorial ownership areas (final script, YouTube metadata)
// are unchanged: this tool never writes into the actual script or metadata files, only into a
// _drafts/ sibling for Claude to read, revise, and author for real. There is no "accept" path here;
// mayAccept:false in llm_routing.json is enforced by llm_client.mjs regardless.
//
// Usage:
//   node build/tools/llm_draft_text.mjs --type script-section --brief <brief.json> --out <path>
//   node build/tools/llm_draft_text.mjs --type youtube-metadata --brief <brief.json> --out <path>
//   node build/tools/llm_draft_text.mjs --type doc-consolidation --input <bigfile.md> --out <path> [--targetChars 150000]
import fs from "node:fs";
import path from "node:path";
import { verifyGateIntegrity } from "./lib/gate_integrity.mjs";
verifyGateIntegrity("llm_draft_text.mjs");
import { runLlmTask } from "./lib/llm_client.mjs";

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (flag, fallback = "") => { const i = argv.indexOf(flag); return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback; };
const TYPE = arg("--type");

const callDraft = async (taskName, promptText, episode) => {
  const creativeBudget = ["script-draft", "youtube-metadata-draft"].includes(taskName)
    ? {taskName, maxCalls: Number(JSON.parse(fs.readFileSync(path.join(ROOT, "production", "SUPERVISOR_POLICY.json"), "utf8")).creativeAuthor?.maxCallsPerEpisode?.[taskName] || 0)}
    : undefined;
  if (creativeBudget && (!Number.isInteger(creativeBudget.maxCalls) || creativeBudget.maxCalls < 1)) throw new Error(`${taskName} has no policy-pinned Opus call ceiling`);
  const result = await runLlmTask(ROOT, taskName, { userText: promptText, episode, providerMaxOutputTokens: 9000, ...(creativeBudget ? {creativeCallBudget: creativeBudget} : {}) });
  if (result.fallback) { console.error(`llm_draft_text: required ${taskName} Opus author is unavailable: ${result.reason} -- no creative fallback is permitted`); process.exit(3); }
  return result;
};

const runScriptSection = async () => {
  const briefFile = path.resolve(ROOT, arg("--brief"));
  const outFile = path.resolve(ROOT, arg("--out") || "build/drafts/script_section_draft.md");
  if (!fs.existsSync(briefFile)) { console.error(`missing ${path.relative(ROOT, briefFile)}`); process.exit(1); }
  const brief = JSON.parse(fs.readFileSync(briefFile, "utf8"));
  const prompt = `Draft ONE documentary script section per SCRIPT_RESEARCH_CONTRACT.md's requirement that every section
expose sourceable entities, dates, places, documents, objects, archival actions, and map opportunities --
do not write visually vague paragraphs. This is a DRAFT for a human editor to revise, not final narration.

Section: ${brief.sectionId || "(unnamed)"}
Beat intent: ${brief.intent || "(none recorded)"}
Sourced facts available (only use these, mark anything else as [UNSOURCED]):
${(brief.sourcedFacts || []).map((f, i) => `${i + 1}. ${f}`).join("\n") || "(none provided)"}
Target length: ${brief.targetWords || 120} words.

Write the section as plain narration text, no headers, no stage directions. End with a line "SOURCEABLE ENTITIES: <comma-separated list of entities/dates/places/documents/objects from your draft that need citation>".`;
  const result = await callDraft("script-draft", prompt, brief.episode);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${result.text.trim()}\n`);
  console.log(`llm_draft_text: wrote DRAFT ${path.relative(ROOT, outFile)} (cost $${result.costUsd.toFixed(6)}). This is unsourced/unedited text -- Claude must verify every claim against real sources before it enters the script.`);
};

const runYoutubeMetadata = async () => {
  const briefFile = path.resolve(ROOT, arg("--brief"));
  const outFile = path.resolve(ROOT, arg("--out") || "build/drafts/youtube_metadata_draft.json");
  if (!fs.existsSync(briefFile)) { console.error(`missing ${path.relative(ROOT, briefFile)}`); process.exit(1); }
  const brief = JSON.parse(fs.readFileSync(briefFile, "utf8"));
  const prompt = `Draft YouTube metadata options for a documentary episode. This is a DRAFT set of OPTIONS for a human
editor to pick from and revise -- not the final published metadata.
Episode topic: ${brief.topic || "(none recorded)"}
Key findings: ${(brief.keyFindings || []).join("; ") || "(none recorded)"}

Reply with ONLY a JSON object:
{"titleOptions": ["<option 1>", "<option 2>", "<option 3>"], "description": "<200-400 word description>", "chapters": [{"label": "<chapter name>", "approxSec": 0}], "thumbnailCopy": ["<short phrase 1>", "<short phrase 2>"], "tags": ["<tag>", ...], "pinnedCommentDraft": "<1-3 sentence pinned comment>"}`;
  const result = await callDraft("youtube-metadata-draft", prompt, brief.episode);
  let parsed;
  const cleanedText = result.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  try { parsed = JSON.parse(cleanedText); }
  catch (error) { console.error(`llm_draft_text: metadata draft returned invalid JSON: ${error.message}\n${result.text.slice(0, 400)}`); process.exit(1); }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify({ ...parsed, authoredBy: result.authoredBy, authoringRoute: result.routeProvenance }, null, 2)}\n`);
  console.log(`llm_draft_text: wrote DRAFT ${path.relative(ROOT, outFile)} (cost $${result.costUsd.toFixed(6)}). Claude owns the final metadata file per CLAUDE.md -- pick, revise, and author for real.`);
};

// A single pass proved too conservative in testing: DeepSeek trimmed a real 6219-char doc to only
// 5313 against a 3000 target (14% off, not the ~50% cut asked for). One instruction is not a
// budget -- iterate with the actual overshoot named explicitly, and stop only once within
// tolerance or after a bounded number of tries (never loop forever on a stubborn model).
const CONSOLIDATION_TOLERANCE = 1.15; // accept up to 15% over target before retrying
const CONSOLIDATION_MAX_PASSES = 3;

const runDocConsolidation = async () => {
  const inputFile = path.resolve(ROOT, arg("--input"));
  const outFile = path.resolve(ROOT, arg("--out") || `${inputFile}.consolidated_draft.md`);
  const targetChars = Number(arg("--targetChars", "150000"));
  if (!fs.existsSync(inputFile)) { console.error(`missing ${path.relative(ROOT, inputFile)}`); process.exit(1); }
  const source = fs.readFileSync(inputFile, "utf8");

  let current = source;
  let result = null;
  let attempt = 0;
  while (attempt < CONSOLIDATION_MAX_PASSES) {
    attempt += 1;
    const overshoot = current.length > targetChars ? Math.round(((current.length / targetChars) - 1) * 100) : 0;
    const prompt = attempt === 1
      ? `Consolidate the following project documentation from ${current.length} characters down to
approximately ${targetChars} characters (a real cut, not a light trim -- if that requires removing whole
resolved-and-superseded sections, do it). Preserve every standing rule, constraint, gate name, file path,
and decision rationale verbatim where possible -- cut repetition, resolved history, and narrative padding,
not substance. This is a DRAFT for a human editor to review before replacing the original file.

--- SOURCE DOCUMENT ---
${current}
--- END SOURCE DOCUMENT ---

Output only the consolidated markdown, no commentary.`
      : `Your previous consolidation pass is still ${overshoot}% OVER the ${targetChars}-character target
(currently ${current.length} chars). Cut it further -- this time be aggressive: merge similar bullet points,
drop any remaining resolved/superseded history, shorten prose. Do not lose any standing rule, constraint,
gate name, file path, or currently-active decision -- only cut what is genuinely redundant or resolved.

--- CURRENT DRAFT ---
${current}
--- END CURRENT DRAFT ---

Output only the consolidated markdown, no commentary.`;
    // The call itself was missing (2026-08-05 sweep fix): the loop built `prompt`, then read
    // `result.text` off the still-null initializer, so --type doc-consolidation threw a TypeError
    // before it could consolidate anything.
    result = await callDraft("doc-consolidation-draft", prompt, "");
    const candidate = result.text.trim();
    // Never accept an empty/near-empty pass as a "successful" consolidation -- that is data loss,
    // not a cut. Keep the prior (longer) draft and let the loop retry instead.
    const MIN_ACCEPTABLE_CHARS = Math.min(current.length, source.length) * 0.1;
    if (candidate.length < MIN_ACCEPTABLE_CHARS) {
      console.log(`  pass ${attempt}: rejected -- model returned only ${candidate.length} chars, keeping prior ${current.length}-char draft`);
      continue;
    }
    current = candidate;
    console.log(`  pass ${attempt}: ${current.length} chars (target ${targetChars}, ${Math.round((current.length / targetChars) * 100)}%)`);
    if (current.length <= targetChars * CONSOLIDATION_TOLERANCE) break;
  }

  if (!current.trim()) { console.error(`llm_draft_text: doc consolidation produced no usable output after ${CONSOLIDATION_MAX_PASSES} passes; refusing to write an empty draft over ${path.relative(ROOT, outFile)}`); process.exit(1); }
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${current}\n`);
  const withinTolerance = current.length <= targetChars * CONSOLIDATION_TOLERANCE;
  console.log(`llm_draft_text: wrote DRAFT ${path.relative(ROOT, outFile)}, ${current.length} chars (from ${source.length}, target ${targetChars}${withinTolerance ? "" : " -- NOT REACHED after " + CONSOLIDATION_MAX_PASSES + " passes, needs a manual pass"}). A human/Claude must review before replacing ${path.relative(ROOT, inputFile)}.`);
};

const run = async () => {
  if (TYPE === "script-section") return runScriptSection();
  if (TYPE === "youtube-metadata") return runYoutubeMetadata();
  if (TYPE === "doc-consolidation") return runDocConsolidation();
  console.error("usage: llm_draft_text.mjs --type script-section|youtube-metadata|doc-consolidation [...]");
  process.exit(2);
};

run().catch((error) => { console.error(`llm_draft_text: ${error.message}`); process.exit(1); });
