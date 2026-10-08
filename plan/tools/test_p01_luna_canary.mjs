import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { FIXTURE_RANGE_LABEL, assertFixtureEpisode } from "../../build/tools/lib/fixture_episode.mjs";
import { main } from "./p01_luna_canary.mjs";

const digest = value => crypto.createHash("sha256").update(value).digest("hex");
function scratch() { const base = path.join(process.cwd(), ".tmp"); fs.mkdirSync(base, { recursive: true }); return fs.mkdtempSync(path.join(base, "p01-luna-canary-")); }
function remove(root) { const real = fs.realpathSync(root), base = fs.realpathSync(path.join(process.cwd(), ".tmp")), rel = path.relative(base, real); if (path.isAbsolute(rel) || rel.startsWith(`..${path.sep}`) || !rel.startsWith("p01-luna-canary-") || fs.lstatSync(root).isSymbolicLink()) throw new Error("unsafe canary fixture cleanup"); fs.rmSync(real, { recursive: true, force: true }); }
function billing(accountId, now) { const body = { accountId, source: "fixture subscription statement", observedAt: new Date(now).toISOString(), incrementalChargeUsd: 0 }; return { ...body, recordHash: digest(JSON.stringify(Object.fromEntries(Object.entries(body).sort(([a], [b]) => a.localeCompare(b)))) ) }; }
function canaryServices(calls, now) { return {
  async prepareBoundedCodexRequest(input) { calls.push({ kind: "prepare", input }); return { budget: {}, boundedResponse: { launcherHash: `sha256:${"a".repeat(64)}`, requestHash: `sha256:${"b".repeat(64)}`, wireSchemaHash: `sha256:${"c".repeat(64)}` } }; },
  async codexTextTransport(input) { calls.push({ kind: "transport", input }); const text = JSON.stringify({ chapterId: "canary-chapter", beatIds: ["canary-beat-a", "canary-beat-b"], summary: "Fixture response" }), rawResponseHash = `sha256:${digest("wire")}`; return { text, sessionId: "real-fixture-session", requestId: null, responseId: null, finishReason: "completed", terminalEventType: "turn.completed", rawResponseHash, boundedValidation: { requestHash: input.boundedResponse.requestHash, wireSchemaHash: input.boundedResponse.wireSchemaHash, responseHash: `sha256:${digest(text)}`, rawResponseHash }, usage: { available: false } }; },
}; }

test("one P01-shaped bounded call records honest canary evidence", async () => {
  assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]); const root = scratch(), now = Date.now(), calls = [], output = path.join(root, "result.json");
  try {
    const record = await main(["--root", root, "--account", "codex-a", "--max-incremental-cost-usd", "0", "--billing-evidence", "billing.json", "--output", "result.json"], {
      projectRoot: process.cwd(), clock: () => now, routing: JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8")),
      billingEvidence: billing("codex-a", now), accountInventory: [{ id: "codex-a", home: root }], services: canaryServices(calls, now),
    });
    assert.equal(calls.length, 2); assert.equal(calls[0].kind, "prepare"); assert.equal(calls[1].kind, "transport");
    assert.equal(calls[0].input.transport, "codex-exec"); assert.equal(calls[0].input.request.responseContract.additionalProperties, false);
    assert.equal(calls[1].input.taskName, "p01-context-extract"); assert.equal(record.accountAuthStatus, "observed-success");
    assert.equal(record.incrementalChargeStatus, "verified-zero"); assert.equal(record.sessionId, "real-fixture-session"); assert.equal(record.requestId, null); assert.equal(record.responseId, null); assert.deepEqual(record.usage, { available: false });
    assert.deepEqual(JSON.parse(fs.readFileSync(output, "utf8")), record);
  } finally { remove(root); }
});

test("canary rejects paid or out-of-root output before inference", async () => {
  assertFixtureEpisode(FIXTURE_RANGE_LABEL.split("-")[0]); const root = scratch(), now = Date.now(), calls = [], services = canaryServices(calls, now);
  try {
    const paid = billing("codex-a", now); paid.incrementalChargeUsd = 0.01; paid.recordHash = digest(JSON.stringify(Object.fromEntries(Object.entries(paid).filter(([key]) => key !== "recordHash").sort(([a], [b]) => a.localeCompare(b)))));
    const blocked = await main(["--root", root, "--account", "codex-a", "--max-incremental-cost-usd", "0", "--output", "blocked.json"], { projectRoot: process.cwd(), clock: () => now, routing: JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8")), billingEvidence: paid, accountInventory: [{ id: "codex-a", home: root }], services });
    assert.equal(blocked.blockCode, "BILLING_EVIDENCE_UNAVAILABLE"); assert.equal(calls.length, 0);
    await assert.rejects(main(["--root", root, "--account", "codex-a", "--max-incremental-cost-usd", "0", "--output", "../outside.json"], { projectRoot: process.cwd(), clock: () => now, routing: JSON.parse(fs.readFileSync("build/config/llm_routing.json", "utf8")), billingEvidence: billing("codex-a", now), accountInventory: [{ id: "codex-a", home: root }], services }));
    assert.equal(calls.length, 0);
  } finally { remove(root); }
});
