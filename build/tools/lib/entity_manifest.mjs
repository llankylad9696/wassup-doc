// DERIVED ENTITY MANIFEST (2026-08-05) -- replaces build/tools/lib/grocery_topics.mjs.
//
// WHAT WAS WRONG: grocery_topics.mjs was a hand-authored 15-row TOPICS array whose own header
// admitted "This IS the episode's entity list today -- Grocery-Verdict-specific and per-episode
// hardcoded." Every field in it (section, cue, subject, exact, context) was a manual re-typing of
// data that scripts/<EP>/beats.json ALREADY carries per beat -- so shipping a second episode, let
// alone a second channel, meant hand-editing a shared, gate-pinned tool file. That is the repo's
// most-repeated failure class (build/tools/CLAUDE.md: two copies of the same fact drifting apart)
// AND the single hardest blocker on "switch project -> minor branding changes only".
//
// WHAT THIS DOES: derives the same entity list mechanically from per-episode DATA:
//   scripts/<EP>/beats.json     -> section, cue, subject, exact, context, broaderTerms
//   scripts/<EP>/sources.json   -> citation domains per beat
//   scripts/<EP>/entities.json  -> OPTIONAL per-episode overrides (see below)
// No niche, brand, or channel string appears anywhere in this file. A new episode needs no code
// change at all; a new channel needs no code change at all.
//
// WHY AN OVERRIDE FILE STILL EXISTS: one field is genuinely NOT derivable -- a brand's own
// official domain (wonderbread.com for "Wonder Bread Classic White"). That is real-world
// knowledge, present in neither the script nor its citation list, and it is only ever used for
// the brand-logo lane. It therefore lives in per-episode DATA (scripts/<EP>/entities.json), not
// in shared tool code. A beat with no resolvable domain yields domain:null and the caller
// degrades that lane rather than hard-failing -- an absent logo source is a coverage deficit to
// be scored, not a reason the episode cannot be planned.
//
// CUES ARE TRANSCRIPT-VERBATIM, NOT SCRIPT-VERBATIM. The script says "Number six, Thomas'
// Original English Muffins."; the ASR transcript says "Number 6. Thomas's Original English
// Muffins." Cue text is consumed downstream by transcript_cue.mjs's literal word search, so a
// script-verbatim cue would fail to resolve. Each beat's opening sentence is therefore ALIGNED
// against the live transcript here and the transcript's own matched words are emitted as the cue,
// which makes every downstream resolveOrderedCues() call exact by construction.
import fs from "node:fs";
import path from "node:path";
import { loadWords, findCue, tokenize } from "./transcript_cue.mjs";
import { resolveTranscript } from "./transcript_path.mjs";

// A beat may author several concrete visual anchors because one narration window can legitimately
// require more than one shot.  Preserve that ordering when a planner splits the beat: the first
// split gets the first anchor, the second split the second anchor, etc.  Once the authored list is
// exhausted, hold the final authored subject rather than inventing a new subject or cycling back to
// the first one.  This is purely an authored-input projection; it does not rank media or relax any
// downstream semantic/reuse gate.
export function visualSubjectForSlot(topic = {}, localIndex = 0) {
  const anchors = Array.isArray(topic?.visualAnchors)
    ? topic.visualAnchors.map(value => String(value || "").trim()).filter(Boolean)
    : [];
  if (!anchors.length) return String(topic?.subject || "").trim();
  const index = Number.isInteger(Number(localIndex)) && Number(localIndex) >= 0 ? Number(localIndex) : 0;
  return anchors[Math.min(index, anchors.length - 1)];
}

// Ordinal-list openers ("Number ten,", "Best option number 3.", "#4 -"). Stripping this prefix
// off a beat's first sentence leaves the named entity, which is what the sourcing queries want.
// Purely structural -- it encodes countdown/list grammar, not any particular niche's vocabulary.
const ORDINAL_PREFIX =
  /^(?:(?:the\s+)?(?:best|top|worst|safest|number)\s+)*(?:option\s+)?(?:number\s+|no\.?\s*|#\s*)?(?:\d{1,3}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b[\s,.:;-]*/i;

// A cue must be long enough to be evidence. Two tokens is the floor: ordered search means a short
// cue is still anchored after the previous beat's match, but a single token is not a location.
const MIN_CUE_TOKENS = 2;

// The script's own approxDurationSec accumulation, scaled to real runtime, gives an independent
// expectation for where each beat should land. It is a cross-check, not a source of truth: cue
// alignment is the truth, and this only catches a cue that resolved to a grossly wrong place
// (the 2026-07-19 timing-drift incident put a boundary 74s off and nothing noticed). Tolerance is
// deliberately generous -- delivery pacing varies within a beat -- but far tighter than that
// incident's error.
const DRIFT_TOLERANCE = (runtimeSec) => Math.max(20, runtimeSec * 0.04);

const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));

function firstSentence(text) {
  const trimmed = String(text || "").trim();
  const match = trimmed.match(/^.*?[.!?](?=\s|$)/);
  return (match ? match[0] : trimmed.slice(0, 120)).trim();
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

// A citation host counts as the subject's OWN domain only when the registrable name is built from
// the subject's own words ("daveskillerbread.com" for "Dave's Killer Bread"). A generic citation
// host (a wiki, a newswire, a regulator) never matches, which is the intended outcome -- those
// are evidence sources, not the entity's brand identity.
function selfDomain(subject, hosts) {
  const compact = String(subject || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (compact.length < 5) return null;
  for (const host of hosts) {
    const name = host.split(".")[0].replace(/[^a-z0-9]/g, "");
    if (name.length >= 5 && (compact.includes(name) || name.includes(compact))) return host;
  }
  return null;
}

// Aligns a script sentence to the transcript. Tries the whole sentence, then shortens from the end
// until it resolves -- ASR routinely differs from the script in punctuation, contractions, and
// number spelling, and those differences cluster at named entities partway through the sentence.
// Returns the transcript's own words so the emitted cue is exact by construction. Never a
// best-effort guess: below MIN_CUE_TOKENS it returns null and the caller fails closed.
// Once the prefix has anchored, the mismatch that stopped it is almost always ONE token (an
// apostrophe-s, a brand spelled differently by the ASR). Walking the remaining script tokens
// forward and letting each one skip past a small window recovers the rest of the sentence, so a
// cue that anchored on two tokens ("Number 6.") is emitted as the full, unambiguous phrase.
// Extension only ever lengthens an already-verified match -- it can never move where it started.
const EXTEND_SKIP_WINDOW = 2;
// ASR-vs-script variance at a named entity is overwhelmingly a possessive/plural `s` the script
// writes as an apostrophe ("Thomas'" -> "thomass", "Martin's" -> "martins"). Compare both
// directions rather than stripping one `s` from each side, which turns "thomass"/"thomas" into
// "thomas"/"thoma" and fails the very case it exists to handle.
const looseEq = (a, b) => a === b || a === `${b}s` || b === `${a}s`;
function extendMatch(words, tokens, startTokenIdx, fromWordIdx) {
  let wordIdx = fromWordIdx;
  let lastMatched = fromWordIdx - 1;
  for (let t = startTokenIdx; t < tokens.length; t += 1) {
    let found = -1;
    for (let w = wordIdx; w < Math.min(words.length, wordIdx + EXTEND_SKIP_WINDOW + 1); w += 1) {
      if (looseEq(words[w].norm, tokens[t])) {
        found = w;
        break;
      }
    }
    if (found < 0) break;
    lastMatched = found;
    wordIdx = found + 1;
  }
  return lastMatched;
}

function alignCue(words, sentence, fromIdx) {
  const all = tokenize(sentence);
  // Narration systems may omit a script's ordinal lead-in ("Number six" ->
  // "6.").  The named phrase immediately following it remains the exact,
  // ordered anchor; use it only after the complete opening sentence fails.
  const ordinalless = tokenize(sentence.replace(ORDINAL_PREFIX, "").trim());
  const candidates = [all];
  if (ordinalless.length >= MIN_CUE_TOKENS && ordinalless.join(" ") !== all.join(" ")) candidates.push(ordinalless);
  const ordinalTokenCount = all.length - ordinalless.length;
  for (const [candidateIndex, tokens] of candidates.entries()) {
    // A bare "number six" is not an anchor: it can reappear later in the
    // recording and skip the actual named beat.  Require two subject tokens
    // before falling back to the ordinal-free named phrase.
    const minimum = candidateIndex === 0 ? Math.max(MIN_CUE_TOKENS, ordinalTokenCount + MIN_CUE_TOKENS) : MIN_CUE_TOKENS;
    for (let n = tokens.length; n >= minimum; n -= 1) {
    const hit = findCue(words, tokens.slice(0, n), fromIdx);
    if (!hit) continue;
    const endIdx = n < tokens.length ? Math.max(hit.endIdx, extendMatch(words, tokens, n, hit.endIdx + 1)) : hit.endIdx;
    return {
      cue: words.slice(hit.idx, endIdx + 1).map((w) => w.text).join(" "),
      startSec: Math.round(words[hit.idx].start * 100) / 100,
      endIdx,
      // `endIdx` may include a cosmetic ASR-extension of the script phrase.
      // Ordered lookup must advance from the independently verified core hit,
      // otherwise a stale/abbreviated script can consume the following beat.
      searchEndIdx: hit.endIdx,
      tokensUsed: n,
      tokensTotal: tokens.length,
    };
    }
  }
  return null;
}

/**
 * Builds the episode's entity manifest.
 *
 * @param {object} options
 * @param {string} options.root        repo root
 * @param {string} options.episode     the active episode id, EP followed by three digits
 * @param {string} [options.transcript] explicit transcript path; defaults to the episode's
 *        canonical transcript as resolved by transcript_path.mjs
 * @returns {Array<{section,scriptBeatId,cue,domain,subject,exact,context,broaderTerms,startSec}>}
 *          in script order. The first beat carries cue:null (its boundary is t=0 by definition),
 *          matching what every downstream consumer already expects of the opening section.
 */
export function loadEntities({ root, episode, transcript } = {}) {
  if (!root) throw new Error("entity_manifest: root is required");
  if (!/^EP\d{3}$/i.test(String(episode || "")))
    throw new Error(`entity_manifest: a concrete episode id is required, got ${JSON.stringify(episode)} -- never derive entities for an unresolved episode`);

  const scriptDir = path.join(root, "scripts", episode);
  const beatsFile = path.join(scriptDir, "beats.json");
  if (!fs.existsSync(beatsFile))
    throw new Error(`entity_manifest: ${path.relative(root, beatsFile)} is missing -- the beat script IS the entity list; there is no hardcoded fallback`);

  const beats = readJson(beatsFile).beats;
  if (!Array.isArray(beats) || !beats.length)
    throw new Error(`entity_manifest: ${path.relative(root, beatsFile)} has no beats[]`);

  const sourcesFile = path.join(scriptDir, "sources.json");
  const sourceById = new Map();
  if (fs.existsSync(sourcesFile)) {
    for (const source of readJson(sourcesFile).sources || []) sourceById.set(source.id, source);
  }

  // Optional, per-episode, DATA-only. Keyed by beat id. Any field present here wins over the
  // derived value; `domain` is the field this exists for.
  const overridesFile = path.join(scriptDir, "entities.json");
  const overrides = fs.existsSync(overridesFile) ? readJson(overridesFile) : {};

  // Resolved, not constructed (2026-08-07) -- see transcript_path.mjs. The resolver throws with
  // the episode and every attempted path; the wrapper keeps this module's own framing about why
  // a transcript is mandatory here.
  let transcriptFile;
  try { transcriptFile = resolveTranscript(root, episode, { explicit: transcript || "" }).path; }
  catch (error) { throw new Error(`entity_manifest: ${error.message}\ncues must be aligned to the real recording, never to the script alone`); }
  const { words, durationSec } = loadWords(transcriptFile);
  if (!(durationSec > 0)) throw new Error(`entity_manifest: ${episode} transcript reports no runtime`);

  const scriptTotal = beats.reduce((sum, beat) => sum + (Number(beat.approxDurationSec) || 0), 0);
  const scale = scriptTotal > 0 ? durationSec / scriptTotal : 0;
  const expectedStart = new Map();
  let cursor = 0;
  for (const beat of beats) {
    expectedStart.set(beat.id, cursor * scale);
    cursor += Number(beat.approxDurationSec) || 0;
  }

  const tolerance = DRIFT_TOLERANCE(durationSec);
  const entities = [];
  let searchFrom = 0;

  for (let i = 0; i < beats.length; i += 1) {
    const beat = beats[i];
    if (!beat.id) throw new Error(`entity_manifest: beat at index ${i} has no id`);
    const anchors = Array.isArray(beat.visualAnchors) ? beat.visualAnchors.filter(Boolean) : [];
    const families = Array.isArray(beat.queryFamilies) ? beat.queryFamilies.filter(Boolean) : [];
    const override = overrides[beat.id] || {};
    if (!anchors.length)
      throw new Error(`entity_manifest: beat ${beat.id} has no visualAnchors -- it cannot describe a shot, which is exactly the gap the media plan cannot recover from downstream`);

    const opening = firstSentence(beat.narration);
    const stripped = opening.replace(ORDINAL_PREFIX, "").trim();
    // An ordinal opener names the entity; anything else is thematic, so the beat's own primary
    // visual anchor is the better subject.
    const derivedSubject = (stripped && stripped !== opening ? stripped : anchors[0]).replace(/[.!?]+$/, "").trim();

    let cue = null;
    let startSec = 0;
    if (i === 0) {
      // The opening beat starts at t=0 by definition; there is no earlier text to anchor against.
      searchFrom = 0;
    } else {
      // A per-episode cue override is transcript-only timing data for a named
      // ASR mishearing. It never changes the editorial beat or its subject.
      const cueText = override.cue || opening;
      const aligned = alignCue(words, cueText, searchFrom);
      if (!aligned)
        throw new Error(`entity_manifest: beat ${beat.id} cue ${JSON.stringify(cueText)} does not appear in the transcript after t=${(words[searchFrom]?.start ?? 0).toFixed(1)}s -- the script and the recording disagree; fix one, never estimate the boundary`);
      const drift = Math.abs(aligned.startSec - (expectedStart.get(beat.id) || 0));
      if (drift > tolerance)
        throw new Error(`entity_manifest: beat ${beat.id} cue resolved at ${aligned.startSec.toFixed(1)}s but the script implies ~${(expectedStart.get(beat.id) || 0).toFixed(1)}s (drift ${drift.toFixed(1)}s > ${tolerance.toFixed(1)}s tolerance) -- the cue matched the wrong occurrence`);
      cue = aligned.cue;
      startSec = aligned.startSec;
      searchFrom = aligned.searchEndIdx + 1;
    }

    const hosts = [...new Set((beat.sourceIds || []).map((id) => hostnameOf(sourceById.get(id)?.url)).filter(Boolean))];
    entities.push({
      section: beat.id,
      // Stable foreign key for downstream visual allocations; never recover this from an allocation id.
      scriptBeatId: beat.id,
      cue,
      startSec,
      subject: override.subject || derivedSubject,
      // Preserve the authored proof-shot list for planners that split one narration beat into
      // multiple visual allocations.  `subject` remains the compatibility primary anchor.
      visualAnchors: anchors,
      // The proof-shot text: what must literally be on screen. The anchors ARE that list.
      exact: override.exact || anchors.slice(0, 3).join("; "),
      // The thematic/broadening text: what the beat is about when the literal thing is unavailable.
      context: override.context || families.join("; ") || anchors.join("; "),
      // fetch_entity_inventory.mjs's query ladder, now per-beat instead of a shared 2-rung default.
      broaderTerms: override.broaderTerms || families,
      // Brand identity for the logo lane only. null is a legitimate, degradable answer.
      domain: override.domain || selfDomain(override.subject || derivedSubject, hosts) || null,
      // Every citation backing this beat, for the document/evidence lane.
      sourceDomains: hosts,
    });
  }

  return entities;
}
