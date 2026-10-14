#!/usr/bin/env node
// W580: download() never sleeps a server Retry-After longer than DOWNLOAD_RETRY_SLEEP_CAP_MS (EP001 P05 2026-10-14 slept
// 600 s on four download slots, twice, found by the W577 LONG_TIMER audit at http.mjs). The error is rethrown at once with
// nextEligibleAt; a short Retry-After is still retried in place.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {DOWNLOAD_RETRY_SLEEP_CAP_MS, download} from "./lib/http.mjs";

assert.ok(DOWNLOAD_RETRY_SLEEP_CAP_MS <= 30_000, "the in-place retry sleep stays short");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "w580-"));
const longSleeps = [];
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = function (callback, delay, ...args) { if (Number(delay) > DOWNLOAD_RETRY_SLEEP_CAP_MS) longSleeps.push(Number(delay)); return realSetTimeout.call(this, callback, delay, ...args); };
try {
  let calls = 0;
  const limited = async () => { calls++; return new Response("slow down", {status: 429, headers: {"retry-after": "600"}}); };
  const started = Date.now();
  const error = await download("https://example.test/a.jpg", path.join(dir, "a.jpg"), {fetchImpl: limited, timeoutMs: 5000}).then(() => null, value => value);
  assert.ok(error, "a long Retry-After fails the download");
  assert.equal(calls, 1, "it is not retried in place");
  assert.ok(Date.now() - started < 5000, "and returns at once instead of sleeping");
  assert.ok(Number.isFinite(Date.parse(error.nextEligibleAt)), "the caller learns when it may retry");
  assert.ok(Date.parse(error.nextEligibleAt) - Date.now() > 500_000, "nextEligibleAt honours the server's Retry-After");
  assert.deepEqual(longSleeps.filter(ms => ms >= 600_000), [], "no ten-minute sleep was armed");

  let shortCalls = 0;
  const brief = async () => { shortCalls++; return shortCalls === 1 ? new Response("wait", {status: 429, headers: {"retry-after": "1"}}) : new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]), {status: 200, headers: {"content-type": "image/jpeg"}}); };
  await download("https://example.test/b.jpg", path.join(dir, "b.jpg"), {fetchImpl: brief, timeoutMs: 5000}).catch(() => null);
  assert.ok(shortCalls >= 2, "a short Retry-After is still retried in place");
} finally {
  globalThis.setTimeout = realSetTimeout;
  fs.rmSync(dir, {recursive: true, force: true});
}
console.log("test_w580_download_retry_cap: PASS");
