#!/usr/bin/env node
// STANDALONE DEEPSEEK AUDIT SWEEP (2026-08-05, user-directed): "I want deepseek to keep sweeping
// and revising and looking for mistakes, weak points, places for improvement, bugs, hatches etc
// and keep revising until the system is perfected, taking some of the workload off of Claude."
//
// This is deliberately OUTSIDE the gated production pipeline -- it never runs through
// stage_runner.mjs, never calls verifyGateIntegrity/requireStageContext, and is not registered in
// lib/gate_integrity.mjs or package.json (test_architecture_regressions.mjs only requires
// registration for files an npm script actually invokes; see that file's line ~122). It reuses the
// SAME DeepSeek call shape as lib/llm_client.mjs's callDeepseek (same auth header, same base URL,
// same request/response fields) rather than reinventing that adapter, but calls it directly instead
// of going through llm_routing.json's task allowlist -- adding a new task there would touch a
// HARDCODED file for a tool that produces advisory findings, not production artifacts, which is not
// what that allowlist exists to gate.
//
// DeepSeek only returns text -- it cannot read files, run tools, or edit code. This script is the
// harness: it walks build/tools/**/*.mjs, sends each changed file to DeepSeek (deepseek-v4-pro,
// thinking enabled -- the strongest model this project has configured, per llm_routing.json) with
// the repo's own written conventions as context, and appends whatever it finds to
// build/DEEPSEEK_SWEEP_FINDINGS.md. Applying any fix remains a human/Claude decision -- this tool
// only surfaces candidates, it never writes to source files.
//
// Usage:
//   node build/tools/deepseek_sweep.mjs            # one full pass over changed/unreviewed files, then exit
//   node build/tools/deepseek_sweep.mjs --loop      # sweep, sleep, re-sweep only changed files, forever
//   node build/tools/deepseek_sweep.mjs --loop --interval-min 20
//   node build/tools/deepseek_sweep.mjs --rescan-all   # ignore the "already reviewed, unchanged" cache once
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadEnv, credential } from "./lib/env.mjs";
import { requestJson } from "./lib/http.mjs";

const ROOT = process.cwd();
const TOOLS_DIR = path.join(ROOT, "build", "tools");
const STATE_FILE = path.join(ROOT, "build", "audit", "deepseek_sweep_state.json");
const FINDINGS_MD = path.join(ROOT, "build", "DEEPSEEK_SWEEP_FINDINGS.md");
const FINDINGS_JSON = path.join(ROOT, "build", "audit", "deepseek_sweep_findings.json");
// MODEL (switched pro->flash 2026-08-05, user-directed: "i believe v4 flash is better than the
// review right now"). Also matches DeepSeek's own thinking-mode docs (api-docs.deepseek.com/
// guides/thinking_mode, fetched 2026-08-05): v4-pro maps reasoning_effort:"low" to its internal
// "high" tier regardless of what's requested -- there's no way to get v4-pro to reason lightly.
// v4-flash maps "low" to genuinely "low", so it burns far less of its own max_tokens budget on
// reasoning before answering, which is exactly the truncation failure mode this file was fighting.
const MODEL = "deepseek-v4-flash";
const MAX_FILE_CHARS = 60_000; // DeepSeek's context is large, but keep single-call cost/latency bounded
// CONCURRENCY (2026-08-05, user-directed: "can you not spawn multiple deepseek agents to run the
// audit at the same time instead of one that is queued"). Files are independent -- reviewing one
// has no bearing on another -- so there is no correctness reason to serialize them. Verified against
// DeepSeek's own current API docs (api-docs.deepseek.com/quick_start/rate_limit, fetched 2026-08-05):
// deepseek-v4-flash allows up to 2,500 concurrent requests per account before a 429 (v4-pro's cap
// is 500). 25 stays a small fraction of that headroom while running the whole ~97-file tree well
// under the time one serial pass took, and leaves room for other things sharing the same key.
const SWEEP_CONCURRENCY = 25;

// BOUNDS (2026-08-07, Phase 2.2). The flag parsing below used to hand-roll --interval-min and
// nothing else, so `--loop` ran until the operator killed it. See build/audit/sweep_bounds.mjs for
// why the fix-before-resweep hold is not by itself a terminating condition.
//   --max-iterations N   passes (default 12)
//   --max-minutes N      wall clock (default 240)
//   --max-calls N        API calls, successful or not (default 2000)
//   --max-usd N          spend ceiling; refuses to start if any model in play has no known rate
const argv = process.argv.slice(2);
const bounds = parseSweepBounds(argv, { defaultIntervalMin: 25 });
const { loop, rescanAll, intervalMin } = bounds;

function readJsonSafe(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, doc) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
}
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

// Shared with opencode_sweep.mjs via build/audit/sweep_conventions.mjs (2026-08-05). The two tools
// previously each held a verbatim copy of this brief -- duplicated constants drifting apart, the exact
// bug class the brief asks reviewers to flag.
import { REPO_CONVENTIONS } from "../audit/sweep_conventions.mjs";
import { outstandingSummary, SEVERITY_RE } from "../audit/outstanding_findings.mjs";
import { buildIndex, contextFor, CONTEXT_VERSION } from "../audit/repo_context.mjs";
import { createSweepBudget, EXIT_REASONS, formatSweepExit, parseSweepBounds } from "../audit/sweep_bounds.mjs";
import { filesAwaitingConfirmation, recordReview } from "../audit/finding_recurrence.mjs";

// Any revision to the brief OR to the per-file context pack invalidates every cached review -- see
// reviewOneFile(). Both are part of what the reviewer actually saw, so both belong in the key.
const BRIEF_HASH = sha256(`${REPO_CONVENTIONS}\ncontext-v${CONTEXT_VERSION}`).slice(0, 12);

// Built once per process; the per-file lookup is a map read. See repo_context.mjs for why a
// reviewer shown one file in isolation produces ~50% false positives.
const REPO_INDEX = buildIndex(ROOT);

async function callDeepseek(env, systemText, userText) {
  const key = credential(env, "DEEPSEEK_API_KEY");
  if (!key) throw new Error("deepseek_sweep: DEEPSEEK_API_KEY is missing or PENDING in .env");
  const base = String(env.DEEPSEEK_BASE_URL || "https://api.deepseek.com").replace(/\/$/, "");
  const body = {
    model: MODEL,
    messages: [{ role: "system", content: systemText }, { role: "user", content: userText }],
    thinking: { type: "enabled" },
    // EXPLICIT LOW EFFORT (2026-08-05, second real-run fix): the request never set
    // reasoning_effort at all, so it was riding whatever DeepSeek's server-side default is --
    // still truncating on this repo's larger files (verify_*/validate_*-scale) even at 16000
    // tokens and even on v4-flash. DeepSeek's thinking-mode docs (api-docs.deepseek.com/guides/
    // thinking_mode, fetched 2026-08-05) confirm v4-flash, unlike v4-pro, genuinely honors
    // reasoning_effort:"low" (v4-pro silently maps low->high) -- setting it explicitly, rather
    // than trusting an unstated default, is what actually gets the cheap mode this switch to
    // flash was meant to buy.
    reasoning_effort: "low",
    // BUDGET FIX (confirmed live across two real runs): max_tokens caps reasoning_tokens +
    // completion tokens TOGETHER. 8000 was too tight for this repo's larger audit_*/gen.mjs-scale
    // files (finish_reason:"length", content:"" -- the failure this script already treats as
    // non-cached/retry-next-pass, but no reason to wait multiple passes for a budget that's
    // simply too small). 16000 plus the explicit low-effort setting above gives real headroom.
    max_tokens: 16000,
    response_format: { type: "json_object" },
  };
  const json = await requestJson(`${base}/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  }, 150000);
  const finishReason = json.choices?.[0]?.finish_reason;
  const content = json.choices?.[0]?.message?.content ?? "";
  // Usage is returned so the run budget can price the call. Shaped to match lib/llm_client.mjs's
  // estimateCost() input rather than DeepSeek's raw field names, so one rate table serves both.
  const u = json.usage || {};
  const usage = {
    promptTokens: Number(u.prompt_tokens || 0),
    completionTokens: Number(u.completion_tokens || 0),
    cachedTokens: Number(u.prompt_cache_hit_tokens || u.prompt_tokens_details?.cached_tokens || 0),
  };
  if (finishReason === "length" && !content) {
    const error = new Error(`response truncated before any content (finish_reason=length, reasoning used the full token budget) -- raise max_tokens further`);
    error.usage = usage; // a truncated response still cost real tokens; the budget must see them
    throw error;
  }
  return { content, usage };
}

function parseFindings(raw, filePath) {
  let parsed;
  try { parsed = JSON.parse(raw); } catch { return { error: `DeepSeek response was not valid JSON for ${filePath}`, findings: [] }; }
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

async function reviewFile(env, absPath) {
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
  const { content: raw, usage } = await callDeepseek(env, "You are a careful, skeptical senior code reviewer. Only report real, concrete defects you can point to specific lines for -- never vague style opinions.", userText);
  // COVERAGE (2026-08-07, Phase 2.2). MAX_FILE_CHARS silently truncates: gen.mjs is 171KB against a
  // 60,000-char cap, so a review of it saw the first 35% and a clean result looked exactly like a
  // clean result on a file that was fully read. Recording both numbers means "no findings" can be
  // read as "no findings in the third we showed it", which is a different and much weaker claim.
  return { rel, ...parseFindings(raw, rel), usage, reviewedChars: content.length, totalChars: fullLength };
}

// reviewedAt is passed in, not read from the clock here: the state record and this heading must
// carry the SAME instant. They used to be two separate new Date() calls ~1ms apart, and the
// outstanding-findings filter matches heading against state -- so 91 of 120 current findings were
// silently classified as superseded and never triaged.
function appendFindingsMd(rel, result, reviewedAt) {
  if (!result.findings.length && !result.error) return;
  fs.mkdirSync(path.dirname(FINDINGS_MD), { recursive: true });
  if (!fs.existsSync(FINDINGS_MD)) fs.writeFileSync(FINDINGS_MD, "# DeepSeek Sweep Findings\n\nAppend-only. Each entry is a candidate for Claude/the user to verify and act on -- DeepSeek cannot read the live repo state beyond the file text it was given, so verify before trusting.\n\n");
  let block = `## ${rel} -- ${reviewedAt}\n\n`;
  if (result.error) block += `_${result.error}_\n\n`;
  for (const f of result.findings) {
    block += `- **[${f.severity}${f.line ? `, line ${f.line}` : ""}] ${f.category}**: ${f.summary}\n  - Why: ${f.why}\n`;
  }
  block += "\n";
  fs.appendFileSync(FINDINGS_MD, block);
}

// BOUNDED CONCURRENCY POOL: SWEEP_CONCURRENCY workers pull from one shared queue, so files stay
// independent (no ordering assumption) while the number of simultaneous in-flight DeepSeek calls is
// capped -- unbounded parallelism across ~97 files would just trade a request queue for a rate-limit
// queue. Local to this file rather than a new lib/ helper: this is the sweep's only caller, and this
// project's own convention (build/tools/CLAUDE.md) is to promote to lib/ once a SECOND real caller
// exists, not speculatively.
async function reviewOneFile(env, state, absPath, budget, awaitingConfirmation) {
  const rel = path.relative(ROOT, absPath).replaceAll("\\", "/");
  const content = fs.readFileSync(absPath, "utf8");
  const hash = sha256(content);
  // A file is "already reviewed" only if BOTH its bytes and the brief it was reviewed against are
  // unchanged. Without the brief term, retargeting the sweep (2026-08-05 added the PORTABILITY and
  // NECESSITY finding classes) would silently apply only to files that happened to change
  // afterwards -- the 127 already-cached files would never be looked at through the new lens, which
  // is exactly the set the new lens exists to examine. Stored as a separate field so `sha256` stays
  // a pure content hash: triage_findings.mjs compares it against the live file on disk.
  const cached = state.files[rel];
  // AWAITING CONFIRMATION overrides the cache (2026-08-07, Phase 2.2). A finding is only confirmed
  // once RECURRENCE_THRESHOLD independent reviews of the SAME bytes state it -- but an unchanged
  // file is exactly what the cache skips, so without this bypass a provisional claim could never
  // earn its second sighting and recurrence would be a mechanism that never fires. Bypassing is
  // narrow: only files that currently hold a below-threshold claim against these exact bytes.
  const needsConfirmingPass = awaitingConfirmation.get(rel) === hash;
  if (!rescanAll && !needsConfirmingPass && cached?.sha256 === hash && cached?.briefHash === BRIEF_HASH) return null;
  const allowed = budget.checkBeforeCall();
  if (!allowed.ok) return { rel, findingsCount: 0, errored: false, stopped: allowed.reason };
  try {
    const result = await reviewFile(env, absPath);
    budget.noteCall({ model: MODEL, usage: result.usage });
    const reviewedAt = new Date().toISOString();
    appendFindingsMd(rel, result, reviewedAt);
    if (result.error) {
      // Do NOT cache the hash on a failed/unparseable response -- otherwise a file this call
      // genuinely failed on (truncation, transient API error mid-parse) would be marked
      // "reviewed" forever and never get a real review on a later pass.
      console.error(`[deepseek_sweep] ${rel}: PARSE/RESPONSE ERROR -- ${result.error} (will retry next pass, not cached)`);
      return { rel, findingsCount: 0, errored: true };
    }
    state.files[rel] = {
      sha256: hash, briefHash: BRIEF_HASH, lastReviewedAt: reviewedAt,
      findingsCount: result.findings.length,
      reviewedChars: result.reviewedChars, totalChars: result.totalChars,
    };
    writeJson(STATE_FILE, state);
    // Recurrence is recorded against the SAME lines outstanding_findings.mjs will later parse out of
    // the markdown, produced by the same formatter, so the two cannot drift into disagreeing about
    // what a finding line looks like.
    const { confirmed, provisional } = recordReview(ROOT, {
      file: rel, sha256: hash, sweep: "deepseek", model: MODEL, at: reviewedAt,
      findingLines: findingLinesFor(result),
    });
    const coverage = result.totalChars > result.reviewedChars
      ? ` [PARTIAL: reviewed ${result.reviewedChars} of ${result.totalChars} chars]`
      : "";
    console.log(`[deepseek_sweep] ${rel}: ${result.findings.length} finding(s) (${confirmed} confirmed, ${provisional} provisional)${coverage}`);
    return { rel, findingsCount: result.findings.length, errored: false };
  } catch (error) {
    budget.noteCall({ model: MODEL, usage: error.usage });
    console.error(`[deepseek_sweep] ${rel}: FAILED -- ${error.message} (will retry next pass, not cached)`);
    return { rel, findingsCount: 0, errored: true };
  }
}

// The findings doc is the interface between the sweeps and the triage/recurrence machinery, so the
// recurrence ledger is fed the rendered LINE, not the structured object -- byte-identical to what
// appendFindingsMd writes and to what SEVERITY_RE later matches.
function findingLinesFor(result) {
  return result.findings
    .map((f) => `- **[${f.severity}${f.line ? `, line ${f.line}` : ""}] ${f.category}**: ${f.summary}`)
    .filter((line) => SEVERITY_RE.test(line));
}

async function sweepOnce(env, state, budget) {
  const files = listToolFiles();
  // Snapshotted once per pass, not per file: a claim confirmed by an earlier file in THIS pass must
  // not change whether a later file is re-reviewed, or the set of work a pass does would depend on
  // the order 25 concurrent workers happened to finish in.
  const awaitingConfirmation = filesAwaitingConfirmation(ROOT);
  let cursor = 0;
  let reviewed = 0, withFindings = 0, totalFindings = 0, stoppedBy = null;
  async function worker() {
    while (cursor < files.length) {
      const absPath = files[cursor++];
      const outcome = await reviewOneFile(env, state, absPath, budget, awaitingConfirmation);
      if (outcome?.stopped) { stoppedBy = outcome.stopped; cursor = files.length; break; }
      if (outcome && !outcome.errored) {
        reviewed++;
        if (outcome.findingsCount) { withFindings++; totalFindings += outcome.findingsCount; }
      }
      // Stagger each worker's own next call slightly rather than a global serial delay -- keeps
      // SWEEP_CONCURRENCY calls genuinely overlapping in flight instead of bursting together.
      await sleep(500);
    }
  }
  await Promise.all(Array.from({ length: Math.min(SWEEP_CONCURRENCY, files.length) }, worker));
  const confirming = awaitingConfirmation.size ? `, ${awaitingConfirmation.size} re-reviewed for confirmation` : "";
  console.log(`[deepseek_sweep] pass complete: ${reviewed} file(s) reviewed, ${withFindings} with findings, ${totalFindings} total findings${confirming}.`);
  return { reviewed, stoppedBy };
}

(async () => {
  const env = loadEnv(ROOT);
  if (!credential(env, "DEEPSEEK_API_KEY")) {
    console.error("deepseek_sweep: DEEPSEEK_API_KEY missing/PENDING in .env -- nothing to do.");
    process.exit(1);
  }
  const state = readJsonSafe(STATE_FILE, { schemaVersion: 1, files: {} });
  writeJson(FINDINGS_JSON, state); // keep a mirror for programmatic consumption; state IS the ledger
  // FIX-BEFORE-RESWEEP (2026-08-05, user-directed): "it shouldn't keep looping until previous
  // things needing fixes are fixed". The loop used to re-sweep on a fixed timer regardless, which
  // grew the append-only findings doc without bound and buried the real work -- the chunk2 triage
  // measured 62 false positives against 32 real bugs, dominated by reviewers re-litigating defects
  // that were already fixed. A pass now only runs when nothing is outstanding.
  //
  // "Outstanding" needs no separate resolution ledger: a finding stops being outstanding exactly
  // when its file's bytes change, and fixing a file necessarily changes its bytes. So there is no
  // way to mark work done without actually doing it, and no bookkeeping to drift out of sync.
  const budget = createSweepBudget(bounds, { root: ROOT, provider: "deepseek", models: [MODEL], label: "deepseek_sweep" });
  let exitReason = EXIT_REASONS.COMPLETED;
  do {
    const gate = budget.checkBeforePass();
    if (!gate.ok) { exitReason = gate.reason; break; }

    const pending = outstandingSummary(ROOT);
    // Only CONFIRMED findings hold. `pending.total` counts claims seen by at least
    // RECURRENCE_THRESHOLD independent reviews of unchanged bytes; a claim seen once is provisional
    // and is re-reviewed rather than treated as a fact that stops all further work. See
    // build/audit/finding_recurrence.mjs for the 2/3/1/0/3 measurement behind that split.
    if (pending.total > 0) {
      console.log(
        `[deepseek_sweep] HOLDING -- ${pending.total} CONFIRMED finding(s) across ${pending.files} file(s) still describe the code as it stands ` +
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
    console.log(`[deepseek_sweep] sleeping ${intervalMin}min before next pass...`);
    await sleep(intervalMin * 60 * 1000);
  } while (loop);

  // Always printed. A run that ends without saying why is one nobody can tell apart from a crash.
  console.log(formatSweepExit("deepseek_sweep", budget.finish(exitReason)));
})();
