#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {runLlmTask} from "./lib/llm_client.mjs";
import {validateScriptPackage} from "./validate_script_package.mjs";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";

const hash = value => crypto.createHash("sha256").update(String(value ?? "")).digest("hex");
const json = value => JSON.stringify(value, null, 2);
const textOf = value => typeof value === "string" ? value : value?.text || value?.scriptMarkdown || value?.script || "";
const parseJson = value => {
  if (value && typeof value === "object") return value;
  const raw = String(value || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
  try { return JSON.parse(raw); } catch (error) { throw new Error(`script loop expected strict JSON: ${error.message}`); }
};

function findingIsBlocking(finding) {
  return finding?.blocking === true || /^(blocking|critical|error)$/i.test(String(finding?.severity || finding?.level || ""));
}
function blockingFindings(review) {
  const explicit = Array.isArray(review?.blockingFindings) ? review.blockingFindings : [];
  const findings = Array.isArray(review?.findings) ? review.findings : [];
  return [...explicit, ...findings.filter(findingIsBlocking)];
}
function packageContext({episode, script, narration, beats, sources}) {
  return `Episode: ${episode}\n\nCURRENT SCRIPT:\n${script}\n\nNARRATION TRANSCRIPT:\n${narration}\n\nBEATS.JSON:\n${json(beats)}\n\nSOURCES.JSON (the only factual authority):\n${json(sources)}`;
}
function localDraftCheck(script) {
  const value = String(script || "").trim();
  const errors = [];
  if (value.length < 15) errors.push("script draft is empty or too short");
  if (/\[(?:PLACEHOLDER|Host to fill|insert)[^\]]*\]|\b(?:TBD|TODO)\b|<[^>]{2,60}>/i.test(value)) errors.push("script draft contains unresolved placeholder text");
  return {ok: errors.length === 0, errors};
}
function assertProvider(result, expected, label) {
  if (result?.fallback) throw new Error(`${label} unavailable: ${result.reason || result.errorClass || "typed provider failure"}`);
  const actual = String(result?.authoredBy?.provider || "").toLowerCase();
  if (actual !== expected) throw new Error(`${label} must use ${expected}; received ${actual || "unattributed"}`);
}

/** Execute the bounded S06 Opus script authoring and critique loop. */
export async function runScriptLoop({
  root = process.cwd(), episode, script = "", narration = "", beats = {}, sources = {},
  maxRounds = 2, callClaude = null, callCritique = null, validate = localDraftCheck,
} = {}) {
  const normalizedEpisode = String(episode || "").toUpperCase();
  if (!/^EP\d{3}$/.test(normalizedEpisode)) throw new Error("script loop requires episode EP###");
  if (!String(script).trim()) throw new Error("script loop requires an initial script draft/input");
  const claude = callClaude || (async ({task, prompt}) => {
    const policy = JSON.parse(fs.readFileSync(path.join(root, "production", "SUPERVISOR_POLICY.json"), "utf8"));
    const maxCalls = Number(policy.creativeAuthor?.maxCallsPerEpisode?.[task] || 0);
    if (!Number.isInteger(maxCalls) || maxCalls < 1) throw new Error(`${task} has no policy-pinned Opus call ceiling`);
    return runLlmTask(root, task, {userText: prompt, jsonMode: true, episode: normalizedEpisode, providerMaxOutputTokens: 12000, creativeCallBudget: {taskName: task, maxCalls}});
  });
  const critiqueCall = callCritique || (async ({prompt}) => {
    const policy = JSON.parse(fs.readFileSync(path.join(root, "production", "SUPERVISOR_POLICY.json"), "utf8"));
    const maxCalls = Number(policy.creativeAuthor?.maxCallsPerEpisode?.["script-critique"] || 0);
    if (!Number.isInteger(maxCalls) || maxCalls < 1) throw new Error("script-critique has no policy-pinned Opus call ceiling");
    return runLlmTask(root, "script-critique", {userText: prompt, jsonMode: true, episode: normalizedEpisode, providerMaxOutputTokens: 12000, creativeCallBudget: {taskName: "script-critique", maxCalls}});
  });
  let current = String(script).trim();
  const rounds = [];
  for (let round = 1; round <= Math.max(1, Math.min(2, Number(maxRounds) || 2)); round += 1) {
    const draftPrompt = `You are Claude Opus 5.5, the script author. Produce a complete, source-grounded documentary script for ${normalizedEpisode}. Preserve only claims supported by SOURCES.JSON; expose named entities, dates, places, documents and visual opportunities. Return ONLY strict JSON: {"scriptMarkdown":"..."}.\n\n${packageContext({episode: normalizedEpisode, script: current, narration, beats, sources})}`;
    const draftResult = await claude({task: "script-draft", prompt: draftPrompt, round, current});
    assertProvider(draftResult, "claude-local", "script-draft");
    const draft = textOf(draftResult?.text ?? draftResult);
    if (!draft.trim()) throw new Error(`script-draft round ${round} returned no script`);
    const draftCheck = validate(draft, {phase: "draft", round, episode: normalizedEpisode, beats, sources});
    if (draftCheck && draftCheck.ok === false) throw new Error(`script draft failed contract: ${(draftCheck.errors || []).join("; ")}`);
    const critiquePrompt = `You are Claude Opus 5.5, an adversarial script reviewer. Check every claim against SOURCES.JSON, then assess structure, retention, unsupported certainty, and visual/sourceability. Return ONLY strict JSON with {"blockingFindings":[{"id":"...","severity":"blocking","claim":"...","sourceId":"...","reason":"...","requiredChange":"..."}],"findings":[],"summary":"..."}. An empty blockingFindings array is a clean review.\n\n${packageContext({episode: normalizedEpisode, script: draft, narration, beats, sources})}`;
    const critiqueResult = await critiqueCall({prompt: critiquePrompt, round, draft});
    assertProvider(critiqueResult, "claude-local", "script-critique");
    const critique = parseJson(critiqueResult?.text ?? critiqueResult);
    const blocking = blockingFindings(critique);
    rounds.push({round, draftPromptSha256: hash(draftPrompt), draftOutputSha256: hash(draft), critiquePromptSha256: hash(critiquePrompt), critiqueOutputSha256: hash(critiqueResult?.text ?? json(critique)), critique, authoredBy: {draft: draftResult?.authoredBy || null, critique: critiqueResult?.authoredBy || null}});
    current = draft.trim();
    if (!blocking.length || round >= 2) break;
    const revisePrompt = `You are Claude Opus 5.5 revising a documentary script. Resolve EVERY blocking finding below without introducing any claim not supported by SOURCES.JSON. Return ONLY strict JSON: {"scriptMarkdown":"..."}.\n\nBLOCKING FINDINGS:\n${json(blocking)}\n\n${packageContext({episode: normalizedEpisode, script: current, narration, beats, sources})}`;
    const revisedResult = await claude({task: "script-revise", prompt: revisePrompt, round, current, findings: blocking});
    assertProvider(revisedResult, "claude-local", "script-revise");
    const revised = textOf(revisedResult?.text ?? revisedResult);
    if (!revised.trim()) throw new Error(`script-revise round ${round} returned no script`);
    const revisedCheck = validate(revised, {phase: "revision", round, episode: normalizedEpisode, beats, sources, findings: blocking});
    if (revisedCheck && revisedCheck.ok === false) throw new Error(`script revision failed contract: ${(revisedCheck.errors || []).join("; ")}`);
    current = revised.trim();
    rounds.at(-1).revisionPromptSha256 = hash(revisePrompt);
    rounds.at(-1).revisionOutputSha256 = hash(revised);
    rounds.at(-1).revisionAuthoredBy = revisedResult?.authoredBy || null;
  }
  const finalCheck = validate(current, {phase: "final", episode: normalizedEpisode, beats, sources});
  if (finalCheck && finalCheck.ok === false) throw new Error(`final script failed contract: ${(finalCheck.errors || []).join("; ")}`);
  // Validate the proposed final markdown against the real package contract without mutating the
  // canonical scripts/ tree. Promotion remains an explicit outer-supervisor action.
  const canonicalDir = path.join(root, "scripts", normalizedEpisode);
  if (fs.existsSync(canonicalDir)) {
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "w22c-script-contract-"));
    const tempDir = path.join(tempRoot, "scripts", normalizedEpisode);
    fs.mkdirSync(path.dirname(tempDir), {recursive: true});
    fs.cpSync(canonicalDir, tempDir, {recursive: true});
    fs.writeFileSync(path.join(tempDir, "script.md"), `${current}\n`);
    const packageCheck = validateScriptPackage({root: tempRoot, episode: normalizedEpisode});
    try { fs.rmSync(tempRoot, {recursive: true, force: true}); } catch { /* disposable validation copy */ }
    if (!packageCheck.ok) throw new Error(`final script failed existing package validator: ${packageCheck.errors.join("; ")}`);
  }
  return {ok: true, episode: normalizedEpisode, scriptMarkdown: current, rounds, roundsUsed: rounds.length, clean: blockingFindings(rounds.at(-1)?.critique || {}).length === 0, finalScriptSha256: hash(current)};
}

function readJson(file, fallback = {}) { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback; }
function arg(args, flag, fallback = "") { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] ?? fallback : fallback; }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  verifyGateIntegrity("script_loop.mjs");
  const args = process.argv.slice(2), episode = String(arg(args, "--episode")).toUpperCase();
  if (!/^EP\d{3}$/.test(episode)) throw new Error("Usage: node build/tools/script_loop.mjs --episode EP### [--out build/drafts/EP###_script_loop.json]");
  const dir = path.join(process.cwd(), "scripts", episode);
  const result = await runScriptLoop({root: process.cwd(), episode, script: fs.readFileSync(path.join(dir, "script.md"), "utf8"), narration: fs.readFileSync(path.join(dir, "narration.txt"), "utf8"), beats: readJson(path.join(dir, "beats.json")), sources: readJson(path.join(dir, "sources.json"))});
  const out = path.resolve(process.cwd(), arg(args, "--out", path.join("build", "drafts", `${episode}_script_loop.json`)));
  fs.mkdirSync(path.dirname(out), {recursive: true});
  fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  console.log(`script_loop: wrote ${path.relative(process.cwd(), out)} (${result.roundsUsed} critique round(s), final=${result.finalScriptSha256})`);
  const packageCheck = validateScriptPackage({root: process.cwd(), episode});
  if (!packageCheck.ok) { console.error(`script_loop: canonical package is not validator-clean:\n- ${packageCheck.errors.join("\n- ")}`); process.exitCode = 1; }
}
