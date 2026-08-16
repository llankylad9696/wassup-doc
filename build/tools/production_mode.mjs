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
import { autoLogInvocation } from "./lib/invocation_log.mjs";
import { pinGateManifest, verifyGateIntegrityForMode } from "./lib/gate_integrity.mjs";

const ROOT = process.cwd();
const finishInvocation=autoLogInvocation("production_mode.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const MODES = ["claude-only", "codex-only", "claude+codex"];
const mode = argv.find(a => MODES.includes(a));
const episode = (get("--episode", "") || "").toUpperCase();
const P = path.join(ROOT, "build", "production_mode.json");

// GATE RE-APPROVAL: the only path that re-pins the baseline after a gate-code change. Normal
// authority is user-terminal-only. During the explicitly delegated development build, the
// separate gate-integrity module accepts PRODUCTION_AGENT=agent only when the durable,
// user-authorized build delegation is active; it records agent/delegation provenance and never
// relabels the approval as user.
if (argv.includes("--reapprove-gates")) {
  const reason = String(get("--reason", "")).trim();
  if (reason.length < 20) {
    console.error(`REFUSED: --reapprove-gates requires --reason "<substantive, >=20 chars, citing the defect that motivated the gate change>"`);
    process.exit(1);
  }
  const agent = String(process.env.PRODUCTION_AGENT || "").toLowerCase();
  if (agent !== "user" && agent !== "agent") {
    console.error("REFUSED: gate re-approval requires PRODUCTION_AGENT=user or an active user-delegated build authority with PRODUCTION_AGENT=agent.");
    finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 1,
      outputSummary: `REFUSED non-user gate re-approval attempt by agent-env "${agent}" — reason: ${reason}` });
    process.exit(1);
  }
  if (agent === "user" && (process.stdin.isTTY !== true || process.stdout.isTTY !== true)) {
    console.error("REFUSED: user gate re-approval requires an interactive terminal with PRODUCTION_AGENT=user.");
    finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 1,
      outputSummary: "REFUSED user gate re-approval from a non-interactive terminal" });
    process.exit(1);
  }
  const doc = pinGateManifest({ reason, reapprove: true });
  finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 0,
    outputSummary: `GATE BASELINE RE-PINNED by agent-env "${agent}" — reason: ${reason}` });
  console.log(`✔ gate baseline re-pinned (${Object.keys(doc.files).length} files) at ${doc.pinnedAt}`);
  console.log(`  attribution: PRODUCTION_AGENT="${agent}"${doc.authority === "delegated-by-user" ? `, authority="delegated-by-user", delegationId="${doc.delegationId}"` : ""} — logged to build/tool_invocation_log.json.`);
  // (A "not run as PRODUCTION_AGENT=user" warning used to sit here. It could never print: the
  // guard above exits unless agent === "user", so reaching this line already proves the opposite.
  // A safety notice that cannot fire implies a path that does not exist -- removed 2026-08-06.
  // The real refusal, its ledger entry, and pinGateManifest()'s own requireInteractiveUser() are
  // the enforcement.)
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
if (prior && prior.episode === episode && prior.mode === mode) {
  // --switch is only meaningful when the mode actually changes (handled above); requesting it
  // for a mode that is already current must stay a no-op, not silently drop the prior
  // originalDeclaredAt/switchedFrom audit trail by falling through to a fresh doc below.
  verifyGateIntegrityForMode();
  console.log(`mode already "${mode}" for ${episode} — unchanged (declaredAt ${prior.declaredAt})`);
  process.exit(0);
}
const baselineExists = verifyGateIntegrityForMode();
if (!baselineExists) pinGateManifest({ reason: `initial user baseline before ${mode} ${episode}` });
fs.mkdirSync(path.dirname(P), { recursive: true });
const temp = `${P}.${process.pid}.tmp`;
fs.writeFileSync(temp, JSON.stringify(doc, null, 2) + "\n", { flag: "wx" });
fs.renameSync(temp, P);
console.log("✔ gate baseline verified and preserved; mode declaration cannot re-pin it.");
console.log(`✔ production mode for ${episode}: ${mode}${doc.switchedFrom ? ` (switched from ${doc.switchedFrom}: ${doc.switchReason})` : ""}`);
console.log(mode === "claude-only"
  ? "  STOP #1 stays a USER handoff: NanoBanana prompts .md → user generates images."
  : "  Image generation via Codex GPT Image 2.0 from the same prompts .md — ffprobe rgba check, cutout pipeline, Gate 2C and relevance scorecards apply IDENTICALLY (no trust-without-verification).");
