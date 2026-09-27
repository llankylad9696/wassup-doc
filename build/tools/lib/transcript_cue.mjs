// SHARED TRANSCRIPT CUE-RESOLUTION LIBRARY (2026-07-19, EP001 timing-drift incident remediation).
//
// The former planner derived every section?s start/end directly from
// AssemblyAI's raw segment boundaries (segment[i].start = section[i].start), on the unverified
// assumption that one transcript segment == one script section. It doesn't: AssemblyAI segments
// on silence, not on editorial structure. Segment 0 alone (0.2s-121.9s) contained BOTH the entire
// hook AND all of item 10's narration merged together, because there is no pause between them in
// the real recording. Every downstream timestamp (media plan, census, 194-beat storyboard,
// data.mjs) inherited drift up to 74 seconds because nothing ever cross-checked a section's
// assumed start against what the narrator is actually saying at that timestamp.
//
// THE FIX: the ONLY legitimate source of a section/item/beat's real timeline position is a cue
// (the narrator's actual words) located by literal search in the transcript's word-level
// timestamps -- never a segment index, never an equal subdivision, never an estimate. This module
// is the single, shared implementation of that search, used by every tool that needs to bind a
// timestamp to truth (author_media_plan_generic_impl.mjs, snap_timestamps.mjs, verify_transcript_sync.mjs,
// validate_media_plan.mjs). Duplicating this logic per-tool is exactly how the incident's root
// cause (a formatting/assumption bug in exactly one of several near-identical implementations)
// happens again -- there must be one implementation, gate-tracked, that every caller shares.
import fs from "node:fs";
import crypto from "node:crypto";

// Loads word-level timestamps from an AssemblyAI-shaped transcript. Throws loudly if the
// transcript has no word-level data -- a segment-only transcript cannot verify anything and must
// never be silently treated as sufficient.
export function loadWords(transcriptPath) {
  const raw = fs.readFileSync(transcriptPath);
  const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 16);
  const transcript = JSON.parse(raw.toString("utf8"));
  const words = [];
  if (Array.isArray(transcript.segments)) {
    for (const seg of transcript.segments) {
      if (!Array.isArray(seg.words) || !seg.words.length)
        throw new Error(`transcript segment ${seg.id ?? "?"} has no word-level timestamps -- cannot cue-verify against a segment-only transcript`);
      for (const w of seg.words) {
        const text = (w.word || "").trim();
        if (text) words.push({ text, norm: norm(text), start: w.start, end: w.end });
      }
    }
  } else if (Array.isArray(transcript.transcription)) {
    for (const seg of transcript.transcription) for (const tok of (seg.tokens || [])) {
      const text = (tok.text || "").trim();
      if (text && !text.startsWith("[")) words.push({ text, norm: norm(text), start: tok.offsets.from / 1000, end: tok.offsets.to / 1000 });
    }
  } else {
    throw new Error(`unrecognized transcript format at ${transcriptPath} (no segments[] or transcription[])`);
  }
  if (!words.length) throw new Error(`transcript at ${transcriptPath} produced zero words`);
  return { words, hash, durationSec: words.at(-1).end };
}

export const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

// digit <-> spoken-number equivalence (covers ranked-list item counts)
//
// COVERAGE (2026-08-06): the round tens through ninety, plus hundred, were added -- the map stopped
// at twenty and thirty, so a channel counting to fifty had "fifty" and "50" as unequal tokens.
//
// SPACE-SEPARATED COMPOUNDS ARE STILL NOT COVERED, deliberately: "twenty five" tokenizes to two
// tokens and can never equal the single token "25", because equivalence here is per-token and
// findCue matches token by token. Handling it needs multi-token lookahead in findCue, which is a
// real change to the matcher rather than an entry in this table -- so it is left undone rather
// than half-done. It is safe to leave: an unmatched cue makes findCue return null and resolveCue
// THROW, so the run stops with a named unresolved cue for the author to reword. It never silently
// mis-times a beat, which is the failure this module's "never a best-effort guess" rule exists to
// prevent.
//
// HYPHENATED compounds ARE covered (2026-08-07), because they are a single token: a transcript
// saying "twenty-one" normalizes to "twentyone", and a cue written "twenty-one" normalizes the
// same way, so one table entry resolves both against "21". snap_timestamps.mjs carried a private
// copy of this table with twentyone..twentyfive but none of the round tens above thirty, while
// this table had the round tens but no hyphenated compounds at all -- neither was a superset of
// the other, which is what happens when one table is maintained in two places. The compounds are
// generated across the whole 21-99 range rather than transcribed, so the range cannot be partial.
const NUM_WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100 };
for (const [tens, tensValue] of [["twenty", 20], ["thirty", 30], ["forty", 40], ["fifty", 50], ["sixty", 60], ["seventy", 70], ["eighty", 80], ["ninety", 90]]) {
  for (const [ones, onesValue] of [["one", 1], ["two", 2], ["three", 3], ["four", 4], ["five", 5], ["six", 6], ["seven", 7], ["eight", 8], ["nine", 9]]) {
    NUM_WORDS[`${tens}${ones}`] = tensValue + onesValue;
  }
}
const canon = (n) => { const v = NUM_WORDS[n]; return v != null ? String(v) : n; };
// AssemblyAI often changes possessive spelling at named entities ("Thomas'" ->
// "Thomas's").  Treat the one trailing-s variation as equivalent, matching the
// bounded extension rule used by the entity manifest; do not introduce general
// fuzzy matching or multi-token number guesses.
// The narration voice is en-GB, so ASR writes British spellings ("travelled", "colour", "centre", "organise")
// while scripts may use American ones (Video 1 S09: "Heat traveled with the men underground" never matched,
// 2026-09-27). A fixed regional-variant canon, not fuzzy matching: a doubled l before -ed/-ing/-er, -our/-or,
// -ise/-ize (and -ised/-ising/-isation), -tre/-ter, -ogue/-og.
const regional = (t) => String(t)
  .replace(/([aeiou])ll(ed|ing|er|ers)$/, "$1l$2")
  .replace(/^(.{3,})our(s|ed|ing|ful|ite|ites)?$/, "$1or$2")
  .replace(/is(e|ed|es|ing|ation|ations)$/, "iz$1")
  .replace(/tre(s)?$/, "ter$1")
  .replace(/ogue(s)?$/, "og$1");
const eq = (a, b) => a === b || a === `${b}s` || b === `${a}s` || canon(a) === canon(b) || (a.length > 3 && b.length > 3 && regional(a) === regional(b));

export const tokenize = (phrase) => phrase.toLowerCase().split(/\s+/).map(norm).filter(Boolean);

// Finds cueTokens in words[] starting the search at fromIdx (ordered search -- callers walk cues
// chronologically so a later cue can never match an earlier position). Fuzzy: allows 1 skipped
// transcript word inside the phrase (filler/mis-split). Returns {idx, endIdx} or null -- NEVER a
// best-effort/nearest guess; an unresolved cue must be treated as a hard failure by the caller.
export function findCue(words, cueTokens, fromIdx = 0) {
  // An empty (or whitespace-only-tokenized) cue must never match: with cueTokens.length===0 the
  // while loop below never runs and `matched===cueTokens.length` is trivially 0===0, so without
  // this guard an empty cue would silently return a bogus {idx:fromIdx,endIdx:fromIdx-1} hit
  // instead of failing closed, per this module's own documented "never a best-effort guess" rule.
  if (!cueTokens.length) return null;
  for (let i = fromIdx; i < words.length; i++) {
    let wi = i, matched = 0, skips = 0;
    while (matched < cueTokens.length && wi < words.length) {
      if (eq(words[wi].norm, cueTokens[matched])) { matched++; wi++; }
      else if (matched > 0 && skips < 1) { skips++; wi++; }
      else break;
    }
    if (matched === cueTokens.length) return { idx: i, endIdx: wi - 1 };
  }
  return null;
}

// Resolves a single cue phrase to its real word-start time. Throws (does not return null) so
// every caller is forced to handle an unresolved cue as a hard failure, never a silent skip.
export function resolveCue(words, cue, fromIdx = 0) {
  const hit = findCue(words, tokenize(cue), fromIdx);
  if (!hit) throw new Error(`cue not found: "${cue}" (searched from t=${words[fromIdx]?.start?.toFixed(1) ?? 0}s)`);
  return {
    startSec: Math.round(words[hit.idx].start * 100) / 100,
    endIdx: hit.endIdx,
    matchedWords: words.slice(hit.idx, hit.endIdx + 1).map(w => w.text).join(" "),
  };
}

// Resolves an ordered list of {id, cue} anchors to real timestamps, enforcing that each match
// occurs strictly after the previous one (chronological order is part of the truth check -- a
// cue matching OUT of order means the cue text is wrong, not that the search should keep going).
export function resolveOrderedCues(words, anchors) {
  const resolved = [];
  let searchFrom = 0;
  for (const a of anchors) {
    const r = resolveCue(words, a.cue, searchFrom);
    resolved.push({ id: a.id, cue: a.cue, startSec: r.startSec, matchedWords: r.matchedWords });
    searchFrom = r.endIdx + 1;
  }
  return resolved;
}

// Piecewise-linear time warp: given ordered (oldTime, newTime) anchor pairs, returns a function
// mapping any old-timeline time to its corrected new-timeline time by linear interpolation
// between the nearest anchors. Used to correct every already-computed timestamp derived from
// stale (wrong-boundary) planning data without re-deriving each one individually -- the anchors
// ARE the individually-verified truth; everything between two anchors inherits their correction
// proportionally, exactly preserving already-reviewed relative ordering and spacing.
export function buildWarp(anchorPairs) {
  if (!Array.isArray(anchorPairs) || !anchorPairs.length) throw new Error("buildWarp requires at least one anchor pair -- cannot warp with zero anchors");
  const sorted = anchorPairs.slice().sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] <= sorted[i - 1][0]) throw new Error(`warp anchors not strictly increasing in old-time: ${sorted[i - 1][0]} -> ${sorted[i][0]}`);
    if (sorted[i][1] < sorted[i - 1][1]) throw new Error(`warp anchors not monotonic in new-time: ${sorted[i - 1][1]} -> ${sorted[i][1]}`);
  }
  return function warp(t) {
    if (t <= sorted[0][0]) return sorted[0][1];
    for (let i = 1; i < sorted.length; i++) {
      if (t <= sorted[i][0]) {
        const [d0, s0] = sorted[i - 1], [d1, s1] = sorted[i];
        const f = d1 === d0 ? 0 : (t - d0) / (d1 - d0);
        return Math.round((s0 + f * (s1 - s0)) * 100) / 100;
      }
    }
    return sorted.at(-1)[1];
  };
}
