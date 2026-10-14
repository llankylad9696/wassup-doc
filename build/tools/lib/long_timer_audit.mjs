// W577 preload, loaded with --import by stage_runner for every P stage child. A P stage that sleeps is invisible from outside
// (EP001 P05 2026-10-14 waited ten minutes on four native-resolve timers before its first download, with no log line). Any
// timer of LONG_TIMER_MS or more is appended, with its stack and when it fires, to build/runtime/stage_checkins/<EP>/<stage>.timers.jsonl
// and printed once per call site as a LONG_TIMER line on stderr. Nothing about the timer itself changes. The stage check-in
// (stage_checkin.mjs) reads the file, so an idle stage waiting on a recorded timer is WAITING_TIMER, not STALLED.
import fs from "node:fs";
import path from "node:path";
import nodeModule, {createRequire} from "node:module";

export const LONG_TIMER_MS = 60_000;
const episode = String(process.env.TQP_LONG_TIMER_EPISODE || ""), stage = String(process.env.TQP_LONG_TIMER_STAGE || "");
const file = /^EP\d{3}$/.test(episode) && /^P(?:0\d|1[0-3])$/.test(stage)
  ? path.join(process.cwd(), "build", "runtime", "stage_checkins", episode, `${stage}.timers.jsonl`) : null;
const seen = new Set();

function report(kind, delay) {
  const stack = String(new Error().stack || "").split("\n").slice(3, 13).map(line => line.trim());
  const site = stack.find(line => !line.includes("node:internal") && !line.includes("long_timer_audit.mjs")) || stack[0] || "unknown";
  const key = `${kind}:${delay}:${site}`;
  // Every long timer is recorded (the stage check-in reads when it fires); the stderr line is once per call site.
  if (!seen.has(key)) { seen.add(key); try { process.stderr.write(`LONG_TIMER ${stage || "?"} ${kind} ${delay}ms ${site}\n`); } catch {} }
  if (!file) return;
  try { fs.mkdirSync(path.dirname(file), {recursive: true}); fs.appendFileSync(file, `${JSON.stringify({schemaVersion: 1, kind: "LongTimerV1", at: new Date().toISOString(), firesAt: new Date(Date.now() + delay).toISOString(), pid: process.pid, timer: kind, delayMs: delay, stack})}\n`); } catch {}
}

if (!globalThis.__tqpLongTimerAudit) {
  globalThis.__tqpLongTimerAudit = true;
  for (const kind of ["setTimeout", "setInterval"]) {
    const original = globalThis[kind];
    const wrapped = function (callback, delay, ...args) {
      const ms = Number(delay);
      if (Number.isFinite(ms) && ms >= LONG_TIMER_MS) report(kind, ms);
      return original.call(this, callback, delay, ...args);
    };
    Object.defineProperties(wrapped, Object.getOwnPropertyDescriptors(original));
    globalThis[kind] = wrapped;
  }
  // `import {setTimeout} from "node:timers"` and timers/promises must not bypass the audit.
  const require = createRequire(import.meta.url), timers = require("node:timers"), timersPromises = require("node:timers/promises");
  timers.setTimeout = globalThis.setTimeout; timers.setInterval = globalThis.setInterval;
  const sleep = timersPromises.setTimeout;
  timersPromises.setTimeout = function (delay, ...args) { const ms = Number(delay); if (Number.isFinite(ms) && ms >= LONG_TIMER_MS) report("timers/promises.setTimeout", ms); return sleep.call(this, delay, ...args); };
  nodeModule.syncBuiltinESMExports();
}
