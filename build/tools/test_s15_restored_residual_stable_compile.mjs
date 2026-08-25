#!/usr/bin/env node
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  compileS15RestoredResidualStable,
  S15_RESTORED_RESIDUAL_COMPILE_LOCK_PATH,
  S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH,
  S15_RESTORED_RESIDUAL_PARENT_PLAN_PATH,
} from "./lib/s15_restored_residual_stable_compile.mjs";
import {S15_RECOVERY_CONTINUATION_PATH} from "./lib/s15_recovery_continuation.mjs";

const write = (root, relative, value) => {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, typeof value === "string" ? value : `${JSON.stringify(value, null, 2)}\n`);
  return file;
};

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-stable-external-repeat-"));
  const parentFile = write(root, S15_RESTORED_RESIDUAL_PARENT_PLAN_PATH, "immutable-parent-plan\n");
  let calls = 0;
  const compileContinuation = options => {
    calls += 1;
    assert.equal(options.planSummaryPath, S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH, "stable compile uses continuation-only planner state");
    write(root, options.planSummaryPath, {call: calls});
    return {
      eligible: false,
      status: "restored-residual-external-review-pending",
      reason: "external evidence remains",
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
    };
  };
  const first = compileS15RestoredResidualStable({root, compileContinuation});
  const second = compileS15RestoredResidualStable({root, compileContinuation});
  assert.equal(first.status, "restored-residual-external-review-pending");
  assert.equal(second.status, first.status, "two parked compiles retain the same typed state");
  assert.equal(calls, 2, "a parked retry may inspect again without minting a continuation");
  assert.equal(fs.existsSync(path.join(root, S15_RESTORED_RESIDUAL_CONTINUATION_PLAN_PATH)), false, "parked continuation diagnostics are removed before the next tick");
  assert.equal(fs.existsSync(path.join(root, S15_RECOVERY_CONTINUATION_PATH)), false, "external-pending retries create no canonical continuation");
  assert.equal(fs.readFileSync(parentFile, "utf8"), "immutable-parent-plan\n", "stable compile never overwrites the paid parent plan");
  fs.rmSync(root, {recursive: true, force: true});
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-stable-success-repeat-"));
  let calls = 0;
  const compileContinuation = options => {
    calls += 1;
    write(root, options.planSummaryPath, {call: calls});
    write(root, options.manifestPath, {kind: "s15-exact-recovery-continuation", recoveryToken: "single-token"});
    return {
      eligible: true,
      status: "restored-residual-continuation-compiled",
      manifestPath: options.manifestPath,
      manifest: {recoveryToken: "single-token"},
      providerCalls: 0,
      networkRequests: 0,
      transmissionOpened: false,
    };
  };
  const first = compileS15RestoredResidualStable({root, compileContinuation});
  assert.equal(first.eligible, true);
  assert.equal(calls, 1);
  assert.throws(
    () => compileS15RestoredResidualStable({root, compileContinuation}),
    /already exists/,
    "a second compile cannot overwrite the canonical manifest or mint another token",
  );
  assert.equal(calls, 1, "duplicate compile stops before the compiler/token factory");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, S15_RECOVERY_CONTINUATION_PATH), "utf8")).recoveryToken, "single-token");
  fs.rmSync(root, {recursive: true, force: true});
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "s15-stable-lock-"));
  fs.mkdirSync(path.join(root, S15_RESTORED_RESIDUAL_COMPILE_LOCK_PATH), {recursive: true});
  assert.throws(
    () => compileS15RestoredResidualStable({root, compileContinuation: () => null}),
    /already in progress/,
    "concurrent compilers cannot both mint a recovery token",
  );
  fs.rmSync(root, {recursive: true, force: true});
}

assert.throws(
  () => compileS15RestoredResidualStable({manifestPath: "parallel.json", compileContinuation: () => null}),
  /canonical manifest path/,
);
assert.throws(
  () => compileS15RestoredResidualStable({planSummaryPath: S15_RESTORED_RESIDUAL_PARENT_PLAN_PATH, compileContinuation: () => null}),
  /continuation-only plan path/,
);

const preflightSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "lib", "autopilot_s15_restored_residual_preflight.mjs"), "utf8");
const cliSource = fs.readFileSync(path.join(process.cwd(), "build", "tools", "compile_s15_restored_residual_continuation.mjs"), "utf8");
assert.match(preflightSource, /compileContinuation:\s*compileS15RestoredResidualStable/, "normal autopilot preflight uses the stable compiler");
assert.match(cliSource, /compileS15RestoredResidualStable\(options\)/, "manual compiler CLI uses the same stable boundary");
assert.doesNotMatch(cliSource, /--plan-summary/, "manual CLI cannot redirect planner state back onto the parent plan");

console.log("s15 restored residual stable compile: PASS");
