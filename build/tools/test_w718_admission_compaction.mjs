#!/usr/bin/env node
// W718 (2026-10-24): terminal Gemini reservations with a random UUID v4 requestId cannot be replayed, so they leave the shared
// admission state two minutes after turning terminal (48 h retention grew EP001's state to 9,540 rows / 9.8 MB, rewritten three
// times per call). Stable requestIds keep the 48 h idempotency window; open Live session rows stay until closed; lease-less
// non-terminal rows (a crashed writer) leave after 48 h.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {createGeminiAdmission} from "./lib/gemini_admission.mjs";
import {makeTestTempDir, removeTempDirSafe} from "./lib/test_temp.mjs";

const root = makeTestTempDir("w718-admission");
try {
  const stateDir = path.join(root, "build/runtime/gemini_admission");
  let time = Date.parse("2026-11-02T08:30:00Z");
  const clock = {now: () => time};
  const config = {publishedLimits: {"gemma-test": {rpm: 10000, tpm: 100000000, rpd: 100000}},
    geminiAdmission: {tpmFactor: 1, rpdFactor: 1, finalReviewReservation: false, leaseTtlMs: 60_000}};
  const a = createGeminiAdmission({root, stateDir, config, clock});
  const keys = [{projectId: "project-1", keyFingerprint: "fingerprint0000001", keyLabel: "GEMINI_API_KEY"}];
  const state = () => JSON.parse(fs.readFileSync(path.join(stateDir, "state.json"), "utf8"));
  const call = (requestId, {liveSession = false} = {}) => {
    const r = a.reserve({requestId, task: "review", model: "gemma-test", candidates: keys, inputTokens: 10, maxOutputTokens: 10, isLiveSession: liveSession});
    a.markDispatched({reservationId: r.reservationId});
    a.reconcile({reservationId: r.reservationId, outcome: "success", actualInputTokens: 10, actualOutputTokens: 10, actualMediaTokens: 0});
    return r;
  };

  a.configureLiveCapacity({projectId: "project-1", model: "gemma-test", keyFingerprint: "fingerprint0000001", sessionSlots: 4, sessionTokenBudget: 1e9});
  const uuid = call(crypto.randomUUID());
  const stable = call("strict-media:abc:attempt-1");
  const live = call(crypto.randomUUID(), {liveSession: true});
  const orphan = a.reserve({requestId: crypto.randomUUID(), task: "review", model: "gemma-test", candidates: keys, inputTokens: 1, maxOutputTokens: 1});
  { const s = state(); delete s.leases[orphan.reservationId]; fs.writeFileSync(path.join(stateDir, "state.json"), `${JSON.stringify(s)}\n`); }
  assert.ok(state().reservations[uuid.requestId], "a just-reconciled row stays for late bookkeeping");

  // A slow call (dispatched 5 min before reconcile) is still kept 2 min after it turned terminal.
  const slow = a.reserve({requestId: crypto.randomUUID(), task: "review", model: "gemma-test", candidates: keys, inputTokens: 10, maxOutputTokens: 10});
  a.markDispatched({reservationId: slow.reservationId});
  time += 5 * 60_000;
  a.reconcile({reservationId: slow.reservationId, outcome: "success", actualInputTokens: 10, actualOutputTokens: 10, actualMediaTokens: 0});
  assert.ok(state().reservations[slow.requestId], "age counts from the terminal transition, not from dispatch");
  assert.equal(a.reconcile({reservationId: slow.reservationId, outcome: "success", actualInputTokens: 10, actualOutputTokens: 10, actualMediaTokens: 0}).state, "RECONCILED", "a repeated reconcile inside the tail is idempotent");

  time += 3 * 60_000;
  call(crypto.randomUUID()); // any persisting transaction compacts
  let s = state();
  assert.equal(s.reservations[uuid.requestId], undefined, "a terminal random-UUID row leaves after the tail");
  assert.equal(s.reservations[slow.requestId], undefined, "the slow call's row leaves 2 min after it turned terminal");
  assert.ok(s.reservations[stable.requestId], "a stable requestId keeps its idempotency window");
  assert.equal(a.reserve({requestId: stable.requestId, task: "review", model: "gemma-test", candidates: keys, inputTokens: 10, maxOutputTokens: 10}).idempotent, true, "a stable requestId still replays idempotently");
  assert.ok(s.reservations[live.requestId], "an open Live session row stays until closeLiveSession");
  a.closeLiveSession({reservationId: live.reservationId});
  time += 3 * 60_000;
  call(crypto.randomUUID());
  assert.equal(state().reservations[live.requestId], undefined, "a closed Live session row then leaves after the tail");
  assert.ok(state().reservations[orphan.requestId], "a lease-less live row is kept inside 48 h");

  time += 49 * 60 * 60_000;
  call(crypto.randomUUID());
  s = state();
  assert.equal(s.reservations[stable.requestId], undefined, "a stable requestId leaves after 48 h");
  assert.equal(s.reservations[orphan.requestId], undefined, "a lease-less non-terminal row leaves after 48 h");

  // Steady state at P05 rates stays small: 600 calls over 10 min keep only the 2-min tail.
  for (let n = 0; n < 600; n += 1) { time += 1000; call(crypto.randomUUID()); }
  const rows = Object.keys(state().reservations).length;
  assert.ok(rows <= 125, `state holds only the recent tail (${rows} rows)`);

  // The legacy predictor's shared file drops call rows older than its 30-day window across every combo and is written compact.
  const quotaFile = path.join(root, "quota", "llm_gemini_usage.json");
  process.env.WASSUP_DOC_QUOTA_FILE = quotaFile;
  const {recordCall, MONTH_WINDOW_MS} = await import("./lib/llm_rate_tracker.mjs");
  const old = Date.now() - MONTH_WINDOW_MS - 60_000, recent = Date.now() - 60_000;
  fs.mkdirSync(path.dirname(quotaFile), {recursive: true});
  fs.writeFileSync(quotaFile, JSON.stringify({schemaVersion: 2, combos: {"retired-model::0::bucket:a": [{t: old, tokens: 1}], "live-model::1::bucket:b": [{t: old, tokens: 1}, {t: recent, tokens: 2}]}, reservations: {}, cooldowns: {}, dispatches: {}, learnedLimits: {}}, null, 2));
  await recordCall(root, "other-model", 2, 5, "bucket:c");
  const usage = JSON.parse(fs.readFileSync(quotaFile, "utf8"));
  assert.equal(usage.combos["retired-model::0::bucket:a"], undefined, "a combo with only expired rows is dropped");
  assert.deepEqual(usage.combos["live-model::1::bucket:b"], [{t: recent, tokens: 2}], "rows beyond the month window leave untouched combos");
  assert.equal(usage.combos["other-model::2::bucket:c"].length, 1, "the recorded call is kept");
  assert.equal(fs.readFileSync(quotaFile, "utf8").split("\n").filter(Boolean).length, 1, "the shared usage file is written compact");
  console.log(`test_w718_admission_compaction: PASS (${rows} rows after 600 calls; usage file pruned + compact)`);
} finally { removeTempDirSafe(root); }
