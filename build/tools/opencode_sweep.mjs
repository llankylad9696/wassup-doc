#!/usr/bin/env node
// SECOND-OPINION AUDIT SWEEP VIA OPENCODE GO (2026-08-05, user-directed): a genuinely different
// model family reviewing the same files catches different bugs than DeepSeek does -- this is a
// parallel, independent lane, not a DeepSeek replacement or fallback.
//
// IMPORTANT, confirmed live against the user's real OpenCode Go key: asking `deepseek-v4-flash`
// on OpenCode Go to self-report its identity returned "Claude 3.5 Sonnet", corroborating an open
// GitHub issue that the same model id serves a mislabeled/wrong DeepSeek version. Do NOT add any
// "deepseek-*" model id here -- this file deliberately only uses model families with no such
// mislabeling report (Kimi, GLM, Qwen, MiniMax), so a finding attributed to "Kimi K3" is actually
// reviewed by something in that family, not a silently substituted model.
//
// Same non-gated, unregistered posture as deepseek_sweep.mjs (see that file's header for why):
// standalone, run directly with node, never through stage_runner.mjs, never registered in
// lib/gate_integrity.mjs. Findings are advisory only -- DeepSeek/OpenCode/Claude, whoever raised
// it, a human or Claude verifies against real source before anything gets fixed.
//
// RE-TEST 2026-08-05 (user-directed "try glm 5.2 again before just writing it off"): the original
// "empty content" rejection was a parsing bug, not a model failure. glm-5.2 puts its actual answer
// in choices[0].message.reasoning_content instead of .content when response_format is
// json_object -- `content` really is "", but the JSON is right there in reasoning_content. Fixed
// in callOpenCode() below (fall back to reasoning_content when content is empty) and glm-5.2 is
// back in the pool. minimax-m3 (raw <think> leakage) and grok-4.5 (503 on this account) are still
// excluded pending their own re-verification.
//
// QUOTA NOTE (user-directed): this OpenCode Go key is shared with the user's Codex instance, so
// this sweep must not hog it. Default to the cheap/plentiful models; reserve the flagship
// (kimi-k3, qwen3.8-max -- the two with real August-2026 benchmark evidence, see below) for
// HARDCODED-tier files only, which are a small minority of the tree.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadEnv, credential } from "./lib/env.mjs";
import { requestJson } from "./lib/http.mjs";
import { GATE_FILES_HARDCODED } from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
const TOOLS_DIR = path.join(ROOT, "build", "tools");
const STATE_FILE = path.join(ROOT, "build", "audit", "opencode_sweep_state.json");
const FINDINGS_MD = path.join(ROOT, "build", "OPENCODE_SWEEP_FINDINGS.md");
const BASE_URL = "https://opencode.ai/zen/go/v1/chat/completions";
// TIERED MODEL SELECTION (2026-08-05, user-directed: "intelligently choose the correct models
// depending on the task ... certain steps need higher intelligence than others"). Reuses this
// project's OWN existing criticality signal -- lib/gate_integrity.mjs's HARDCODED/AUTO split --
// rather than inventing a second classification scheme: a HARDCODED file is, by this repo's own
// definition, a judge/orchestrator/gate whose correctness the whole pipeline depends on (see that
// file's header), so it gets the strongest verified-working model. An AUTO file is a producer/
// adapter that self-repins -- lower blast radius, gets the faster/cheaper pool.
// All models below smoke-tested live on this account 2026-08-05 with a real file +
// response_format:"json_object" and confirmed clean, parseable JSON (glm-5.2 via the
// reasoning_content fallback, see header note). Still rejected: minimax-m3 (leaks raw <think>
// tags into content, corrupting JSON parsing), grok-4.5 (503 Endpoint unavailable on this account
// at test time). Don't add either back without re-verifying live first.
//
// Tiering is benchmark-backed (real August-2026 numbers, gathered live, not guessed from model
// name/size): Kimi K3 (Artificial Analysis Intelligence Index ~57, ahead of Claude Opus 4.8) and
// Qwen 3.8-Max (SWE-bench Pro 67.7) are the two verified-strong models -- reserved for HARDCODED
// files only, both to match "higher-stakes work gets higher intelligence" and to conserve the
// Codex-shared quota. mimo-v2.5, qwen3.7-max, and glm-5.2 have no published benchmark edge over
// each other, so they round-robin as the cheap default pool for the AUTO-tier majority of files.
const HIGH_STAKES_POOL = ["kimi-k3", "qwen3.8-max"];
const NORMAL_MODEL_POOL = ["mimo-v2.5", "qwen3.7-max", "glm-5.2"];
const HARDCODED_SET = new Set(GATE_FILES_HARDCODED);
function modelForFile(rel, roundRobinIndex) {
  return HARDCODED_SET.has(rel)
    ? HIGH_STAKES_POOL[roundRobinIndex % HIGH_STAKES_POOL.length]
    : NORMAL_MODEL_POOL[roundRobinIndex % NORMAL_MODEL_POOL.length];
}
const MAX_FILE_CHARS = 60_000;
// CONCURRENCY: no serialization anywhere in this tool by design (user-directed: "parallelise it
// don't stick things in queue where possible"). Trimmed from 20 (user-directed 2026-08-05: this
// key's Go-plan quota is shared with the Codex instance, so leave it headroom rather than racing
// to burn it) -- still fully parallel, just a smaller simultaneous slice.
const SWEEP_CONCURRENCY = 12;

// BOUNDS (2026-08-07, Phase 2.2) -- identical contract to deepseek_sweep.mjs; see
// build/audit/sweep_bounds.mjs. Note --max-usd will REFUSE to start here: none of this pool's
// models has a known rate in build/config/provider_capabilities.json, and a cost ceiling that
// cannot be evaluated must fail rather than silently never fire. Bound this sweep with
// --max-calls/--max-minutes instead until those rates are entered.
const argv = process.argv.slice(2);
const bounds = parseSweepBounds(argv, { defaultIntervalMin: 25 });
const { loop, rescanAll, intervalMin } = bounds;

function readJsonSafe(file, fallback) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; } }
function writeJson(file, doc) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`); }
function sha256(text) { return crypto.createHash("sha256").update(text).digest("hex"); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

function listToolFiles() {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".mjs")) out.push(full);
    }
  };
  walk(TOOLS_DIR);
  return out.sort();
}

// Shared with deepseek_sweep.mjs via build/audit/sweep_conventions.mjs (2026-08-05). Previously each
// tool held its own verbatim copy "kept in sync deliberately"; they had already drifted, and keeping
// two independent reviewers honest requires them to receive an IDENTICAL brief, not a similar one.
import { REPO_CONVENTIONS } from "../audit/sweep_conventions.mjs";
import { outstandingSummary, SEVERITY_RE } from "../audit/outstanding_findings.mjs";
import { buildIndex, contextFor, CONTEXT_VERSION } from "../audit/repo_context.mjs";
import { createSweepBudget, EXIT_REASONS, formatSweepExit, parseSweepBounds } from "../audit/sweep_bounds.mjs";
import { filesAwaitingConfirmation, recordReview } from "../audit/finding_recurrence.mjs";

// Brief AND per-file context pack both feed the cache key -- both are part of what was reviewed.
const BRIEF_HASH = sha256(`${REPO_CONVENTIONS}\ncontext-v${CONTEXT_VERSION}`).slice(0, 12);

// Built once per process; see repo_context.mjs for the measured cost of reviewing in isolation.
const REPO_INDEX = buildIndex(ROOT);

async function callOpenCode(env, model, systemText, userText) {
  const key = credential(env, "OPENCODE_API_KEY");
  if (!key) throw new Error("opencode_sweep: OPENCODE_API_KEY is missing or PENDING in .env");
  const body = {
    model,
    messages: [{ role: "system", content: systemText }, { role: "user", content: userText }],
    max_tokens: 16000,
    reasoning_effort: "low",
    response_format: { type: "json_object" },
  };
  const json = await requestJson(BASE_URL, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }, 150000);
  const finishReason = json.choices?.[0]?.finish_reason;
  const message = json.choices?.[0]?.message ?? {};
  // glm-5.2 (confirmed live 2026-08-05): puts its actual JSON answer in reasoning_content and
  // leaves content empty, even with response_format:"json_object". Prefer content when non-empty
  // (the documented field for every other model in the pool), fall back to reasoning_content only
  // when content is genuinely blank.
  const content = message.content || message.reasoning_content || "";
  if (finishReason === "length" && !content) throw new Error(`response truncated before any content (finish_reason=length)`);
  return content;
}
// NOTE: no usage is threaded out of callOpenCode. That is deliberate rather than an omission --
// none of this pool's models has a rate in provider_capabilities.json, so a usage figure could not
// be priced anyway, and createSweepBudget already refuses --max-usd for exactly that reason. Calls
// are still counted (--max-calls) and reported as unpriced, which is the honest description.

function parseFindings(raw, filePath) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { error: `response was not valid JSON for ${filePath}`, findings: [] }; }
  const findings = Array.isArray(parsed.findings) ? parsed.findings : [];
  return {
    findings: findings.filter((f) => f && typeof f === "object" && f.summary).map((f) => ({
      severity: ["high", "medium", "low"].includes(f.severity) ? f.severity : "medium",
      category: String(f.category || "unspecified").slice(0, 60),
      line: Number.isFinite(Number(f.line)) ? Number(f.line) : null,
      summary: String(f.summary || "").slice(0, 400),
      why: String(f.why || f.rationale || "").slice(0, 600),
    })),
  };
}

async function reviewFile(env, model, absPath) {
  const rel = path.relative(ROOT, absPath).replaceAll("\\", "/");
  let content = fs.readFileSync(absPath, "utf8");
  const fullLength = content.length;
  const truncated = fullLength > MAX_FILE_CHARS;
  if (truncated) content = content.slice(0, MAX_FILE_CHARS);
  const userText = `File: ${rel}${truncated ? " (truncated to first " + MAX_FILE_CHARS + " chars)" : ""}

${REPO_CONVENTIONS}

WHAT THIS FILE IS CONNECTED TO (authoritative -- read this before deciding anything is missing,
duplicated, unreachable, or bypassable; you are seeing one file out of ~130 and the guarantee you
are about to say is absent is often enforced by one of the modules named here):
${contextFor(REPO_INDEX, rel)}

Review this file. Reply with ONLY a JSON object, no prose outside it:
{"findings": [{"severity": "high"|"medium"|"low", "category": "<short label>", "line": <number or null>, "summary": "<the specific defect, one or two sentences>", "why": "<concrete failure scenario: what input/state triggers it and what goes wrong>"}]}
If you find nothing genuinely worth flagging under the rules above, reply {"findings": []}.

\`\`\`javascript
${content}
\`\`\``;
  const raw = await callOpenCode(env, model, "You are a careful, skeptical senior code reviewer. Only report real, concrete defects you can point to specific lines for -- never vague style opinions.", userText);
  // Coverage, same rationale as deepseek_sweep.mjs: a clean review of a truncated file must not be
  // reportable as a clean review of the file.
  return { rel, model, ...parseFindings(raw, rel), reviewedChars: content.length, totalChars: fullLength };
}

// reviewedAt is passed in so this heading and the state record carry the SAME instant -- see the
// matching comment in deepseek_sweep.mjs.
function appendFindingsMd(rel, result, reviewedAt) {
  if (!result.findings.length && !result.error) return;
  fs.mkdirSync(path.dirname(FINDINGS_MD), { recursive: true });
  if (!fs.existsSync(FINDINGS_MD)) fs.writeFileSync(FINDINGS_MD, "# OpenCode Go Sweep Findings\n\nSecond-opinion lane, independent model family from the DeepSeek sweep (see build/DEEPSEEK_SWEEP_FINDINGS.md). Append-only, advisory -- verify against real source before acting.\n\n");
  let block = `## ${rel} (reviewed by ${result.model}) -- ${reviewedAt}\n\n`;
  if (result.error) block += `_${result.error}_\n\n`;
  for (const f of result.findings) {
    block += `- **[${f.severity}${f.line ? `, line ${f.line}` : ""}] ${f.category}**: ${f.summary}\n  - Why: ${f.why}\n`;
  }
  block += "\n";
  fs.appendFileSync(FINDINGS_MD, block);
}

async function reviewOneFile(env, state, absPath, modelForIndex, budget, awaitingConfirmation) {
  const rel = path.relative(ROOT, absPath).replaceAll("\\", "/");
  const content = fs.readFileSync(absPath, "utf8");
  const hash = sha256(content);
  // Reviewed means: same bytes AND same brief. Retargeting the sweep (2026-08-05: PORTABILITY and
  // NECESSITY finding classes) must re-open every already-cached file, since those are precisely the
  // ones the old brief looked past. `sha256` stays a pure content hash for triage_findings.mjs.
  const cached = state.files[rel];
  // See deepseek_sweep.mjs: a provisional claim needs a second independent sighting of the SAME
  // bytes, which the cache would otherwise make impossible. Cross-sweep confirmation matters most
  // here -- this lane is a different model family, so its agreement is the strongest signal the
  // recurrence ledger can receive.
  const needsConfirmingPass = awaitingConfirmation.get(rel) === hash;
  if (!rescanAll && !needsConfirmingPass && cached?.sha256 === hash && cached?.briefHash === BRIEF_HASH) return null;
  const allowed = budget.checkBeforeCall();
  if (!allowed.ok) return { rel, findingsCount: 0, errored: false, stopped: allowed.reason };
  try {
    const result = await reviewFile(env, modelForIndex, absPath);
    budget.noteCall({ model: modelForIndex });
    const reviewedAt = new Date().toISOString();
    appendFindingsMd(rel, result, reviewedAt);
    if (result.error) {
      console.error(`[opencode_sweep] ${rel} (${modelForIndex}): ERROR -- ${result.error} (will retry next pass, not cached)`);
      return { rel, findingsCount: 0, errored: true };
    }
    state.files[rel] = {
      sha256: hash, briefHash: BRIEF_HASH, model: modelForIndex, lastReviewedAt: reviewedAt,
      findingsCount: result.findings.length,
      reviewedChars: result.reviewedChars, totalChars: result.totalChars,
    };
    writeJson(STATE_FILE, state);
    const { confirmed, provisional } = recordReview(ROOT, {
      file: rel, sha256: hash, sweep: "opencode", model: modelForIndex, at: reviewedAt,
      findingLines: findingLinesFor(result),
    });
    const coverage = result.totalChars > result.reviewedChars
      ? ` [PARTIAL: reviewed ${result.reviewedChars} of ${result.totalChars} chars]`
      : "";
    console.log(`[opencode_sweep] ${rel} (${modelForIndex}): ${result.findings.length} finding(s) (${confirmed} confirmed, ${provisional} provisional)${coverage}`);
    return { rel, findingsCount: result.findings.length, errored: false };
  } catch (error) {
    budget.noteCall({ model: modelForIndex });
    console.error(`[opencode_sweep] ${rel} (${modelForIndex}): FAILED -- ${error.message} (will retry next pass, not cached)`);
    return { rel, findingsCount: 0, errored: true };
  }
}

// Must render the finding line byte-identically to appendFindingsMd above, so the recurrence ledger
// and the markdown parser in outstanding_findings.mjs are matching the same text.
function findingLinesFor(result) {
  return result.findings
    .map((f) => `- **[${f.severity}${f.line ? `, line ${f.line}` : ""}] ${f.category}**: ${f.summary}`)
    .filter((line) => SEVERITY_RE.test(line));
}

async function sweepOnce(env, state, budget) {
  const files = listToolFiles();
  // Snapshotted once per pass -- see deepseek_sweep.mjs for why this must not be re-read per file.
  const awaitingConfirmation = filesAwaitingConfirmation(ROOT);
  let cursor = 0;
  let reviewed = 0, withFindings = 0, totalFindings = 0, stoppedBy = null;
  async function worker() {
    while (cursor < files.length) {
      const index = cursor++;
      const absPath = files[index];
      const rel = path.relative(ROOT, absPath).replaceAll("\\", "/");
      const model = modelForFile(rel, index); // HARDCODED files get the strongest verified model
      const outcome = await reviewOneFile(env, state, absPath, model, budget, awaitingConfirmation);
      if (outcome?.stopped) { stoppedBy = outcome.stopped; cursor = files.length; break; }
      if (outcome) {
        reviewed++;
        if (outcome.findingsCount) { withFindings++; totalFindings += outcome.findingsCount; }
      }
      await sleep(300);
    }
  }
  await Promise.all(Array.from({ length: Math.min(SWEEP_CONCURRENCY, files.length) }, worker));
  const confirming = awaitingConfirmation.size ? `, ${awaitingConfirmation.size} re-reviewed for confirmation` : "";
  console.log(`[opencode_sweep] pass complete: ${reviewed} file(s) reviewed, ${withFindings} with findings, ${totalFindings} total findings${confirming}.`);
  return { reviewed, stoppedBy };
}

(async () => {
  const env = loadEnv(ROOT);
  if (!credential(env, "OPENCODE_API_KEY")) {
    console.error("opencode_sweep: OPENCODE_API_KEY missing/PENDING in .env -- nothing to do.");
    process.exit(1);
  }
  const state = readJsonSafe(STATE_FILE, { schemaVersion: 1, files: {} });
  // FIX-BEFORE-RESWEEP -- same contract as deepseek_sweep.mjs, and deliberately reading the SAME
  // shared ledger: both sweeps hold while EITHER has outstanding findings. A second opinion that
  // keeps piling on while the first one's findings are unfixed is noise, not a second opinion.
  const budget = createSweepBudget(bounds, {
    root: ROOT, provider: "opencode",
    models: [...HIGH_STAKES_POOL, ...NORMAL_MODEL_POOL], label: "opencode_sweep",
  });
  let exitReason = EXIT_REASONS.COMPLETED;
  do {
    const gate = budget.checkBeforePass();
    if (!gate.ok) { exitReason = gate.reason; break; }

    const pending = outstandingSummary(ROOT);
    if (pending.total > 0) {
      console.log(
        `[opencode_sweep] HOLDING -- ${pending.total} CONFIRMED finding(s) across ${pending.files} file(s) still describe the code as it stands ` +
        `(deepseek ${pending.bySweep.deepseek?.current ?? 0}, opencode ${pending.bySweep.opencode?.current ?? 0}; ` +
        `plus ${pending.provisionalTotal} provisional awaiting a ${pending.recurrenceThreshold}nd sighting). ` +
        `Not sweeping again until they are fixed. Review: node build/tools/triage_findings.mjs`
      );
      if (!loop) { exitReason = EXIT_REASONS.OUTSTANDING_FINDINGS; break; }
      await sleep(intervalMin * 60 * 1000);
      continue;
    }

    budget.notePass();
    const { reviewed, stoppedBy } = await sweepOnce(env, state, budget);
    if (stoppedBy) { exitReason = stoppedBy; break; }
    if (!loop) { exitReason = reviewed ? EXIT_REASONS.COMPLETED : EXIT_REASONS.NO_WORK; break; }
    console.log(`[opencode_sweep] sleeping ${intervalMin}min before next pass...`);
    await sleep(intervalMin * 60 * 1000);
  } while (loop);

  console.log(formatSweepExit("opencode_sweep", budget.finish(exitReason)));
})();
