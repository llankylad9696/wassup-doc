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
// A record binds to the plan currently on disk if ANY of:
//   1. Its recorded planSha256 matches the plan file's raw sha256 (unchanged plan, the original
//      strict check, unaffected by anything below).
//   2. Its recorded planContentSha256 matches the plan's SOURCING-RELEVANT content hash (every
//      field except timelineStartSec/EndSec and the timing prose that echoes them) -- for records
//      a producer stamps going forward via stampPlanBinding().
//   3. build/plan_supersessions.json records that record.planSha256 belonged to a plan version
//      that was superseded by a content-preserving timing correction reaching the CURRENT plan --
//      for records that already existed before this mechanism did and cannot be re-stamped
//      in place (re-stamping candidates.json etc. would change ITS bytes and invalidate whatever
//      else hash-binds to IT, e.g. review_attestation.json's candidateFileSha256 -- the same
//      cascading-invalidation problem one layer down). Each ledger entry names a committed
//      snapshot of the superseded plan; nothing here trusts the ledger's own claim that content
//      didn't change -- planContentHash is independently recomputed from the snapshot and the
//      live plan and compared, every time.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const sha = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const TIMING_PREFIX = /^At [\d.]+-[\d.]+ seconds/;
const LEDGER_REL = "build/plan_supersessions.json";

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

function findRoot(startDir) {
  let dir = startDir;
  for (let i = 0; i < 8; i++) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return process.cwd();
}

// Looks up build/plan_supersessions.json for an entry proving record.planSha256 belonged to a
// plan version whose committed snapshot has the SAME sourcing-relevant content as the plan
// CURRENTLY on disk. This is deliberately a direct content-hash comparison (snapshot vs current
// file), not a hash-chain walk: planContentHash is invariant to any number of further timing-only
// edits, so ONE ledger entry (the plan's true original, pre-any-correction snapshot) legitimately
// covers every subsequent timing-only correction forever, not just the one that motivated it.
// (An earlier version of this function required a fresh ledger entry per edit via exact-hash
// chain-walking -- wrong, since it re-introduced the exact wasteful-re-source problem this
// mechanism exists to avoid the moment a SECOND timing fix was needed. Fixed same day.)
// Nothing here trusts the ledger's own claim that content didn't change -- planContentHash is
// independently recomputed from the snapshot and the live plan and compared, every time.
function supersessionCovers(record, planPath, root) {
  const ledgerPath = path.join(root, LEDGER_REL);
  if (!fs.existsSync(ledgerPath)) return false;
  let ledger;
  try { ledger = JSON.parse(fs.readFileSync(ledgerPath, "utf8")); } catch { return false; }
  if (!Array.isArray(ledger)) return false;

  const hop = ledger.find((e) => e && e.fromPlanSha256 === record.planSha256);
  if (!hop) return false;
  const snapshotPath = path.resolve(root, hop.fromSnapshot || "");
  const rootWithSep = root.endsWith(path.sep) ? root : root + path.sep;
  if (!snapshotPath.startsWith(rootWithSep)) return false; // ledger entry points outside the repo -- reject, never resolve
  try {
    // The startsWith check above is LEXICAL. statSync/readFileSync follow symlinks, so a link
    // committed inside the repo that resolves outside it passed that check and was then read and
    // hashed (2026-08-06). Resolve the real path and re-apply containment before touching the file;
    // realpathSync throws for a dangling link, which the catch below turns into a refusal.
    const realSnapshot = fs.realpathSync(snapshotPath);
    const realRoot = fs.realpathSync(root);
    const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    if (!realSnapshot.startsWith(realRootWithSep)) return false;
    if (!fs.statSync(realSnapshot).isFile()) return false; // malformed ledger entry (directory, etc.) -- fail closed, don't throw
    if (sha256File(realSnapshot) !== hop.fromPlanSha256) return false; // snapshot tampered or missing
    return planContentHashFile(realSnapshot) === planContentHashFile(planPath);
  } catch { return false; }
}

// record: any object carrying { planSha256, planContentSha256? }. Returns true if the record
// still legitimately binds to the plan currently on disk at planPath.
export function planBindingValid(record, planPath) {
  if (!record || !record.planSha256 || !fs.existsSync(planPath)) return false;
  if (record.planSha256 === sha256File(planPath)) return true;
  if (record.planContentSha256 && record.planContentSha256 === planContentHashFile(planPath)) return true;
  return supersessionCovers(record, planPath, findRoot(path.dirname(planPath)));
}
