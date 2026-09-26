// SHARED FRESHNESS STAMP/CHECK (2026-07-27). One generic staleness pattern, reused for every
// "must be re-verified against real external state weekly" concern in this project: LLM provider
// capabilities (D5), media/API provider docs+live-probes, and HyperFrames skill currency. Before
// this file each concern would have grown its own copy of "read a date, compare to now, warn past
// 7 days, fail past 30" -- build/tools/CLAUDE.md's own rule is that repeated constants/logic
// belong in lib/, not copied per-tool.
import fs from "node:fs";
import crypto from "node:crypto";
import {renameWithRetry} from "./files.mjs";

export const DEFAULT_WARN_DAYS = 7;
export const DEFAULT_FAIL_DAYS = 30;

/**
 * Read a JSON stamp file's freshness. Returns {status: "missing"|"ok"|"warn"|"fail", ageDays?}.
 * `dateField` is the property holding an ISO date string (default "reviewedAt").
 */
export function checkStampFreshness(file, { dateField = "reviewedAt", warnDays = DEFAULT_WARN_DAYS, failDays = DEFAULT_FAIL_DAYS } = {}) {
  if (!fs.existsSync(file)) return { status: "missing" };
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch { return { status: "fail" }; }
  if (!doc || typeof doc !== "object") return { status: "fail" };
  const raw = doc[dateField];
  // A stamp file that exists but carries no date is unevaluatable, not un-stamped: callers treat
  // "missing" as a benign first-run state, so returning it here would let a half-written stamp
  // pass the freshness gate forever. Only an absent FILE is "missing".
  if (!raw) return { status: "fail" };
  const ageDays = (Date.now() - new Date(raw).getTime()) / 86400000;
  if (!Number.isFinite(ageDays)) return { status: "fail" };
  if (ageDays > failDays) return { status: "fail", ageDays };
  if (ageDays > warnDays) return { status: "warn", ageDays };
  return { status: "ok", ageDays };
}

/** Write/merge a freshness stamp (dateField=now) into a JSON file, preserving its other content. */
export function stampFreshness(file, { dateField = "reviewedAt", extra = {} } = {}) {
  let doc = {};
  try { const parsed = JSON.parse(fs.readFileSync(file, "utf8")); if (parsed && typeof parsed === "object") doc = parsed; } catch { /* fresh file */ }
  doc[dateField] = new Date().toISOString().slice(0, 10);
  Object.assign(doc, extra);
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`);
  renameWithRetry(tmp, file, {removeSourceOnFailure: true});
  return doc;
}
