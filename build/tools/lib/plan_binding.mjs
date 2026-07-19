// PLAN-BINDING VERIFICATION (2026-07-19, EP001 timing-drift incident remediation).
//
// media_plan.json's timelineStartSec/EndSec (and the "At X-Y seconds..." prose that echoes them)
// are DERIVED planning data, not sourcing content -- they describe WHEN a shot appears, never
// WHAT it must show. Every producer/reviewer downstream of S09 (candidate sourcing, owned-library
// review, generated-media review, census) binds its output to media_plan.json via a raw whole-file
// sha256 so a plan cannot be silently swapped for a different one after sourcing/review happened.
// That is correct for content changes (a different subject, query, mustShow/mustAvoid) but wrong
// for a TIMING-ONLY correction: it forces a full, wasteful re-source/re-review of already-correct
// content just because a downstream timing bug (segment-boundary drift against the real narration
// transcript -- see build/tools/lib/transcript_cue.mjs) needed fixing upstream.
//
// This module is the single source of truth for "does this record still legitimately bind to the
// current plan." A record binds if EITHER:
//   1. Its recorded planSha256 matches the plan file's raw sha256 (unchanged plan, the original
//      strict check, unaffected by anything below), OR
//   2. Its recorded planContentSha256 matches the plan's SOURCING-RELEVANT content hash (every
//      field except timelineStartSec/EndSec and the timing prose in narrativeContext/intendedUse)
//      -- i.e. the plan changed, but only in ways that cannot affect what was searched, reviewed,
//      or selected.
// A producer that has never recorded planContentSha256 falls back to strict-only (no silent
// weakening of old records); only records that explicitly carry a validly-computed content hash
// get the allowance. Every producer listed below must call stampPlanBinding() when writing a new
// planSha256 field, so the allowance is available going forward for any future timing fix.
import fs from "node:fs";
import crypto from "node:crypto";

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const TIMING_PREFIX = /^At [\d.]+-[\d.]+ seconds/;

function normalizeItem(item) {
  const clone = { ...item };
  delete clone.timelineStartSec;
  delete clone.timelineEndSec;
  if (typeof clone.narrativeContext === "string") clone.narrativeContext = clone.narrativeContext.replace(TIMING_PREFIX, "At <timing> seconds");
  if (typeof clone.intendedUse === "string") clone.intendedUse = clone.intendedUse.replace(TIMING_PREFIX, "At <timing> seconds");
  return clone;
}

// Sourcing-relevant content hash: identical for two plans that differ ONLY in per-item timing
// fields and the timing prose that echoes them. Any other field difference (beatId, queries,
// mustShow, mustAvoid, mediaType, tier, fallbackLadder, ...) changes this hash, so a genuine
// content change is never masked by the allowance.
export function planContentHash(plan) {
  const normalized = { ...plan, items: (plan.items || []).map(normalizeItem) };
  return sha(Buffer.from(JSON.stringify(normalized)));
}

export function planContentHashFile(planPath) {
  return planContentHash(JSON.parse(fs.readFileSync(planPath, "utf8")));
}

export function sha256File(planPath) {
  return sha(fs.readFileSync(planPath));
}

// { planSha256, planContentSha256 } to stamp onto any new record a producer writes.
export function stampPlanBinding(planPath) {
  return { planSha256: sha256File(planPath), planContentSha256: planContentHashFile(planPath) };
}

// record: any object carrying { planSha256, planContentSha256? }. Returns true if the record
// still legitimately binds to the plan currently on disk at planPath.
export function planBindingValid(record, planPath) {
  if (!record || !fs.existsSync(planPath)) return false;
  if (record.planSha256 === sha256File(planPath)) return true;
  if (record.planContentSha256 && record.planContentSha256 === planContentHashFile(planPath)) return true;
  return false;
}
