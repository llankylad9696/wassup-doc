// SYNTHETIC FIXTURE EPISODES (2026-08-07).
//
// WHY THIS EXISTS. Every stage downstream of sourcing needs a produced episode to run against, and
// producing one for real costs paid transcription, paid provider quota, paid model review and
// hours of wall clock. That made the whole lower half of the pipeline effectively untestable, so
// it was only ever exercised by shipping an episode -- which is how a defect in it gets found by
// an audience instead of a test. A synthetic episode gives the real stages real files to run on,
// with no network and no spend.
//
// WHY THIS MODULE IS A GUARD AND NOT A HELPER. A fixture generator fabricates exactly the things
// this pipeline's integrity rests on: media-review verdicts, rights evidence, provider identity,
// transcript timings. Those are the artifacts every provenance gate downstream trusts. A generator
// that could write them into a real episode would not be a test tool, it would be a forgery tool --
// it would let fabricated rights evidence reach a monetised upload. So the scope check lives in
// its own module, is imported by both the generator and the gates that must reject its output, and
// is deliberately narrow:
//
//   1. Fixture episodes occupy a RESERVED id range (the 900 series). The generator refuses to write
//      anything for an episode outside it. This is checked at the top of every entry point, not
//      once at startup, because a range check that runs in only one place is one refactor away
//      from not running at all.
//   2. Every artifact the generator writes carries SYNTHETIC_MARKER. Any gate that judges rights,
//      licensing or provenance can therefore recognise fabricated evidence positively, rather than
//      having to infer it from an episode number it may not have been given.
//   3. isSyntheticArtifact() is exported so those gates can refuse a synthetic artifact found in a
//      real episode -- the one direction that must never be tolerated. The reverse (a real asset
//      used in a fixture episode) is harmless and is not policed.
//
// The range is checked, the marker is stamped, and the two are independent: an artifact that has
// the marker but sits in a real episode is a hard failure, and so is a fixture episode artifact
// that lost its marker. Either one alone would be defeatable by a single mistake.
import fs from "node:fs";

// The reserved series is the 900s. It sits inside the pipeline's existing /^EP\d{3}$/ identity
// rule so fixture episodes need no special-casing anywhere else -- stage_journal, production_mode
// and the transcript resolver all accept them unmodified, which is the point: the stages under
// test must not be able to tell they are running on a fixture.
//
// The series digit is a constant and the pattern and human-readable label are DERIVED from it, so
// no concrete episode id is ever written as a literal in this repo's tooling. That is the standing
// "never hardcode an episode id" rule (build/tools/CLAUDE.md), which test_execution_blueprint.mjs
// enforces by sweeping for EP### literals -- and it caught this module's first draft, which spelled
// the bounds out longhand. Deriving them is the fix; an allow-list entry would have been a
// concession, as that sweep's own header says.
const FIXTURE_SERIES = 9;
export const FIXTURE_EPISODE_RE = new RegExp(`^EP${FIXTURE_SERIES}\\d{2}$`, "i");
export const FIXTURE_RANGE_LABEL = `EP${FIXTURE_SERIES}00-EP${FIXTURE_SERIES}99`;

// Stamped into every generated artifact, and searched for by provenance gates.
export const SYNTHETIC_MARKER = "synthetic-fixture";

// The one provider a fixture episode sources from. It lives here rather than in the registry
// consumers so that the id, the reserved range and the synthetic marker are all defined together
// in the module that is HARDCODED -- a caller can narrow its provider set to this constant without
// also being able to widen what counts as a fixture episode.
export const FIXTURE_PROVIDER_ID = "fixture-local";

export function isFixtureEpisode(episode) {
  return FIXTURE_EPISODE_RE.test(String(episode || ""));
}

// Call at the top of every entry point that writes fixture data. Throws rather than returning
// false: a generator that can proceed after a failed scope check is a generator whose scope check
// is advisory.
export function assertFixtureEpisode(episode, action = "write fixture data") {
  const value = String(episode || "");
  if (!isFixtureEpisode(value)) {
    throw new Error(
      `refusing to ${action} for "${value || "(none)"}": fixture generation is restricted to the ` +
      `reserved synthetic range ${FIXTURE_RANGE_LABEL}. This tool fabricates media-review verdicts ` +
      `and rights evidence; writing them into a real episode would put fabricated provenance into ` +
      `the record.`);
  }
  return value.toUpperCase();
}

// Stamp an artifact object. Kept as one function so the marker's shape cannot drift between the
// generator's several writers.
export function stampSynthetic(doc, { episode, generator, note = "" } = {}) {
  return {
    ...doc,
    synthetic: SYNTHETIC_MARKER,
    syntheticEpisode: assertFixtureEpisode(episode, "stamp a synthetic artifact"),
    syntheticGeneratedBy: generator || "make_fixture_episode.mjs",
    syntheticNote: note || "fabricated test data -- carries no real rights, provider identity or review judgement",
  };
}

// True when a parsed artifact was produced by the fixture generator. Gates use this to refuse
// synthetic evidence in a real episode.
export function isSyntheticArtifact(doc) {
  return !!doc && typeof doc === "object" && doc.synthetic === SYNTHETIC_MARKER;
}

// Reads a JSON artifact and refuses it if it is synthetic while the episode is not a fixture one.
// This is the check a provenance gate wants: it answers "may this evidence count here?" rather
// than "where did this come from?", so a caller cannot accidentally accept by ignoring the answer.
export function assertNotSyntheticInRealEpisode(file, episode) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); } catch { return; } // not JSON: not our concern
  if (isSyntheticArtifact(doc) && !isFixtureEpisode(episode)) {
    throw new Error(
      `${file} is synthetic fixture data (${SYNTHETIC_MARKER}) but episode ${episode} is a real ` +
      `episode. Fabricated review verdicts and rights evidence must never count toward a real ` +
      `production. Reset the episode or regenerate this artifact from real sources.`);
  }
}
