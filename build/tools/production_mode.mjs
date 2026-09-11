#!/usr/bin/env node
// PRODUCTION MODE ARTIFACT TOOL.
// Normal Phase 3.4 production does not ask the operator to choose a mode every episode: the
// persistent supervisor establishes production/SUPERVISOR_POLICY.json.productionMode during
// startup. This CLI remains the explicit diagnostic/change-control path for inspecting, declaring,
// or substantively switching that durable artifact. It must never invent a mode implicitly.
//
// Compatibility modes remain supported because historical/current episode state can reference
// them. A mid-episode switch is allowed only through --switch with a substantive recorded reason.
//
// Usage:
//   node build/tools/production_mode.mjs <mode> --episode EPxxx
//   node build/tools/production_mode.mjs <mode> --episode EPxxx --switch --reason "<substantive>"
import fs from "node:fs";
import path from "node:path";
import { autoLogInvocation } from "./lib/invocation_log.mjs";
import { pinGateManifest, verifyGateIntegrityForMode } from "./lib/gate_integrity.mjs";
import { requireActingAgent } from "./lib/agent_identity.mjs";

const ROOT = process.cwd();
const finishInvocation=autoLogInvocation("production_mode.mjs", process.argv.slice(2));
const argv = process.argv.slice(2);
const get = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const MODES = ["claude-only", "codex-only", "claude+codex"];
const mode = argv.find(a => MODES.includes(a));
const episode = (get("--episode", "") || "").toUpperCase();
const P = path.join(ROOT, "build", "production_mode.json");

// GATE RE-APPROVAL: the only path that re-pins the baseline after a protected gate-code change or
// rebinds an independently revalidated unchanged protected baseline to a later exact evidence HEAD.
// User-terminal authority remains valid. During an explicitly delegated development build the
// gate-integrity module accepts PRODUCTION_AGENT=agent only while the active delegation explicitly
// grants protected-gate-repin and the caller supplies commit-bound protected validation evidence.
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
  const validationEvidencePath = get("--validation-evidence", "");
  let validationEvidence = null;
  if (validationEvidencePath) {
    const resolved = path.resolve(ROOT, validationEvidencePath);
    const relative = path.relative(ROOT, resolved);
    if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
      console.error("REFUSED: validation evidence must be a repository-local path");
      process.exit(1);
    }
    try { validationEvidence = JSON.parse(fs.readFileSync(resolved, "utf8")); }
    catch (error) { console.error(`REFUSED: validation evidence is unreadable: ${error.message}`); process.exit(1); }
  }
  if (agent === "agent" && !validationEvidence) {
    console.error("REFUSED: delegated gate re-pin requires --validation-evidence <repository-local JSON>");
    process.exit(1);
  }
  if (agent === "agent" && !/^EP\d{3}$/.test(episode)) {
    console.error(`REFUSED: delegated gate re-pin requires an explicit --episode EPxxx scope (got "${episode}")`);
    process.exit(1);
  }
  const doc = pinGateManifest({ reason, reapprove: true, validationEvidence, episode: episode || null });
  finishInvocation({ tool: "production_mode.mjs --reapprove-gates", args: argv, exitCode: 0,
    outputSummary: `GATE BASELINE RE-PINNED by agent-env "${agent}" — reason: ${reason}` });
  console.log(`✔ gate baseline re-pinned (${Object.keys(doc.files).length} files) at ${doc.pinnedAt}`);
  console.log(`  attribution: PRODUCTION_AGENT="${agent}"${doc.authority === "delegated-by-user" ? `, authority="delegated-by-user", delegationId="${doc.delegationId}"` : ""} — logged to build/tool_invocation_log.json.`);
  process.exit(0);
}

if (argv.includes("--show") || (!mode && !argv.length)) {
  if (fs.existsSync(P)) { console.log(fs.readFileSync(P, "utf8")); process.exit(0); }
  console.error("no build/production_mode.json — normal production should establish it via: npm.cmd run autopilot -- --watch");
  console.error("diagnostic/manual declaration: npm run mode -- <claude-only|codex-only|claude+codex> --episode EPxxx");
  process.exit(1);
}
if (!mode) { console.error(`usage: production_mode.mjs <${MODES.join("|")}> --episode EPxxx [--switch --reason "..."]`); process.exit(2); }
if (!/^EP\d{3}$/.test(episode)) { console.error(`--episode EPxxx required (got "${episode}")`); process.exit(2); }

const prior = fs.existsSync(P) ? JSON.parse(fs.readFileSync(P, "utf8")) : null;
let actingAgent;
try { actingAgent = requireActingAgent(process.env); }
catch (error) { console.error(`REFUSED: ${error.message}`); process.exit(2); }
const doc = { mode, episode, declaredAt: new Date().toISOString(), agent: actingAgent };

if (prior && prior.episode === episode && prior.mode !== mode) {
  if (!argv.includes("--switch")) {
    console.error(`REFUSED: mode for ${episode} already declared as "${prior.mode}" — a mid-episode switch requires --switch --reason "<substantive>" (logged to the invocation ledger)`);
    process.exit(1);
  }
  const reason = String(get("--reason", "")).trim();
  const FILLER = ["ok", "test", "because", "needed", "switch", "change", "n/a", "-"];
  if (reason.length < 20 || FILLER.includes(reason.toLowerCase())) {
    console.error(`REFUSED: --reason "${reason}" is missing or not substantive (>=20 chars, explain WHY the mode must change mid-episode)`);
    process.exit(1);
  }
  doc.switchedFrom = prior.mode;
  doc.switchReason = reason;
  doc.switchedAt = doc.declaredAt;
  doc.originalDeclaredAt = prior.originalDeclaredAt || prior.declaredAt;
}
if (prior && prior.episode === episode && prior.mode === mode) {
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
if (mode === "claude-only") {
  console.log("  Compatibility note: claude-only can require an external image-generation handoff; zero-touch production should use the supervisor policy-selected mode/configuration.");
} else {
  console.log("  Automated image-generation routes remain subject to the same cutout, relevance, provenance, and verification gates.");
}
