#!/usr/bin/env node
// PRODUCTION MODE DECLARATION (2026-07-13 dual-agent workflow) — THE FIRST USER-FACING STOP.
// Every episode starts by ASKING THE USER which agent mode this production runs in; the answer
// is recorded here and hard-gated by pipeline.contract.mjs step "mode" + guard_snap.mjs +
// briefing.mjs. No mode file, no pipeline — this is an artifact gate, not agent discipline.
//
// Modes:
//   claude-only  — Claude Code runs the pipeline; NanoBanana image prompts are handed to the
//                  user at STOP #1 (user generates images externally).
//   codex-only   — OpenAI Codex CLI runs the pipeline; GPT Image 2.0 generates the images
//                  directly from the same prompts file (STOP #1 becomes machine-internal),
//                  ALL verification gates (rgba/cutout/Gate 2C/scorecard) apply unchanged.
//   claude+codex — either agent may run any step (cross-agent resume via PIPELINE_STATE.md);
//                  image generation via Codex GPT Image 2.0, same gates.
//
// Usage:
//   node build/tools/production_mode.mjs <mode> --episode EPxxx
//   node build/tools/production_mode.mjs <mode> --episode EPxxx --switch --reason "<substantive>"
//     (--switch is the ONLY legitimate way to change mode mid-episode; it records switchedFrom
//      and the reason, and the invocation ledger keeps the audit trail. Hand-editing the JSON
//      mid-episode is detected by pipeline.contract.mjs's declaredAt-vs-first-artifact check.)
import fs from "node:fs";
import path from "node:path";
import { autoLogInvocation, logInvocation } from "./lib/invocation_log.mjs";
import { pinGateManifest } from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
autoLogInvocation("production_mode.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const MODES = ["claude-only", "codex-only", "claude+codex"];
const mode = argv.find(a => MODES.includes(a));
const episode = (get("--episode", "") || "").toUpperCase();
const P = path.join(ROOT, "build", "production_mode.json");

// GATE RE-APPROVAL (2026-07-14 gate-integrity doctrine): the ONLY path that re-pins the gate
// baseline after a gate-code change. USER-ONLY by doctrine — an agent invoking this is a hard
// conduct violation (PRODUCTION_MASTER gate-integrity §). It is deliberately LOUD: the ledger
// records PRODUCTION_AGENT attribution and the reason, and the user reviews the ledger.
if (argv.includes("--reapprove-gates")) {
  const reason = String(get("--reason", "")).trim();
  if (reason.length < 20) {
    console.error(`REFUSED: --reapprove-gates requires --reason "<substantive, >=20 chars, citing the defect that motivated the gate change>"`);
    process.exit(1);
  }
  const agent = process.env.PRODUCTION_AGENT || "claude";
  if (agent !== "user") {
    console.error(`REFUSED: gate re-approval is user-only and requires PRODUCTION_AGENT=user (received "${agent}"). Agents may diagnose and propose gate changes but cannot re-pin their own edits.`);
    logInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 1,
      outputSummary: `REFUSED non-user gate re-approval attempt by agent-env "${agent}" — reason: ${reason}` });
    process.exit(1);
  }
  const doc = pinGateManifest({ reason, reapprove: true });
  logInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 0,
    outputSummary: `GATE BASELINE RE-PINNED by agent-env "${agent}" — reason: ${reason}` });
  console.log(`✔ gate baseline re-pinned (${Object.keys(doc.files).length} files) at ${doc.pinnedAt}`);
  console.log(`  attribution: PRODUCTION_AGENT="${agent}" — logged to build/tool_invocation_log.json.`);
  if (agent !== "user") console.error(`  ⚠ LOUD NOTICE: this re-approval was NOT run with PRODUCTION_AGENT=user. If an agent ran this on its own initiative, that is a hard conduct violation — review the ledger and the gate diff NOW.`);
  process.exit(0);
}

if (argv.includes("--show") || (!mode && !argv.length)) {
  if (fs.existsSync(P)) { console.log(fs.readFileSync(P, "utf8")); process.exit(0); }
  console.error("no build/production_mode.json — declare with: npm run mode -- <claude-only|codex-only|claude+codex> --episode EPxxx");
  process.exit(1);
}
if (!mode) { console.error(`usage: production_mode.mjs <${MODES.join("|")}> --episode EPxxx [--switch --reason "..."]`); process.exit(2); }
if (!/^EP\d{3}$/.test(episode)) { console.error(`--episode EPxxx required (got "${episode}")`); process.exit(2); }

const prior = fs.existsSync(P) ? JSON.parse(fs.readFileSync(P, "utf8")) : null;
const doc = { mode, episode, declaredAt: new Date().toISOString(), agent: process.env.PRODUCTION_AGENT || "claude" };

if (prior && prior.episode === episode && prior.mode !== mode) {
  // mid-episode mode switch — only via --switch with a substantive reason (no escape hatches)
  if (!argv.includes("--switch")) {
    console.error(`REFUSED: mode for ${episode} already declared as "${prior.mode}" — a mid-episode switch requires --switch --reason "<substantive>" (logged to the invocation ledger)`);
    process.exit(1);
  }
  const reason = String(get("--reason", "")).trim();
  const FILLER = ["ok", "test", "because", "needed", "switch", "change", "n/a", "-"];
  if (reason.length < 20 || FILLER.includes(reason.toLowerCase())) {
    console.error(`REFUSED: --reason "${reason}" is missing or not substantive (>=20 chars, explain WHY the mode must change mid-episode, e.g. "Claude quota exhausted mid-assembly, continuing in Codex")`);
    process.exit(1);
  }
  doc.switchedFrom = prior.mode;
  doc.switchReason = reason;
  doc.switchedAt = doc.declaredAt;
  doc.originalDeclaredAt = prior.originalDeclaredAt || prior.declaredAt;
}
if (prior && prior.episode === episode && prior.mode === mode && !argv.includes("--switch")) {
  console.log(`mode already "${mode}" for ${episode} — unchanged (declaredAt ${prior.declaredAt})`);
  process.exit(0);
}
fs.mkdirSync(path.dirname(P), { recursive: true });
fs.writeFileSync(P, JSON.stringify(doc, null, 2) + "\n");
// GATE-CODE INTEGRITY PIN (2026-07-14): declaring the production mode pins the sha256 of every
// gate-class file into build/gate_manifest.json. Any gate edit after this point hard-stops every
// gate entrypoint until the USER re-approves (npm run mode -- --reapprove-gates --reason "...").
const gm = pinGateManifest({ reason: `mode declaration ${mode} ${episode}` });
console.log(`✔ gate baseline pinned: ${Object.keys(gm.files).length} gate files → build/gate_manifest.json`);
console.log(`✔ production mode for ${episode}: ${mode}${doc.switchedFrom ? ` (switched from ${doc.switchedFrom}: ${doc.switchReason})` : ""}`);
console.log(mode === "claude-only"
  ? "  STOP #1 stays a USER handoff: NanoBanana prompts .md → user generates images."
  : "  Image generation via Codex GPT Image 2.0 from the same prompts .md — ffprobe rgba check, cutout pipeline, Gate 2C and relevance scorecards apply IDENTICALLY (no trust-without-verification).");
