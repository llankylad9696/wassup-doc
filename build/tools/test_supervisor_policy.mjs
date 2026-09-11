#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stageLeaseTimeoutMs } from "./lib/supervisor_policy.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "wassup-supervisor-policy-"));
const production = path.join(root, "production");
fs.mkdirSync(production, { recursive: true });
const policyPath = path.join(production, "SUPERVISOR_POLICY.json");
const write = value => fs.writeFileSync(policyPath, JSON.stringify(value));

try {
  write({ schemaVersion: 1, leaseTimeoutSeconds: 900 });
  assert.equal(stageLeaseTimeoutMs(root), 900_000);

  write({ schemaVersion: 2, leaseTimeoutSeconds: 900 });
  assert.throws(() => stageLeaseTimeoutMs(root), /schemaVersion/);

  for (const leaseTimeoutSeconds of [0, 29, 30.5, "900"]) {
    write({ schemaVersion: 1, leaseTimeoutSeconds });
    assert.throws(() => stageLeaseTimeoutMs(root), /integer of at least 30/);
  }

  fs.rmSync(policyPath);
  assert.throws(() => stageLeaseTimeoutMs(root), /cannot load canonical supervisor policy/);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log("SUPERVISOR POLICY PASS");
