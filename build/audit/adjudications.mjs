// FALSE-POSITIVE ADJUDICATIONS (2026-08-06).
//
// THE GAP THIS CLOSES. outstanding_findings.mjs decides a finding is CURRENT when the file's bytes
// have not changed since the review that produced it. Its header states the design intent plainly:
// "no separate resolution ledger to keep in sync, and no way to mark something done without actually
// touching the code." That is exactly right for a REAL bug -- fixing it changes the bytes, so "fixed"
// and "no longer outstanding" are the same fact and nobody can mark work done that was not done.
//
// It has one blind spot, and the 2026-08-06 triage hit it hard: a finding that is simply WRONG. Six
// of the day's findings described code that was already correct --
//   - lib/transcript_cue.mjs "w.word should be w.text": transcribe_aai.mjs normalises text->word on write
//   - tts_ai33.mjs "ABBREV_SENTINEL is a space": it is U+0000; rendered output shows NUL as a space
//   - audit_content_dupe.mjs "regex needs an exact class": the boundary is after the name, not before the quote
//   - lib/stage_context.mjs "NaN age makes the check always fail": it fails CLOSED, which is correct
//   - stage_status.mjs "missing pin falsely reported as drift": gate_integrity treats an unpinned
//     HARDCODED file as drift deliberately, so the message is accurate
//   - llm_review_frames.mjs "hardcoded image/png": audit_semantic_frames writes every frame as .png
// None can be cleared by editing, because there is nothing to edit. Under the rule above they stay
// "current" forever, the sweep loop refuses to advance, and the only way out is a cosmetic edit --
// which is the dishonest bookkeeping the design was built to prevent, arrived at from the other side.
//
// WHY THIS DOES NOT REOPEN THAT HOLE. An adjudication is not "resolved", it is "reviewed and judged
// not a defect", and it is bound to the same evidence the finding was:
//   1. It records the file's sha256 AT ADJUDICATION TIME. Change the file and every adjudication on
//      it lapses automatically -- the code the judgement was about no longer exists, so the judgement
//      does not survive it. This is the same rule that makes a real fix clear a real finding.
//   2. It records a substantive `because`. A bare "not a bug" is rejected (MIN_REASON_CHARS), so the
//      register cannot be used to wave findings through without stating what was actually checked.
//   3. It matches on a normalised excerpt of the finding text, not on the file alone -- adjudicating
//      one claim about a file leaves every other claim about that file outstanding.
//   4. It is a committed artifact. Every dismissal is in git history with its reason and its author,
//      reviewable exactly like a code change.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const ADJUDICATIONS_REL = "build/audit/false_positive_adjudications.json";
const MIN_REASON_CHARS = 40;

/** Findings are prose that varies in whitespace and severity punctuation between sweeps. Match on a
 *  lowercased, collapsed, punctuation-stripped form so the same claim is recognised across both. */
export function normalizeClaim(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/\*\*/g, " ")
    .replace(/\[[^\]]*\]/g, " ")   // drop "[high, line 60]" -- a line number shift is not a new claim
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function claimKey(text) {
  return crypto.createHash("sha256").update(normalizeClaim(text)).digest("hex").slice(0, 16);
}

/** Does this finding LINE state the adjudicated CLAIM?
 *
 *  Containment, not equality (2026-08-06). A finding line carries a severity label the stored claim
 *  does not -- "- **[high, line 44] CORRECTNESS**: Segment word extraction uses..." normalises to
 *  "correctness segment word extraction uses...", so hash equality missed every entry on the first
 *  attempt. Line numbers also drift as files are edited above the finding.
 *
 *  Over-suppression is bounded by three things: the claim texts are long and specific (a stored claim
 *  shorter than MIN_CLAIM_CHARS is rejected), a match still requires the file's bytes to be unchanged,
 *  and matching is per-line so only the adjudicated claim is dropped. */
const MIN_CLAIM_CHARS = 60;
export function lineStatesClaim(line, normalizedClaim) {
  return normalizeClaim(line).includes(normalizedClaim);
}

export function readAdjudications(root) {
  const file = path.join(root, ADJUDICATIONS_REL);
  if (!fs.existsSync(file)) return [];
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`adjudications: ${ADJUDICATIONS_REL} is unreadable (${error.message}). Fix or delete it -- a corrupt register must not silently suppress nothing OR everything.`); }
  const rows = Array.isArray(doc) ? doc : (doc.adjudications || []);
  if (!Array.isArray(rows)) throw new Error(`adjudications: ${ADJUDICATIONS_REL} has no adjudications[] array`);
  return rows;
}

/** Which adjudications still hold, given the files' CURRENT bytes.
 *  @returns {{live: Map<string, string[]>, lapsed: Array}} live maps file -> normalized claim texts. */
export function activeAdjudications(root) {
  const live = new Map();
  const lapsed = [];
  for (const row of readAdjudications(root)) {
    const rel = String(row.file || "");
    const because = String(row.because || "").trim();
    if (!rel || !row.claim) continue;
    if (because.length < MIN_REASON_CHARS) {
      throw new Error(`adjudications: the entry for ${rel} has a "because" of ${because.length} characters. State what was actually checked and why the finding is wrong (minimum ${MIN_REASON_CHARS}) -- an unexplained dismissal is indistinguishable from ignoring a real bug.`);
    }
    const normalized = normalizeClaim(row.claim);
    if (normalized.length < MIN_CLAIM_CHARS) {
      throw new Error(`adjudications: the entry for ${rel} has a claim of only ${normalized.length} normalized characters. Claims are matched by containment, so a short one would suppress unrelated findings -- quote the finding text in full.`);
    }
    const abs = path.join(root, rel);
    let sha = null;
    try { sha = crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex"); } catch { /* file gone */ }
    // The judgement was about specific bytes. Different bytes, no judgement.
    if (!sha || sha !== row.fileSha256) { lapsed.push({ ...row, reason: sha ? "file changed since adjudication" : "file no longer exists" }); continue; }
    // DEPENDS-ON (2026-08-06). Some judgements rest on state in ANOTHER file. "Parallelising these
    // requests is not worth the 429 risk" is only true while the provider is disabled in
    // build/config/provider_registry.json -- enable it and the reasoning expires, but the flagged
    // file's own bytes never changed, so the binding above would keep the adjudication alive on a
    // premise that is no longer true. Declaring the dependency makes it lapse with its premise.
    let dependencyBroken = null;
    for (const dep of row.dependsOn || []) {
      let depSha = null;
      try { depSha = crypto.createHash("sha256").update(fs.readFileSync(path.join(root, dep.file))).digest("hex"); } catch { /* gone */ }
      if (depSha !== dep.sha256) { dependencyBroken = dep.file; break; }
    }
    if (dependencyBroken) { lapsed.push({ ...row, reason: `the judgement depended on ${dependencyBroken}, which has changed` }); continue; }
    if (!live.has(rel)) live.set(rel, []);
    live.get(rel).push(normalized);
  }
  return { live, lapsed };
}
