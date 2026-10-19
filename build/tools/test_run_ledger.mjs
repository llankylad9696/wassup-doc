import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendLedgerEntry, episodeReport, readLedger } from "./lib/run_ledger.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const root = path.join(repoRoot, ".tmp", `w690-run-ledger-${process.pid}-${Date.now()}`);
const episodeId = `TEST${process.pid}`;
const runId = `run-${Date.now()}`;

function entry(overrides = {}) {
  return {
    episodeId,
    runId,
    stageId: "P04",
    attempt: 1,
    startedAt: "2026-10-20T10:00:00.000Z",
    endedAt: "2026-10-20T10:00:10.000Z",
    wallClockMs: 10000,
    modelCalls: [{ route: "fixture-route", model: "fixture-model", inputTokens: 100, outputTokens: 20, costUsd: 0.03 }],
    providerCalls: { archive: 2 },
    bytesWritten: 100,
    bytesDeleted: 10,
    status: "pass",
    ...overrides
  };
}

try {
  const first = appendLedgerEntry({ root, ...entry() });
  const second = appendLedgerEntry({
    root,
    ...entry({
      attempt: 2,
      startedAt: "2026-10-20T10:01:00.000Z",
      endedAt: "2026-10-20T10:01:05.000Z",
      wallClockMs: 5000,
      modelCalls: [{ route: "fixture-route", model: "fixture-model", inputTokens: 30, outputTokens: 5, costUsd: null }],
      providerCalls: { web: 1 },
      bytesWritten: 0,
      bytesDeleted: 20,
      status: "deferred"
    })
  });
  appendLedgerEntry({
    root,
    ...entry({ stageId: "P05", providerCalls: {}, wallClockMs: 6000, bytesWritten: 200, bytesDeleted: 0,
      modelCalls: [{ route: "fixture-route", model: "fixture-model", inputTokens: 7, outputTokens: 3, costUsd: 0.02 }] })
  });

  const rows = readLedger({ root, episodeId, runId });
  assert.equal(rows.length, 3);
  assert.equal(rows[0].previousHash, "0".repeat(64));
  assert.equal(rows[1].previousHash, first.entryHash);
  assert.equal(rows[1].entryHash, second.entryHash);
  const report = episodeReport({ root, episodeId, runId });
  const p04 = report.stages.find(stage => stage.stageId === "P04");
  assert.equal(p04.wallClockMs, 15000);
  assert.deepEqual(p04.calls, { model: 2, provider: 3, total: 5 });
  assert.deepEqual(p04.tokens, { input: 130, output: 25, total: 155 });
  assert.equal(p04.costUsd, null);
  assert.equal(p04.knownCostUsd, 0.03);
  assert.equal(p04.bytesWritten, 100);
  assert.equal(p04.bytesDeleted, 30);
  assert.equal(report.episodeTotals.wallClockMs, 21000);
  assert.equal(report.episodeTotals.calls.total, 6);
  assert.equal(report.episodeTotals.tokens.total, 165);
  assert.equal(report.episodeTotals.knownCostUsd, 0.05);
  assert.equal(report.episodeTotals.unknownCostCalls, 1);
  assert.equal(report.episodeTotals.bytesWritten, 300);
  assert.equal(report.episodeTotals.bytesDeleted, 30);

  const ledgerPath = path.join(root, "build", "runtime", "pipeline", episodeId, "runs", runId, "run_ledger.jsonl");
  const tampered = fs.readFileSync(ledgerPath, "utf8").trimEnd().split(/\r?\n/u).map(line => JSON.parse(line));
  tampered[1].status = "tampered";
  fs.writeFileSync(ledgerPath, `${tampered.map(row => JSON.stringify(row)).join("\n")}\n`);
  assert.throws(() => readLedger({ root, episodeId, runId }), /hash mismatch/u, "tampered rows must fail chain verification");
  process.stdout.write("PASS run ledger append, hash chain, tamper detection, and report totals\n");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
