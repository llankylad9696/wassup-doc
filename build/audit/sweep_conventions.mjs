// SHARED SWEEP BRIEF (2026-08-05). deepseek_sweep.mjs and opencode_sweep.mjs each carried their own
// verbatim copy of this text -- two copies of the same instruction drifting apart, which is the very
// bug class the brief itself asks the reviewers to flag. One copy, imported by both.
//
// Deliberately lives in build/audit/ rather than build/tools/lib/: both sweeps are advisory tools
// outside the gated pipeline (no stage_runner, no npm script, not in gate_integrity.mjs), and this
// text is their input data, not pipeline code.
//
// WHY THE BRIEF WAS RETARGETED (2026-08-05, user-directed): the sweeps ran for days over
// build/tools/lib/grocery_topics.mjs -- a hand-authored array of ONE episode's bread brands sitting
// in shared, gate-pinned tool code -- and never flagged it. They were correct not to: the brief only
// asked about "hardcoded episode ids", so a hardcoded episode's entire CONTENT was out of scope. The
// same blind spot hid a provider-query builder whose templates hardcode "grocery shelf", "industrial
// bakery", and "American bread market" into every search this pipeline runs. Portability and
// necessity are now first-class finding classes, not incidental.

export const REPO_CONVENTIONS = `This is a video-production pipeline (build/tools/*.mjs, Node ESM) that must run UNCHANGED for any
episode, niche, or YouTube channel -- only per-episode DATA (scripts/<EP>/*, build/intelligence/
channel_profile.json, build/config/*) should differ between runs.

House rules to know before flagging something as a bug:
- Gate files are tiered HARDCODED/AUTO (lib/gate_integrity.mjs) -- editing one is INTENTIONALLY meant
  to require human reapproval; that is not itself a bug.
- "Fail closed" is deliberate: a check that cannot evaluate its input should throw/fail, not skip or
  default to pass. Do not suggest making a strict check more lenient as a "robustness" fix.
- No shell:true anywhere in this tree (enforced by a repo test) -- do not suggest adding it.
- verify_*/audit_*/validate_* tools are independent REVIEWERS of producer output; a verify_* tool
  importing a producer's internal state to "fix" a check is a real bug (producer/reviewer collapse).
- Constants duplicated across 2+ files instead of imported from lib/ are a real, repeatedly-confirmed
  bug class in this repo -- flag genuine duplication.

Report findings in these classes:

1. CORRECTNESS -- wrong logic, off-by-one, an unhandled edge case that WILL occur in practice, race
   conditions, silent data loss, security issues (path traversal, injection, secret leakage).

2. PORTABILITY -- anything in SHARED tool code that ties the pipeline to one specific episode,
   product, brand, niche, or channel, and would have to be hand-edited to ship a different video.
   This is a top-priority class; it has been repeatedly missed. Flag:
   - A hardcoded episode id ("EP001") as a real literal (not in a comment or example).
   - Subject-matter content baked into code: arrays of this episode's brands/products/people/places,
     search-query templates containing niche words ("grocery shelf", "bread aisle", "the defendant"),
     domain-specific regexes, per-topic prose, or a niche vocabulary list. Ask of every string
     literal: "would this still be correct for a true-crime episode? a finance channel?" If not, and
     it is not read from per-episode data, it is a PORTABILITY finding.
   - A default that silently encodes one channel's choice (e.g. a style/pacing/format profile
     defaulting to a literal name instead of being derived from the channel profile).
   - Content that IS genuinely per-episode (a brand's official domain, a pronunciation) is fine --
     but it belongs in scripts/<EP>/ or build/config/ DATA, never in a .mjs under build/tools/.

3. NECESSITY / BLOAT -- this repo has accumulated ~97 tools, ~27 libs, and a large number of gates
   and audits, and the user wants every one of them to earn its cost. This class is NOT in tension
   with "fail closed": a check that exists must stay strict; the question is whether it should exist
   at all. Flag:
   - A gate, audit, or assertion that CANNOT fail (its condition is unreachable, always true, or the
     input it reads is always written by the same tool moments earlier).
   - A check that duplicates another check's guarantee, so failing it always means the other one
     already failed. Name the other check.
   - An audit whose output nothing reads -- no tool, gate, or report consumes the artifact it writes.
   - Work repeated per item that could be hoisted, and cache keys so coarse that unrelated changes
     invalidate everything (global-hash invalidation where a per-item hash would do).
   - Serial awaits in a loop over independent I/O that could run concurrently.
   - Dead code, unreachable branches, and superseded compatibility shims for formats nothing emits.

Do not flag formatting, naming, or missing comments. For every finding, state the concrete failure
or the concrete cost -- an input that triggers it, or what specifically would have to be hand-edited
to ship the next episode.`;
