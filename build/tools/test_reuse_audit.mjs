import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {classifyReuseAudit, auditPreshipExecutions, stageDeclaredReadSet, changedStageInputs, queueStageReuseDefect, readStageReuseAudits, REUSE_AUDIT_CLASSES} from "./lib/reuse_audit.mjs";
import {writeShipWallclockReview} from "./lib/ship_wallclock_review.mjs";

test("reuse audit classifies every declared branch", () => {
  const previous = {outcome: "ran"};
  const cases = [
    [{outcome: "ran", previous, changedComponents: ["build/config/used.json"], declaredReadSet: ["build/config/used.json"]}, "CHANGED_DECLARED_INPUT"],
    [{outcome: "miss", reason: "retry-after-failure", previous}, "FAILED_PREVIOUSLY"],
    [{outcome: "ran", previous: null}, "NO_PRIOR_PASS"],
    [{outcome: "miss", reason: "non-reusable-stage", previous}, "DECLARED_NON_REUSABLE"],
    [{outcome: "ran", previous, changedComponents: ["build/gate_manifest.json"], declaredReadSet: ["build/config/used.json"]}, "OVERBROAD_IDENTITY"],
    [{outcome: "ran", reason: "trace-incomplete:nested-trace", previous}, "UNTRACEABLE"],
    [{outcome: "ran", reason: "some-new-path", previous}, "UNDECLARED_PATH"],
  ];
  assert.deepEqual(cases.map(([input]) => classifyReuseAudit(input).classification), REUSE_AUDIT_CLASSES);
  for (const [input, name] of cases) assert.equal(classifyReuseAudit(input).defect, ["OVERBROAD_IDENTITY", "UNTRACEABLE", "UNDECLARED_PATH"].includes(name));
});

test("stage gate manifest drift is overbroad when its code trace omits it", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-audit-stage-"));
  try {
    const episode = "EP042", stageId = "P01", dir = path.join(root, "build/runtime/pipeline", episode, "code_identity");
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(path.join(dir, `${stageId}.json`), JSON.stringify({complete: true, reads: ["build/config/used.json"], lists: [], trees: []}));
    const receipt = {inputHashes: {"build/gate_manifest.json": "old", "build/config/used.json": "same"}};
    const current = {inputHashes: {"build/gate_manifest.json": "new", "build/config/used.json": "same"}};
    const declared = stageDeclaredReadSet({root, episode, stageId, receipt, identity: {components: {stageCodeReadSet: {"build/tools/p01_script_evidence.mjs": "hash"}}}});
    const audit = classifyReuseAudit({outcome: "miss", previous: {outcome: "ran"}, changedComponents: changedStageInputs(receipt, current), declaredReadSet: declared.reads});
    assert.equal(audit.classification, "OVERBROAD_IDENTITY");
    assert.equal(audit.component, "build/gate_manifest.json");
    assert.ok(fs.existsSync(path.join(root, queueStageReuseDefect({root, episode, stageId, audit}))));
    const consumed = classifyReuseAudit({outcome: "miss", previous: {outcome: "ran"}, changedComponents: ["build/config/used.json"], declaredReadSet: declared.reads});
    assert.equal(consumed.classification, "CHANGED_DECLARED_INPUT");
    assert.equal(queueStageReuseDefect({root, episode, stageId, audit: consumed}), null);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("preship audit names incomplete trace and declared source changes", () => {
  const report = auditPreshipExecutions({log: "RERUN_REASON build/tools/test_a.mjs trace-incomplete:nested-trace\nRERUN_REASON build/tools/test_b.mjs identity-changed:harness,identity-changed:sourceClosure\nRERUN_REASON build/tools/test_c.mjs no-prior-pass\n"});
  assert.equal(report.executed, 3);
  assert.equal(report.defects, 1);
  assert.deepEqual(report.audits.map(row => row.classification), ["UNTRACEABLE", "CHANGED_DECLARED_INPUT", "NO_PRIOR_PASS"]);
  assert.equal(report.audits[0].component, "nested-trace");
});

test("ship review queues trace defects and leaves declared changes without work", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "reuse-audit-ship-"));
  try {
    fs.mkdirSync(path.join(root, "build/config"), {recursive: true});
    fs.writeFileSync(path.join(root, "build/config/duration_budgets.json"), JSON.stringify({releaseSteps: {}}));
    const log = path.join(root, "preship.log"), cacheFile = path.join(root, "cache.json");
    const startedMs = Date.now() - 1000;
    const input = {root, episode: "EP042", startedMs, endedMs: startedMs + 500, status: "completed", preshipLog: log, cacheFile};
    fs.writeFileSync(log, "RERUN_REASON build/tools/test_a.mjs identity-changed:sourceClosure\n");
    const declared = writeShipWallclockReview({...input, shipId: "declared"});
    assert.equal(declared.reuseAudit.audits[0].classification, "CHANGED_DECLARED_INPUT");
    assert.equal(declared.verdict, "OK");
    assert.equal(declared.workItemPath, null);
    fs.writeFileSync(log, "RERUN_REASON build/tools/test_a.mjs trace-incomplete:nested-trace\n");
    const defect = writeShipWallclockReview({...input, shipId: "trace-defect"});
    assert.equal(defect.verdict, "REUSE_DEFECT");
    assert.ok(fs.existsSync(path.join(root, defect.workItemPath)));
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});

test("declared non-reusable stages are not defects; every audit is persisted for the stage review", () => {
  const audit = classifyReuseAudit({outcome: "miss", reason: "non-reusable-stage", previous: {outcome: "ran"}});
  assert.equal(audit.classification, "DECLARED_NON_REUSABLE");
  assert.equal(audit.defect, false);
  assert.equal(classifyReuseAudit({outcome: "miss", reason: "artifact-missing", previous: {outcome: "ran"}}).classification, "UNDECLARED_PATH");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "w541-stage-audit-"));
  try {
    const since = new Date(Date.now() - 1000).toISOString();
    assert.equal(queueStageReuseDefect({root, episode: "EP001", stageId: "P04", audit}), null);
    const defect = classifyReuseAudit({outcome: "miss", reason: "identity-changed:build/gate_manifest.json", previous: {outcome: "ran"}, declaredReadSet: ["scripts/EP001/script.md"]});
    assert.equal(defect.classification, "OVERBROAD_IDENTITY");
    assert.ok(queueStageReuseDefect({root, episode: "EP001", stageId: "P01", audit: defect}));
    assert.deepEqual(readStageReuseAudits({root, episode: "EP001", stageId: "P01", since}).map(row => row.classification), ["OVERBROAD_IDENTITY"]);
    assert.deepEqual(readStageReuseAudits({root, episode: "EP001", stageId: "P04", since}).map(row => row.defect), [false]);
    assert.throws(() => queueStageReuseDefect({root, episode: "EP001", stageId: "P01", audit: {}}), /classification/);
  } finally { fs.rmSync(root, {recursive: true, force: true}); }
});
