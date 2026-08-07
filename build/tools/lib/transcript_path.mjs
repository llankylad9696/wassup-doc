// CANONICAL TRANSCRIPT PATH RESOLVER (2026-08-07, Phase 2.1).
//
// THE INCIDENT. transcribe_aai.mjs always writes audio.json. Its own header states the rule
// plainly at line 189: the transcript is emitted "regardless of the source audio file's own
// name", because the contract every downstream tool reads is a fixed filename, not a mirror of
// whatever the operator called the mp3. Nine call sites nonetheless hand-built
// videos/<EP>/build/transcript/TH_Converted.json -- a path the producer has never once written.
//
// Two distinct failures came out of that single mismatch:
//
//   1. HARD FAILURE. gen.mjs:435 constructed the dead path and threw "gen: mandatory transcript
//      missing" when it was absent. Since reset_episode.mjs clears videos/<EP>/ by design, that
//      is the state at the start of every episode -- so `npm run gen` could not succeed at all.
//
//   2. SILENT WRONG DATA, which is worse. audit_all.mjs, audit_crossref.mjs and youtube_meta.mjs
//      each carried a candidate list that did include audio.json, so they recovered -- but they
//      listed the legacy name FIRST. A stale TH_Converted.json left behind by a hand-run would
//      therefore shadow the transcript the producer had just written, and every timestamp derived
//      from it would be quietly wrong. This module inverts that: canonical always wins.
//
// pipeline.contract.mjs:64-69 had already hit and fixed this exact class of bug for its own
// transcribe postcondition, recording that the check "was dead: it either always failed or was
// never actually reached in a real run". One shared resolver is the fix for the remaining sites;
// build/tools/CLAUDE.md's standing rule is that two copies of one lookup is this repo's most
// repeated defect, and this was nine.
//
// FAIL-CLOSED. resolveTranscript throws rather than returning null. A missing transcript is never
// a condition a caller should be able to shrug off -- every consumer of this path derives
// timestamps, and a skipped check reads identically to a passing one.
import fs from "node:fs";
import path from "node:path";

// What transcribe_aai.mjs writes. Changing this without changing the producer reintroduces the
// entire defect above, so the test asserts the two agree.
export const CANONICAL_BASENAME = "audio.json";

// Recognised only for migration, in priority order after the canonical name. TH_Converted.json is
// the filename nine consumers wrongly expected; audio.wav.json predates the current producer.
// These are read if present, never written, and always reported via `legacy: true` so a caller can
// warn. Removing a name here is a breaking change for any episode tree still holding one.
export const LEGACY_BASENAMES = Object.freeze(["TH_Converted.json", "audio.wav.json"]);

export function transcriptDir(root, episode) {
  const ep = String(episode || "").trim();
  if (!ep) throw new Error("transcript_path: no episode id given -- refusing to build videos//build/transcript. Pass the episode explicitly or resolve it via lib/stage_journal.mjs episodeFrom().");
  return path.join(root, "videos", ep, "build", "transcript");
}

export function canonicalTranscriptPath(root, episode) {
  return path.join(transcriptDir(root, episode), CANONICAL_BASENAME);
}

/** Every path this resolver would consider, canonical first. Exported for error messages and for
 *  callers (audit_all) that report which candidates they inspected. */
export function transcriptCandidates(root, episode) {
  const dir = transcriptDir(root, episode);
  return [path.join(dir, CANONICAL_BASENAME), ...LEGACY_BASENAMES.map((name) => path.join(dir, name))];
}

/**
 * Resolve the one transcript a stage should read.
 *
 * @param {string} root project root
 * @param {string} episode episode id, e.g. from episodeFrom()
 * @param {{explicit?: string}} [options] explicit overrides everything (snap_timestamps --transcript)
 * @returns {{path: string, legacy: boolean, explicit: boolean, basename: string}}
 * @throws when nothing resolves, naming the episode and every path tried
 */
export function resolveTranscript(root, episode, { explicit = "" } = {}) {
  const override = String(explicit || "").trim();
  if (override) {
    const resolved = path.isAbsolute(override) ? override : path.join(root, override);
    // An explicit --transcript that does not exist is an operator error. Falling back to the
    // canonical path here would hide a typo behind a file that happens to work, and the run would
    // silently use a different transcript than the one the operator named.
    if (!fs.existsSync(resolved)) {
      throw new Error(`transcript_path: the transcript given explicitly does not exist: ${resolved}. Fix the path or drop the override to use the episode's own transcript.`);
    }
    return { path: resolved, legacy: false, explicit: true, basename: path.basename(resolved) };
  }

  const candidates = transcriptCandidates(root, episode);
  for (const [index, candidate] of candidates.entries()) {
    if (!fs.existsSync(candidate)) continue;
    return { path: candidate, legacy: index > 0, explicit: false, basename: path.basename(candidate) };
  }

  const tried = candidates.map((candidate) => `  - ${path.relative(root, candidate).split("\\").join("/")}`).join("\n");
  throw new Error(
    `transcript_path: no transcript for ${episode}. Tried:\n${tried}\n` +
    `Run: npm run transcribe -- <audio.mp3> --language <lang> --output_dir videos/${episode}/build/transcript/\n` +
    `(the producer always writes ${CANONICAL_BASENAME}; the other names are recognised only for migration)`,
  );
}

/** Non-throwing probe for callers that legitimately branch on absence -- e.g. a status reporter
 *  that must still print the rest of its report. Anything that DERIVES TIMING must use
 *  resolveTranscript instead, so a missing transcript stops the run. */
export function findTranscript(root, episode, options = {}) {
  try { return resolveTranscript(root, episode, options); }
  catch { return null; }
}
