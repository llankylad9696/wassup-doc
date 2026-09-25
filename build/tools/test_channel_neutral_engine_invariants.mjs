#!/usr/bin/env node
import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import path from "node:path";
import {fileURLToPath} from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const cases = [
  ["test_s15_exact_review_scope.mjs", "bounded S15 review dispatch must remain sealed to current hash-bound review units"],
  ["test_s15_evidence_repair.mjs", "selected-winner repair must preserve rights, provenance, temporal evidence, and bounded scope"],
  ["test_provider_contracts.mjs", "provider transport, scope and response contracts must fail closed"],
  ["test_archival_sources.mjs", "source rights and provenance must remain explicit and restrictive"],
  ["test_review_contract_identity.mjs", "review identity must bind semantic requirements, artifact, route, rights and schema"],
];

for (const [name, property] of cases) {
  const result = spawnSync(process.execPath, [path.join(root, "build", "tools", name)], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    shell: false,
    timeout: 120_000,
    env: {...process.env, PRODUCTION_AGENT: "agent", NODE_NO_WARNINGS: "1"},
  });
  if (result.error || result.status !== 0) {
    throw new Error(`${property} failed in ${name}: ${result.error?.message || result.stderr || result.stdout || result.status}`);
  }
  assert.match(result.stdout, /PASS/i, `${name} must report its fixture proof`);
}

console.log("test_channel_neutral_engine_invariants: PASS (bounded recovery, typed transport, rights/provenance, review-contract identity)");
