// ENTITY MANIFEST. Derive subject and evidence entities from the active episode inputs.
// This keeps channel-specific topics in episode data instead of a shared gate-pinned list.
//
// WHAT THIS DOES: derives the entity list mechanically from per-episode DATA:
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
import crypto from "node:crypto";
import { readChannelProfile, resolveResearchPlaceholder } from "./channel_research.mjs";
import { loadWords, findCue, tokenize } from "./transcript_cue.mjs";
import { resolveTranscript } from "./transcript_path.mjs";

export const COVERAGE_PROJECTION_VERSION = 1;
export const COVERAGE_ENTITY_PRIORITY = Object.freeze({
  claim: 100,
  organization: 90,
  person: 90,
  place: 90,
  date: 85,
  object: 80,
  document: 80,
  action: 75,
  "visual-anchor": 70,
});

const COVERAGE_ANCHOR_TYPES = Object.freeze({
  orgs: "organization",
  people: "person",
  places: "place",
  dates: "date",
  objects: "object",
  documents: "document",
  actions: "action",
});
const compareText = (left, right) => left < right ? -1 : left > right ? 1 : 0;
const normalizeCoverageLabel = value => String(value || "")
  .normalize("NFKC")
  .toLowerCase()
  .replace(/[^\p{L}\p{N}]+/gu, " ")
  .trim()
  .replace(/\s+/g, " ");

function ledgerRows(document, key, label) {
  const rows = Array.isArray(document) ? document : document?.[key];
  if (!Array.isArray(rows)) throw new Error(`coverage projection: ${label} ledger must contain ${key}[]`);
  const byId = new Map();
  for (const row of rows) {
    if (!row || typeof row.id !== "string" || !row.id.trim()) throw new Error(`coverage projection: ${label} ledger row is missing id`);
    if (byId.has(row.id)) throw new Error(`coverage projection: duplicate ${label} ledger id ${row.id}`);
    byId.set(row.id, row);
  }
  return byId;
}

/** Load and canonically hash the channel's resolved, per-episode verified research ledgers. */
export function loadCoverageResearchLedger({ root = process.cwd(), episode } = {}) {
  if (!/^EP\d{3}$/i.test(String(episode || ""))) throw new Error("coverage projection: a resolved EP### is required for research ledgers");
  const profile = readChannelProfile(root);
  const claimsPath = resolveResearchPlaceholder(root, "{channelProfile.research.claimsFile}", episode, profile);
  const sourcesPath = resolveResearchPlaceholder(root, "{channelProfile.research.sourcesFile}", episode, profile);
  if (!claimsPath || !sourcesPath) throw new Error("coverage projection: channel profile must configure current claimsFile and sourcesFile ledgers");
  const claimsFile = path.join(root, claimsPath);
  const sourcesFile = path.join(root, sourcesPath);
  if (!fs.existsSync(claimsFile) || !fs.existsSync(sourcesFile)) throw new Error("coverage projection: current verified claims and source ledgers are required");
  const claimsDocument = readJson(claimsFile);
  const sourcesDocument = readJson(sourcesFile);
  const claims = ledgerRows(claimsDocument, "claims", "claims");
  const sources = ledgerRows(sourcesDocument, "sources", "sources");
  return {
    ledger: { claims, sources },
    sourceLedger: { claims: claimsDocument, sources: sourcesDocument },
  };
}

function verifiedBeatReferences(beat, ledger) {
  const claimIds = Array.isArray(beat.claimIds) ? beat.claimIds.map(String) : [];
  if (new Set(claimIds).size !== claimIds.length) throw new Error(`coverage projection: beat ${beat.id} repeats claimIds`);
  const beatSourceIds = Array.isArray(beat.sourceIds) ? new Set(beat.sourceIds.map(String)) : new Set();
  const verifiedClaims = [];
  const sourceIds = new Set();
  for (const claimId of claimIds) {
    const claim = ledger.claims.get(claimId);
    if (!claim) throw new Error(`coverage projection: beat ${beat.id} references missing claim ${claimId}`);
    if (claim.status !== "verified") continue;
    const supported = new Set((Array.isArray(claim.support) ? claim.support : [])
      .map(row => row?.source_id || row?.sourceId).filter(Boolean).map(String));
    for (const [sourceId, source] of ledger.sources) {
      if (Array.isArray(source.supports) && source.supports.map(String).includes(claimId)) supported.add(sourceId);
    }
    if (!supported.size) throw new Error(`coverage projection: verified claim ${claimId} has no source references`);
    for (const sourceId of supported) {
      if (!ledger.sources.has(sourceId)) throw new Error(`coverage projection: verified claim ${claimId} references missing source ${sourceId}`);
    }
    const bound = [...supported].filter(sourceId => beatSourceIds.has(sourceId)).sort(compareText);
    if (!bound.length) throw new Error(`coverage projection: verified claim ${claimId} has no source binding on beat ${beat.id}`);
    for (const sourceId of bound) sourceIds.add(sourceId);
    verifiedClaims.push(claimId);
  }
  return { claimIds: verifiedClaims.sort(compareText), sourceIds: [...sourceIds].sort(compareText) };
}

/**
 * Project deterministic pool coverage from canonical script beats, verified ledgers, and the
 * retained schema-v3 slot plan. This helper is inert unless a pool-first caller explicitly uses it.
 */
export function projectCoverageEntities({ beats, items, ledger } = {}) {
  if (!Array.isArray(beats) || !beats.length) throw new Error("coverage projection: canonical beats[] is required");
  if (!Array.isArray(items) || !items.length) throw new Error("coverage projection: schema-v3 items[] is required");
  if (!(ledger?.claims instanceof Map) || !(ledger?.sources instanceof Map)) throw new Error("coverage projection: verified claims and source maps are required");

  const beatById = new Map();
  for (const beat of beats) {
    if (!beat || typeof beat.id !== "string" || !beat.id.trim()) throw new Error("coverage projection: every beat needs a stable id");
    if (beatById.has(beat.id)) throw new Error(`coverage projection: duplicate beat id ${beat.id}`);
    if (!Array.isArray(beat.claimIds) || !Array.isArray(beat.sourceIds) || !Array.isArray(beat.visualAnchors) || !beat.visualAnchors.length) throw new Error(`coverage projection: beat ${beat.id} is missing claimIds, sourceIds, or visualAnchors arrays`);
    beatById.set(beat.id, beat);
  }
  const allocationIdsByBeat = new Map([...beatById.keys()].map(id => [id, new Set()]));
  for (const [index, item] of items.entries()) {
    if (typeof item?.scriptBeatId !== "string" || !beatById.has(item.scriptBeatId)) throw new Error(`coverage projection: items[${index}] has an unknown scriptBeatId`);
    if (typeof item.allocationId !== "string" || !item.allocationId.trim()) throw new Error(`coverage projection: items[${index}] has no allocationId`);
    allocationIdsByBeat.get(item.scriptBeatId).add(item.allocationId);
  }

  const byIdentity = new Map();
  const addEntity = ({ type, label, evidenceClass, claimIds, sourceIds, allocationIds, beatId }) => {
    const normalizedLabel = normalizeCoverageLabel(label);
    if (!normalizedLabel) throw new Error(`coverage projection: ${type} on beat ${beatId} has an empty or ambiguous label`);
    const priority = COVERAGE_ENTITY_PRIORITY[type];
    if (!Number.isInteger(priority)) throw new Error(`coverage projection: unsupported entity type ${type}`);
    const identity = `${type}\u0000${normalizedLabel}`;
    let row = byIdentity.get(identity);
    if (!row) {
      const digest = crypto.createHash("sha256").update(`${type}\u0000${normalizedLabel}`, "utf8").digest("hex");
      row = { entityId: `coverage-${type}-${digest.slice(0, 24)}`, type, normalizedLabel, priority, evidenceClass, sourceIds: new Set(), claimIds: new Set(), allocationIds: new Set(), beatIds: new Set() };
      byIdentity.set(identity, row);
    }
    for (const value of sourceIds) row.sourceIds.add(value);
    for (const value of claimIds) row.claimIds.add(value);
    for (const value of allocationIds) row.allocationIds.add(value);
    row.beatIds.add(beatId);
  };

  for (const beat of beats) {
    const allocationIds = [...allocationIdsByBeat.get(beat.id)].sort(compareText);
    if (!allocationIds.length) throw new Error(`coverage projection: beat ${beat.id} has no referenced schema-v3 allocation`);
    const refs = verifiedBeatReferences(beat, ledger);
    const evidenceClass = "scripted-visual-anchor";
    let typedCount = 0;
    if (!beat.anchors || typeof beat.anchors !== "object" || Array.isArray(beat.anchors)) throw new Error(`coverage projection: beat ${beat.id} is missing typed anchors`);
    const unknownAnchorType = Object.keys(beat.anchors).find(field => !Object.hasOwn(COVERAGE_ANCHOR_TYPES, field));
    if (unknownAnchorType) throw new Error(`coverage projection: beat ${beat.id} has unsupported anchor type ${unknownAnchorType}`);
    for (const [field, type] of Object.entries(COVERAGE_ANCHOR_TYPES)) {
      const values = beat.anchors[field] ?? [];
      if (!Array.isArray(values)) throw new Error(`coverage projection: beat ${beat.id} anchors.${field} must be an array`);
      for (const value of values) {
        if (typeof value !== "string" || !value.trim()) throw new Error(`coverage projection: beat ${beat.id} anchors.${field} contains an empty label`);
        typedCount += 1;
        addEntity({ type, label: value, evidenceClass, claimIds: refs.claimIds, sourceIds: refs.sourceIds, allocationIds, beatId: beat.id });
      }
    }
    if (typedCount === 0) {
      const values = Array.isArray(beat.visualAnchors) ? beat.visualAnchors : [];
      if (!values.length) throw new Error(`coverage projection: beat ${beat.id} has neither typed nor visual anchors`);
      for (const value of values) addEntity({ type: "visual-anchor", label: value, evidenceClass, claimIds: refs.claimIds, sourceIds: refs.sourceIds, allocationIds, beatId: beat.id });
    }
    for (const claimId of refs.claimIds) {
      const claim = ledger.claims.get(claimId);
      const label = String(claim.safe_wording || claim.claim || "").trim();
      if (!label) throw new Error(`coverage projection: verified claim ${claimId} has no usable wording`);
      const claimSources = (Array.isArray(claim.support) ? claim.support : [])
        .map(row => row?.source_id || row?.sourceId).filter(Boolean).map(String)
        .filter(sourceId => refs.sourceIds.includes(sourceId));
      for (const [sourceId, source] of ledger.sources) if (Array.isArray(source.supports) && source.supports.map(String).includes(claimId) && refs.sourceIds.includes(sourceId)) claimSources.push(sourceId);
      addEntity({ type: "claim", label, evidenceClass: "verified-claim", claimIds: [claimId], sourceIds: [...new Set(claimSources)].sort(compareText), allocationIds, beatId: beat.id });
    }
  }

  return [...byIdentity.values()].map(row => ({
    entityId: row.entityId,
    type: row.type,
    normalizedLabel: row.normalizedLabel,
    priority: row.priority,
    evidenceClass: row.evidenceClass,
    sourceIds: [...row.sourceIds].sort(compareText),
    claimIds: [...row.claimIds].sort(compareText),
    allocationIds: [...row.allocationIds].sort(compareText),
    beatIds: [...row.beatIds].sort(compareText),
  })).sort((left, right) => compareText(left.entityId, right.entityId));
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
  let searchFrom = 0, previousStartSec = 0;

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
      // Expect the beat where the PREVIOUS beat was actually spoken plus that beat's scaled length. A cumulative
      // script estimate accumulates every beat's approxDurationSec error (Video 1: 60 s off by beat 4 while the
      // cue was right; worst cumulative drift 89 s vs 39 s locally, 2026-09-27).
      const expected = previousStartSec + (Number(beats[i - 1]?.approxDurationSec) || 0) * scale;
      const drift = Math.abs(aligned.startSec - expected);
      if (drift > tolerance)
        throw new Error(`entity_manifest: beat ${beat.id} cue resolved at ${aligned.startSec.toFixed(1)}s but the previous beat implies ~${expected.toFixed(1)}s (drift ${drift.toFixed(1)}s > ${tolerance.toFixed(1)}s tolerance) -- the cue matched the wrong occurrence`);
      cue = aligned.cue;
      startSec = aligned.startSec;
      previousStartSec = startSec;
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
