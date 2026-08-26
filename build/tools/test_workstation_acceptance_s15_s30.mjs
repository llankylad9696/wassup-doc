#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const wrapperFile = path.join(root, "WORKSTATION_ACCEPTANCE_S15_S30.ps1");
const engineFile = path.join(root, "build", "tools", "accept_s15_s30_workstation.mjs");
assert(fs.existsSync(wrapperFile), "workstation acceptance PowerShell wrapper must be committed");
assert(fs.existsSync(engineFile), "workstation acceptance engine must be committed");
const wrapper = fs.readFileSync(wrapperFile, "utf8");
const source = fs.readFileSync(engineFile, "utf8");

assert.match(wrapper, /accept_s15_s30_workstation\.mjs/, "PowerShell wrapper delegates to the cross-platform acceptance engine");
assert.match(wrapper, /ExpectedReleaseSha/, "wrapper requires an explicit release SHA");
assert.match(wrapper, /ExecuteProduction/, "wrapper exposes the bounded live mode explicitly");
assert.doesNotMatch(wrapper, /--reapprove-gates|build_delegation\.mjs\s+--activate|npm(?:\.cmd)?\s+run\s+reset/i,
  "wrapper must not reset runtime, re-pin gates, or mint engineering authority");

for (const [pattern, message] of [
  [/--expected-release-sha/, "acceptance is bound to an explicit release SHA"],
  [/--episode is required for live preflight\/production/, "live acceptance requires an explicit episode"],
  [/worktree",\s*"add",\s*"--detach"/, "acceptance qualifies code in a detached clean worktree"],
  [/qualify_s15_s30_release_candidate\.mjs/, "acceptance runs the explicit S15-S30 qualification"],
  [/verify_project_hardening\.mjs",\s*"--all"/, "acceptance runs the complete offline suite"],
  [/verify_project_hardening\.mjs",\s*"--critical"/, "acceptance runs the critical suite"],
  [/verify_project_hardening\.mjs",\s*"--stress",\s*"--rounds",\s*"5"/, "acceptance runs five stress rounds"],
  [/function backupRuntime/, "acceptance preserves workstation runtime before production"],
  [/resume selected .*not \$\{episode\}/, "acceptance refuses a foreign episode binding"],
  [/\["persisted",\s*"already-applied"\]/, "acceptance recognizes the real hydration success statuses"],
  [/networkRequests/, "acceptance asserts the real zero-network field"],
  [/maxPasses/, "acceptance has a finite production ceiling"],
  [/anti-loop stop/, "acceptance stops a repeated unchanged production fingerprint"],
  [/function s15CompletionEvidence/, "acceptance verifies zero-residual S15 selections and the independent attestation"],
  [/selectionFileSha256/, "acceptance binds the S15 attestation to current selection bytes"],
  [/function finalEvidence/, "acceptance verifies final stage evidence"],
  [/\["S28",\s*"S29",\s*"S30"\]/, "acceptance checks verification, delivery and close boundaries"],
  [/protectedChanges/, "acceptance refuses protected-source mutation"],
  [/live-s15-s30-accepted/, "acceptance has one explicit live success state"],
  [/hydrated exact evidence did not lower the S15 residual/, "acceptance refuses another review after non-reducing hydration"],
]) assert.match(source, pattern, message);

assert.doesNotMatch(source, /DEFAULT_EPISODE|String\(2\)\.padStart/, "acceptance must not hardcode a production episode");
assert.doesNotMatch(source, /\bnpm(?:\.cmd)?\s+run\s+reset\b|--reapprove-gates|build_delegation\.mjs\s+--activate/i,
  "acceptance must not reset runtime, re-pin gates, or mint engineering authority");
assert.doesNotMatch(source, /MEDIA_TRANSMISSION_AUTHORITY\s*=\s*["'][^"']+/i,
  "acceptance must not grant media transmission authority");

console.log("workstation S15-S30 acceptance contract: PASS");
