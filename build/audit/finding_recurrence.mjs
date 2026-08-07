// FINDING RECURRENCE (2026-08-07, Phase 2.2).
//
// THE MEASUREMENT THIS EXISTS FOR. Five consecutive reviews of a byte-identical
// audit_content_dupe.mjs returned 2, 3, 1, 0, 3 findings. The file did not change between them. So
// a single review's output is not evidence that a defect exists -- it is one non-deterministic
// sample, and outstanding_findings.mjs was treating every sample as a fact that blocks the loop.
// That is how 217 findings across 115 files accumulated with only 1 of 10 spot-checked
// adjudications turning out to match a real defect.
//
// THE RULE. A finding is CONFIRMED once the same claim is raised by RECURRENCE_THRESHOLD
// independent reviews of the same bytes. Below that it is PROVISIONAL: recorded, visible in triage,
// but it does not hold the sweep loop hostage. Noise is uncorrelated across samples, so it rarely
// survives a second look; a real defect is in the code and is found again.
//
// "INDEPENDENT" MEANS A DISTINCT (sweep, review-instant) PAIR. Two sweeps agreeing counts as two --
// DeepSeek and an OpenCode model are different families, so cross-sweep agreement is stronger
// evidence than one model repeating itself, not weaker. The same sweep re-reviewing on a later pass
// also counts. What does not count is the same review being recorded twice.
//
// CLAIMS ARE MATCHED BY TOKEN OVERLAP, NOT TEXT EQUALITY. A re-review restates the same defect in
// different words; adjudications.mjs already learned this the hard way (its first implementation
// used substring containment and silently stopped matching within the hour). Reusing lineStatesClaim
// here means recurrence and adjudication agree on what "the same claim" means -- if they disagreed,
// a claim could be confirmed under one definition and adjudicated away under another.
//
// BYTES ARE PART OF THE KEY. Edit the file and its recurrence history is discarded, because the
// claims were about code that no longer exists. This is the same binding that makes a real fix clear
// a real finding, and it is what stops recurrence from becoming a way to accumulate credit against
// a file that has since been rewritten.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { claimKey, lineStatesClaim, normalizeClaim } from "./adjudications.mjs";

export const RECURRENCE_REL = "build/audit/finding_recurrence.json";
export const RECURRENCE_THRESHOLD = 2;

function ledgerPath(root) { return path.join(root, RECURRENCE_REL); }

export function readRecurrence(root) {
  const file = ledgerPath(root);
  if (!fs.existsSync(file)) return { schemaVersion: 1, files: {} };
  try {
    const doc = JSON.parse(fs.readFileSync(file, "utf8"));
    if (doc && typeof doc === "object" && doc.files && typeof doc.files === "object") return doc;
  } catch { /* fall through */ }
  // A corrupt ledger resets to empty rather than throwing. This is the one place in the sweep
  // machinery where failing open is right: losing recurrence history costs an extra confirming pass,
  // whereas refusing to run would take the whole sweep down over an advisory cache. Contrast
  // adjudications.mjs, which throws -- a corrupt SUPPRESSION register could hide real bugs.
  console.error(`finding_recurrence: ${RECURRENCE_REL} is unreadable -- starting fresh. Claims will need to recur again before they are confirmed.`);
  return { schemaVersion: 1, files: {} };
}

function writeRecurrence(root, doc) {
  const file = ledgerPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(doc, null, 2)}\n`);
  fs.renameSync(temp, file);
}

/**
 * Record one review's findings against the bytes they were made about.
 *
 * STRICTLY SYNCHRONOUS ON PURPOSE. Both sweeps run 25 concurrent workers; because there is no
 * `await` anywhere between the read and the rename, the event loop cannot interleave two calls and
 * the read-modify-write is atomic within the process. Introducing an async fs call here would
 * reintroduce lost updates that would look like flaky recurrence counts.
 *
 * @param {string} root
 * @param {{file: string, sha256: string, sweep: string, model?: string, at: string, findingLines: string[]}} review
 * @returns {{confirmed: number, provisional: number}} counts AFTER this review is folded in
 */
export function recordReview(root, { file, sha256, sweep, model = "", at, findingLines = [] }) {
  const doc = readRecurrence(root);
  const prior = doc.files[file];
  // Different bytes -- the previous claims were about code that is gone.
  const entry = prior && prior.sha256 === sha256 ? prior : { sha256, claims: [] };

  for (const line of findingLines) {
    const normalized = normalizeClaim(line);
    if (!normalized) continue;
    // Match against a claim already on record for these bytes. First match wins: the claim texts
    // are long and specific and the overlap threshold is high, so a line matching two stored claims
    // means they were near-duplicates of each other anyway.
    let claim = entry.claims.find((c) => lineStatesClaim(line, c.normalized));
    if (!claim) {
      claim = { key: claimKey(line), text: line, normalized, passes: [] };
      entry.claims.push(claim);
    }
    // Idempotent: re-recording the same review (a rerun, a replayed log) must not manufacture
    // recurrence out of one observation.
    if (!claim.passes.some((p) => p.sweep === sweep && p.at === at)) {
      claim.passes.push({ sweep, model, at });
    }
  }

  doc.files[file] = entry;
  writeRecurrence(root, doc);
  const confirmed = entry.claims.filter((c) => c.passes.length >= RECURRENCE_THRESHOLD).length;
  return { confirmed, provisional: entry.claims.length - confirmed };
}

/** @returns {{claims: Array}} the recorded claims for these exact bytes, or none if the file changed. */
export function claimsFor(root, file, sha256, doc = readRecurrence(root)) {
  const entry = doc.files[file];
  if (!entry || entry.sha256 !== sha256) return { claims: [] };
  return { claims: entry.claims };
}

/** How many independent reviews have stated this finding LINE, for these bytes. */
export function passCountFor(line, claims) {
  const claim = claims.find((c) => lineStatesClaim(line, c.normalized));
  return claim ? claim.passes.length : 0;
}

/**
 * Files carrying at least one claim that has not yet reached the threshold.
 *
 * THIS IS LOAD-BEARING, NOT INFORMATIONAL. Both sweeps skip a file whose bytes and brief are
 * unchanged since its last review. Without this list, a provisional claim could never gain a second
 * observation -- the file would be cached forever, the claim would sit below the threshold forever,
 * and recurrence-based confirmation would be a mechanism that never fires. The sweeps bypass their
 * cache for exactly these files, and only these.
 *
 * @returns {Map<string, string>} file -> sha256 the provisional claims are bound to
 */
export function filesAwaitingConfirmation(root) {
  const doc = readRecurrence(root);
  const out = new Map();
  for (const [file, entry] of Object.entries(doc.files)) {
    if (!entry?.claims?.length) continue;
    if (entry.claims.some((c) => c.passes.length < RECURRENCE_THRESHOLD)) out.set(file, entry.sha256);
  }
  return out;
}

/** Drop history for files whose bytes changed or that no longer exist. Pure housekeeping -- the
 *  stale entries are already ignored by claimsFor's sha check; this just stops the ledger growing
 *  without bound across a long remediation. */
export function pruneRecurrence(root) {
  const doc = readRecurrence(root);
  let removed = 0;
  for (const [file, entry] of Object.entries(doc.files)) {
    let live = null;
    try { live = fs.readFileSync(path.join(root, file)); } catch { /* gone */ }
    const sha = live ? crypto.createHash("sha256").update(live).digest("hex") : null;
    if (sha !== entry.sha256) { delete doc.files[file]; removed += 1; }
  }
  if (removed) writeRecurrence(root, doc);
  return removed;
}
