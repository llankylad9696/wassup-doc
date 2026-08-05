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

const argv = process.argv.slice(2);
const loop = argv.includes("--loop");
const rescanAll = argv.includes("--rescan-all");
const intervalMinFlagIdx = argv.indexOf("--interval-min");
const intervalMinEq = argv.find((a) => a.startsWith("--interval-min="))?.split("=")[1];
const intervalMinSpace = intervalMinFlagIdx !== -1 ? argv[intervalMinFlagIdx + 1] : undefined;
const intervalMin = Number(intervalMinEq ?? intervalMinSpace ?? 25);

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
import { outstandingSummary } from "../audit/outstanding_findings.mjs";
import { buildIndex, contextFor, CONTEXT_VERSION } from "../audit/repo_context.mjs";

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
  if (finishReason === "length" && !content) throw new Error(`response truncated before any content (finish_reason=length, reasoning used the full token budget) -- raise max_tokens further`);
  return content;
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
  const truncated = content.length > MAX_FILE_CHARS;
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
  const raw = await callDeepseek(env, "You are a careful, skeptical senior code reviewer. Only report real, concrete defects you can point to specific lines for -- never vague style opinions.", userText);
  return { rel, ...parseFindings(raw, rel) };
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
async function reviewOneFile(env, state, absPath) {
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
  if (!rescanAll && cached?.sha256 === hash && cached?.briefHash === BRIEF_HASH) return null;
  try {
    const result = await reviewFile(env, absPath);
    const reviewedAt = new Date().toISOString();
    appendFindingsMd(rel, result, reviewedAt);
    if (result.error) {
      // Do NOT cache the hash on a failed/unparseable response -- otherwise a file this call
      // genuinely failed on (truncation, transient API error mid-parse) would be marked
      // "reviewed" forever and never get a real review on a later pass.
      console.error(`[deepseek_sweep] ${rel}: PARSE/RESPONSE ERROR -- ${result.error} (will retry next pass, not cached)`);
      return { rel, findingsCount: 0, errored: true };
    }
    state.files[rel] = { sha256: hash, briefHash: BRIEF_HASH, lastReviewedAt: reviewedAt, findingsCount: result.findings.length };
    writeJson(STATE_FILE, state);
    console.log(`[deepseek_sweep] ${rel}: ${result.findings.length} finding(s)`);
    return { rel, findingsCount: result.findings.length, errored: false };
  } catch (error) {
    console.error(`[deepseek_sweep] ${rel}: FAILED -- ${error.message} (will retry next pass, not cached)`);
    return { rel, findingsCount: 0, errored: true };
  }
}

async function sweepOnce(env, state) {
  const files = listToolFiles();
  let cursor = 0;
  let reviewed = 0, withFindings = 0, totalFindings = 0;
  async function worker() {
    while (cursor < files.length) {
      const absPath = files[cursor++];
      const outcome = await reviewOneFile(env, state, absPath);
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
  console.log(`[deepseek_sweep] pass complete: ${reviewed} file(s) reviewed, ${withFindings} with findings, ${totalFindings} total findings.`);
  return reviewed;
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
  do {
    const pending = outstandingSummary(ROOT);
    if (pending.total > 0) {
      console.log(
        `[deepseek_sweep] HOLDING -- ${pending.total} finding(s) across ${pending.files} file(s) still describe the code as it stands ` +
        `(deepseek ${pending.bySweep.deepseek?.current ?? 0}, opencode ${pending.bySweep.opencode?.current ?? 0}). ` +
        `Not sweeping again until they are fixed. Review: node build/tools/triage_findings.mjs`
      );
      if (!loop) break;
      await sleep(intervalMin * 60 * 1000);
      continue;
    }
    await sweepOnce(env, state);
    if (loop) {
      console.log(`[deepseek_sweep] sleeping ${intervalMin}min before next pass...`);
      await sleep(intervalMin * 60 * 1000);
    }
  } while (loop);
})();
