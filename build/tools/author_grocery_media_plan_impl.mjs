#!/usr/bin/env node
// Transcript-bound Grocery Verdict schema-v3 media-plan author.
//
// The former EP001 author created one still allocation for each 60-70 second
// chapter. That could never satisfy the locked 3-8 second cadence, visual-class
// diversity, or no-looping rules. This producer plans every editorial shot
// before sourcing and deliberately mixes moving context, exact product proof,
// source/document evidence, and short brand identifiers.
//
// TIMING-DRIFT INCIDENT REMEDIATION (2026-07-19): this file used to derive every
// section's start/end directly from transcript.segments[sectionIndex].start, on the
// unverified assumption that one AssemblyAI segment == one script section. It doesn't --
// AssemblyAI segments on silence, not editorial structure. For EP001 this put segment 0
// (0.2s-121.9s) as the ENTIRE hook when it actually contained the hook AND all of item
// 10's narration merged together (no pause between them in the real recording), and every
// downstream timestamp (media plan, census, 194-beat storyboard, data.mjs) inherited drift
// up to 74 seconds as a result. Every section boundary below is now resolved by locating
// its real cue (the narrator's actual first words) in the transcript's word-level
// timestamps via build/tools/lib/transcript_cue.mjs -- the same mechanism
// verify_transcript_sync.mjs re-checks independently before storyboard lock and before
// gen.mjs renders. There is no segment-index fallback: an unresolvable cue is a hard
// failure, never a silent estimate.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { loadWords, resolveOrderedCues } from "./lib/transcript_cue.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { applicableTiersFor, shortQuery, sourcingTierOrder } from "./lib/sourcing_policy.mjs";
import { evidenceCardEligibility, EVIDENCE_CARD_TIER } from "./lib/evidence_card.mjs";
import { loadEntities } from "./lib/entity_manifest.mjs";
import { dominantStyleProfile, resolveMediaSemantics } from "./lib/channel_framing.mjs";
import { resolveTranscript } from "./lib/transcript_path.mjs";
import { actionRequirementFor } from "./lib/action_intent.mjs";
import { resolveDomainStrategy } from "./lib/domain_strategy.mjs";
const REGISTRY = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "provider_registry.json"), "utf8"));
const REGISTRY_POLICY = REGISTRY.policy;

const ROOT = process.cwd();
const DOMAIN_STRATEGY = resolveDomainStrategy(ROOT);
const OUT = path.join(ROOT, "build", "media_plan.json");
const EPISODE = episodeFrom(ROOT, process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.EPISODE_ID || "");
if (!EPISODE) throw new Error("author_grocery_media_plan: could not resolve an active episode id (declare build/production_mode.json, or pass EPxxx / set EPISODE_ID) -- this tool must never fall back to a hardcoded episode");
// Resolved, not constructed (2026-08-07): this built TH_Converted.json, a name transcribe_aai.mjs
// never writes. See lib/transcript_path.mjs for the full incident.
const TRANSCRIPT = resolveTranscript(ROOT, EPISODE).path;
// Channel identity, resolved once and fail-closed rather than written in as literals -- see
// lib/channel_framing.mjs. PLAN_PROFILE_ID reads the documentary profile's own id so the plan and
// that config cannot disagree about which profile the episode was planned against.
const STYLE_PROFILE_ID = dominantStyleProfile(ROOT);
const PLAN_PROFILE_ID = (() => {
  const file = path.join(ROOT, "build", "config", "documentary_profile.json");
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (error) { throw new Error(`author_media_plan: cannot read build/config/documentary_profile.json (${error.message}) -- it carries the profile id this plan records`); }
  if (!doc.id) throw new Error("author_media_plan: build/config/documentary_profile.json has no \"id\" -- the plan's profile field has no source to take");
  return doc.id;
})();
const { words, durationSec } = loadWords(TRANSCRIPT);
if (!(durationSec > 0)) throw new Error(`${EPISODE} transcript is incomplete`);

// DERIVED, NOT HARDCODED (2026-08-05). This was `import { TOPICS } from "./lib/grocery_topics.mjs"`
// -- a hand-authored 15-row array of this one episode's brands, living in shared gate-pinned tool
// code. Shipping episode 2, let alone channel 2, meant editing a tool. The list is now derived per
// episode from scripts/<EP>/beats.json + sources.json (see lib/entity_manifest.mjs); no niche,
// brand, or channel string survives in this file's inputs.
const TOPICS = loadEntities({ root: ROOT, episode: EPISODE, transcript: TRANSCRIPT });
const SCRIPT_BEATS = (() => {
  const doc = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts", EPISODE, "beats.json"), "utf8"));
  return new Map((Array.isArray(doc) ? doc : doc.beats || []).map((beat) => [beat.id, beat]));
})();
const SOURCE_RECORDS = (() => {
  const file = path.join(ROOT, "scripts", EPISODE, "sources.json");
  if (!fs.existsSync(file)) return new Map();
  const doc = JSON.parse(fs.readFileSync(file, "utf8"));
  return new Map((doc.sources || []).map((source) => [source.id, source]));
})();
function evidenceSourcesFor(topic) {
  const beat = SCRIPT_BEATS.get(topic.section) || {};
  return (Array.isArray(beat.sourceIds) ? beat.sourceIds : []).map((id) => SOURCE_RECORDS.get(id)).filter(Boolean).map((source) => ({
    id: source.id,
    claimText: source.claimText || source.claim || (Array.isArray(source.supports) ? source.supports.join(" ") : source.supports),
    name: source.title || source.name || source.publisher || source.id,
    publisher: source.publisher || source.creator || source.organization || source.title,
    date: source.date || source.publishedAt || source.accessedAt,
    url: source.url,
  }));
}

// Every section after the first MUST carry a cue and MUST resolve against the live transcript,
// in order -- a cue that fails to match is a hard failure (bad cue text or genuine re-timing
// need), never a segment-index guess. resolveOrderedCues also enforces chronological order:
// a cue matching before the previous section's cue is exactly as wrong as not matching at all.
// entity_manifest.mjs already aligned these cues, so this is a deliberate INDEPENDENT re-check of
// the same fact by the same shared resolver every other timing tool uses -- not redundant work.
const cueSections = TOPICS.filter(t => t.cue);

// Typed per-beat action intent lives in lib/action_intent.mjs -- the single authority (see there).

const resolved = resolveOrderedCues(words, cueSections.map(t => ({ id: t.section, cue: t.cue })));
// The opening section starts at t=0 by definition; its id comes from the script, never a literal.
const boundaryStart = new Map([[TOPICS[0].section, 0]]);
for (const r of resolved) boundaryStart.set(r.id, r.startSec);
const sectionOrder = TOPICS.map(t => t.section);
const sectionEnd = new Map();
for (let i = 0; i < sectionOrder.length; i++) {
  const next = sectionOrder[i + 1];
  sectionEnd.set(sectionOrder[i], next ? boundaryStart.get(next) : durationSec);
}
for (const section of sectionOrder) {
  const s = boundaryStart.get(section), e = sectionEnd.get(section);
  if (!(Number.isFinite(s) && Number.isFinite(e) && e > s))
    throw new Error(`section ${section}: resolved bounds invalid (${s}-${e}) -- cue text is wrong or out of order`);
}

const round = value => Number(value.toFixed(3));
const wordsFor = (start, end) => words
  .filter(word => Number(word.end) > start && Number(word.start) < end)
  .map(word => word.text)
  .join(" ")
  .replace(/\s+([,.;:!?])/g, "$1")
  .trim();

function targetShotSec(at) {
  if (at < 15) return 2.2;
  if (at < 45) return 3.1;
  return 4.9;
}

function splitSection(start, end) {
  const rows = [];
  let cursor = start;
  while (cursor < end - 0.05) {
    const target = targetShotSec(cursor);
    const remaining = end - cursor;
    let span = Math.min(target, remaining);
    if (remaining > target && remaining - target < 1.2) span = remaining / 2;
    rows.push({ start: round(cursor), end: round(cursor + span) });
    cursor += span;
  }
  if (!rows.length) rows.push({ start: round(start), end: round(end) });
  else rows.at(-1).end = round(end);
  return rows;
}

const shots = TOPICS.flatMap((topic, sectionIndex) => {
  const start = boundaryStart.get(topic.section), end = sectionEnd.get(topic.section);
  return splitSection(start, end).map((timing, localIndex) => ({
    ...timing,
    sectionIndex,
    localIndex,
    topic
  }));
});

// Give product/source proof roughly 41% of runtime, moving context roughly
// 42%, and documents/logos the remainder. Hero classification in the locked
// storyboard further breaks up these classes without mislabelling file kinds.
// Real-competitor-forensics-derived content classifier (2026-07-29). Gemini analysis of 45
// sampled clips across 5 real competitor videos (research/reference_videos/GEMINI_REANALYSIS_
// 2026-07-27.md's follow-up pass) found their b-roll behavior is gated by CLAIM TYPE, not a
// fixed rotation: literal-brand/product footage for concrete brand claims (51% baseline, 0% at
// abstract/process claims), a designed graphic/document card specifically for citation-bearing
// claims (stat/study/regulatory-body references -- 7% of miss-moments, but the ONLY treatment
// used there), and generic-contextual-broll/stock-cutaway for everything else abstract (93%
// combined at miss-moments). shotClass() previously assigned mediaType purely by
// globalIndex % N -- arbitrary rotation, blind to what the beat actually claims. claimClass()
// reads the beat's own text and reports which of the two evidenced special cases applies, so
// citation beats can be routed to the document/evidence-card lane regardless of rotation, and
// process/abstract beats can get a broader, thematic mustShow instead of the literal narrative
// context text (which is what was driving most of the 88% wildly-off-topic review failures --
// stock/archival libraries genuinely do not have footage matching a literal 10-word sentence).
const CITATION_CUES = /\b(\d+(\.\d+)?\s?%|according to|studies? (show|found|suggest)|research (shows|found)|\bfda\b|\busda\b|\bcdc\b|\bwho\b|regulatory|regulation|banned in|linked to cancer|study|citation|report(ed)? that)\b/i;
const PROCESS_ABSTRACT_CUES = /\b(industrial|production line|manufactur\w*|supply chain|processing plant|factory|distribution|corporate practice|ingredient sourc\w*|supply route|company policy|business practice)\b/i;
function claimClass(shot) {
  const text = `${shot.topic.subject || ""} ${shot.topic.context || ""} ${shot.topic.exact || ""}`;
  return { citation: CITATION_CUES.test(text), processAbstract: PROCESS_ABSTRACT_CUES.test(text) };
}

function shotClass(shot, globalIndex, actionMode = null) {
  const claim = claimClass(shot);
  if (claim.citation) {
    // A citation-bearing claim (stat, study, regulatory reference) is the one case competitor
    // forensics shows is handled almost exclusively with a designed graphic/document card, not
    // stock footage at all -- route it there regardless of where the rotation would have landed.
    return { mediaType: "document", productionClass: "source-document", tier: "historical-api" };
  }
  // FIX (2026-07-31, user-directed: "can these beats not be treated with images like the
  // competitors do" -- confirmed live with a real example, a trimmed YouTube clip covering exactly
  // a "Sara Lee owned by Bimbo"-style ownership claim). Section-opener and modulo-rotation beats
  // used to be forced straight to mediaType:"document"/tier:"historical-api" REGARDLESS of what
  // they actually claim -- only claim.citation (a real stat/study/regulatory reference) is the
  // case competitor forensics justifies routing to a document/evidence-card lane exclusively (see
  // the branch above). A section opener stating a plain brand/ownership/ranking fact ("Nature's
  // Own is the #1 selling bread", "Sara Lee is owned by Bimbo") has no archival-document evidence
  // to find (confirmed live: 0 candidates from nara/wikimedia/loc/smithsonian/dpla across every
  // such beat this session) but DOES have real, findable evidence -- a brand's own package/logo
  // (logo-dev/brandfetch) or real branded review/ad footage on YouTube, both real recognizable
  // sources this channel already treats as first-class per this file's own house style. Let these
  // fall through to the same video/image rotation every other beat uses instead of a forced,
  // structurally-unfillable document lane.
  if (globalIndex % 2 === 0) {
    // FIX (2026-07-29): every image beat used to route to stock-api unconditionally -- Openverse
    // (tier open-media-api, capabilities image+audio+open-photo+open-audio), a fully credentialed
    // registered provider, was never assigned as a primary tier by this generator at all.
    // Interleave it for real provider diversity instead of leaving a working provider dark; the
    // %4 split (half of image beats, since image beats already fall on even globalIndex) is
    // arbitrary but even -- no bias toward either provider.
    return globalIndex % 4 === 0
      ? { mediaType: "image", productionClass: "product-proof", tier: "open-media-api" }
      : { mediaType: "image", productionClass: "product-proof", tier: "stock-api" };
  }
  // Contextual beats need truthful subject/category coverage, not a provable physical action.
  // Sending them down the video lane creates an avoidable hard tail: the reviewer must reject
  // otherwise useful moving context when no discrete action is visible. Keep the existing image
  // rotation for even beats and true action video for required beats, but make odd contextual
  // beats image-first so the authored media contract matches the evidence the episode can supply.
  if (actionMode === "contextual") {
    return { mediaType: "image", productionClass: "contextual-proof", tier: "stock-api" };
  }
  if (thinForVideo(shot.topic.section)) {
    // Availability-aware downgrade (Phase 3): this section's real video supply is thin per the
    // entity inventory, but its image supply is not -- author the allocation against what
    // genuinely exists instead of a video rung likely to end in an honest-miss.
    return { mediaType: "image", productionClass: "context-action", tier: "stock-api" };
  }
  return { mediaType: "video", productionClass: "context-action", tier: "stock-api" };
}

// PER-BEAT QUERY DERIVATION (2026-08-05, P2 audit fix): before this, every query below was built
// purely from the TOPIC (shared by every shot in a section, ~11 shots for item07) -- confirmed live
// on a real EP001 plan: 193 beats collapsed to 30 distinct query sets because queries were templated
// by item + shot parity only. The one genuinely per-beat-unique signal, `cue` (the actual narration
// words spoken during THIS shot's own time window, computed per-shot by wordsFor() below), was
// already threaded through to narrativeContext but never reached query generation. cueKeywords()
// pulls the concrete, visually-meaningful words out of that cue so each shot's queries describe what
// THAT shot's narration is actually about, not just the section's general topic.
const CUE_STOPWORDS = new Set([
  "about", "after", "again", "against", "before", "between", "during", "food", "foods",
  "from", "into", "that", "their", "these", "this", "those", "with", "number", "package",
  "ingredient", "label", "bread", "grocery", "shopper", "narrator", "narration", "flip",
]);
function cueKeywords(cue, maxTerms = 4) {
  const words = String(cue || "").split(/[^a-zA-Z0-9]+/).filter(Boolean);
  const kept = [];
  for (const word of words) {
    const lower = word.toLowerCase();
    if (word.length < 4 || CUE_STOPWORDS.has(lower)) continue;
    if (kept.some(k => k.toLowerCase() === lower)) continue;
    kept.push(word);
    if (kept.length >= maxTerms) break;
  }
  return kept;
}

// FIX (2026-07-29, user-directed): every query below used to interpolate topic.subject/context --
// long narrative phrases authored for narration/mustShow, e.g. "American shopper comparing bread
// packages and ingredient labels in a grocery aisle" -- VERBATIM into these provider search
// queries. Confirmed live as the single largest cause of the near-total media-review failure rate:
// Pexels/Pixabay/Unsplash/Wikimedia are literal keyword matchers, not semantic search, so a 10-12
// word compound sentence returns near-random results. subj/ctx below are the same topic fields run
// through shortQuery() first -- real keyword-shaped terms, matching how a human editor actually
// searches a stock library.
function searchTerms(shot, cls, cue) {
  const { topic } = shot;
  const subj = shortQuery(topic.subject), ctx = shortQuery(topic.context);
  const cueWords = cueKeywords(cue);
  // cuePhrase is this SHOT's own concrete narration words, distinct from ctx (the whole SECTION's
  // shared context) -- it's what makes two beats in the same item search differently.
  const cuePhrase = cueWords.length ? cueWords.join(" ") : "";
  if (cls.mediaType === "video") {
    return {
      literal: [`${subj} grocery shelf video`, `${subj} ${ctx} close up video`],
      action: cuePhrase
        ? [`${subj} ${cuePhrase} close up video`, `hands ${cuePhrase} packaged bread grocery`]
        : [`shopper reading bread label close up`, `hands compare packaged bread grocery`],
      context: cuePhrase
        ? [`industrial bakery ${cuePhrase} conveyor`, `${ctx} ${cuePhrase} cinematic b roll`]
        : [`industrial bakery bread packaging conveyor`, `${ctx} cinematic b roll`]
    };
  }
  if (cls.mediaType === "brand-logo") {
    return {
      literal: [`${subj} brand logo`, `${subj} company mark`],
      action: [`${subj} brand identity logo`, `${subj} logo asset`],
      context: [`${subj} corporate brand mark`, `${subj} grocery brand identity`]
    };
  }
  if (cls.mediaType === "document") {
    return {
      literal: [`${subj} ingredient label document`, `${subj} product evidence document`],
      action: cuePhrase
        ? [`${subj} ${cuePhrase} additive diagram`, `${subj} ${cuePhrase} ownership document`]
        : [`bread additive calcium propionate diagram`, `packaged bread ownership company document`],
      context: cuePhrase
        ? [`${subj} ${cuePhrase} archival diagram`, `${cuePhrase} bread supply chain document`]
        : [`bread ingredients archival diagram`, `industrial bread supply chain document`]
    };
  }
  return {
    // Same subject-terms fix as the video branch above.
    literal: [`${subj} ${ctx} editorial still`, `${subj} grocery category`],
    action: cuePhrase
      ? [`${subj} ${cuePhrase} inspection photo`, `${cuePhrase} consumer inspection photo`]
      : [`shopper reading bread label photo`, `${ctx} consumer inspection photo`],
    context: cuePhrase
      ? [`${ctx} ${cuePhrase} editorial photo`, `${subj} ${cuePhrase} evidence detail`]
      : [`${ctx} editorial photo`, `packaged bread aisle evidence detail`]
  };
}

function documentaryPasses(shot) {
  const { topic } = shot;
  const subj = shortQuery(topic.subject);
  return [
    { pass: 1, role: "literal-subject", rationale: `Search the exact evidence subject for ${topic.subject} before any contextual substitution.`, queries: [`${subj} ingredient source document`, `${subj} package label evidence`] },
    { pass: 2, role: "named-entity", rationale: "Use the named brand, parent company, or additive to retrieve attributable records rather than generic bread imagery.", queries: [`${subj} company record`, `${subj} manufacturer record`] },
    { pass: 3, role: "date-era", rationale: "Current packaging and claims require contemporary or clearly dated records so obsolete evidence is not presented as current.", queries: [`${subj} 2025 product label`, `${subj} current packaging record`] },
    { pass: 4, role: "location", rationale: "The narration concerns products sold in the United States, so the evidence search names the relevant market.", queries: [`${subj} United States label`, `${subj} American bread market`] },
    { pass: 5, role: "primary-source-artifact", rationale: "Prefer a legible label, filing, company artifact, or scientific diagram that directly supports the spoken claim.", queries: [`${subj} ingredient label document`, `${subj} corporate ownership filing`] },
    { pass: 6, role: "archival-audiovisual", rationale: "Check attributable audiovisual and photographic records before using a generic contextual replacement.", queries: [`${subj} archival product photograph`, `${subj} historical advertising footage`] },
    { pass: 7, role: "contextual-substitute", rationale: "Only after the evidence passes are exhausted, allow a truthful source artifact explaining the same ingredient or ownership mechanism.", queries: [`packaged bread additive source diagram`, `American bread company ownership document`] }
  ];
}

// Derived from provider_registry.json's policy.fallbackOrder (single source of truth -- see
// build/config/CLAUDE.md) rather than a hand-restated list. FIX (2026-07-29): the prior hardcoded
// list omitted "youtube-transformative" and "designed-scene" entirely, so every media-plan item's
// fallbackLadder had a hard ceiling of 2 rungs (owned-library + one API tier) and NEVER included
// YouTube-transformative as a fallback -- confirmed live on the real EP001 plan: 0/193 items had
// it in their ladder, despite the tier being fully built (policy, adapter, review licensing, fetch
// wiring, watermark/credit treatment) since earlier this session. That silently starved video beats
// of a real fallback rung and pushed generic/off-topic stock candidates through as the only option.
// PHASE 3 (2026-07-30, availability-aware allocation authoring): consult the entity inventory
// (fetch_entity_inventory.mjs's output, if it has been run for this episode) at plan-authoring
// time, not only after a failed shortlist. When a section's real candidate pool for "video" is
// thin (same MIN_CANDIDATES_BEFORE_BROADENING threshold that tool uses) but "image" is healthy,
// downgrade that section's video beats to image up front instead of authoring an allocation the
// real supply can't fill -- the same resolution build/tools/CLAUDE.md already documents as the
// default for an under-served video beat discovered post-hoc, just triggered earlier.
const MIN_CANDIDATES_BEFORE_BROADENING = 6;
const entityInventoryFile = path.join(ROOT, "assets", "history", "_review", "entity_inventory.json");
let entityInventory = {};
if (fs.existsSync(entityInventoryFile)) {
  try { entityInventory = JSON.parse(fs.readFileSync(entityInventoryFile, "utf8")).entities || {}; } catch { /* absent/stale inventory just means no downgrade signal this run */ }
}
function thinForVideo(section) {
  const entity = entityInventory[section];
  if (!entity) return false;
  const counts = entity.candidateCounts || {};
  return (counts.video || 0) < MIN_CANDIDATES_BEFORE_BROADENING && (counts.image || 0) >= MIN_CANDIDATES_BEFORE_BROADENING;
}

const registryOrder = sourcingTierOrder(REGISTRY_POLICY);
function ladderFor(tier, mediaType) {
  const primary = ["historical-api", "logo-api", "open-media-api"].includes(tier) ? tier : "stock-api";
  const ladder = ["owned-library", primary];
  // youtube-transformative only supplies VIDEO (provider_registry.json's youtube.capabilities);
  // adding it for a still/document beat would be a dead rung that's never callable. Positioned
  // after the primary API tier, matching its place in policy.fallbackOrder.
  if (mediaType === "video") ladder.push("youtube-transformative");
  return ladder;
}

// SIBLING-BRAND MUSTAVOID (P2, 2026-08-05): the plan's mustAvoid used to be a single item-wide
// literal ("a different brand or product variant") shared by all 193 beats -- checkable in prose but
// not against any specific name. Naming the episode's adjacent brands makes "wrong brand" concretely
// verifiable by the reviewer. Adjacency uses TOPICS' own authored order (each entry is one countdown
// item), not proximity in time -- a deterministic, cheap approximation of "brands likely to be
// confused with this one" that costs nothing to compute from data already in scope.
const topicIndexBySection = new Map(TOPICS.map((t, i) => [t.section, i]));
function siblingSubjects(section) {
  const i = topicIndexBySection.get(section);
  const out = [];
  if (i > 0 && TOPICS[i - 1].subject !== TOPICS[i].subject) out.push(TOPICS[i - 1].subject);
  if (i < TOPICS.length - 1 && TOPICS[i + 1].subject !== TOPICS[i].subject) out.push(TOPICS[i + 1].subject);
  return out;
}

const items = [];
// PLANNING-TIME NEAR-DUPE GUARD (P2 #4): tracks each item's own queryFamilies signature so two
// beats in the SAME section never author byte-identical query sets -- the actual mechanism that
// made near-duplicates mathematically guaranteed before this fix. ordinal words disambiguate a
// collision deterministically without inventing a new placeholder token class.
const seenQuerySignatures = new Map();
const ORDINALS = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"];
for (const [globalIndex, shot] of shots.entries()) {
  if (typeof shot.topic.scriptBeatId !== "string" || !shot.topic.scriptBeatId)
    throw new Error(`media-plan lineage missing for canonical script beat ${JSON.stringify(shot.topic.section)} — allocation fan-out refuses to infer ancestry from an id`);
  const beatId = `${shot.topic.section}_shot${String(shot.localIndex + 1).padStart(3, "0")}`;
  const allocationId = `${beatId}-primary`;
  const cue = wordsFor(shot.start, shot.end);
  // Resolve action intent before media class selection. The planner is the single owner of this
  // typed decision; consumers must receive it rather than infer it from mediaType later.
  const actionMode = actionRequirementFor("video", cue, shot.topic.subject).mode;
  const cls = shotClass(shot, globalIndex, actionMode);
  const terms = searchTerms(shot, cls, cue);
  let searchPasses = cls.mediaType === "document" ? documentaryPasses(shot) : [
    { pass: 1, role: "literal-subject", rationale: `Start with the exact subject because this shot must visibly support ${shot.topic.subject}, not generic bread filler.`, queries: terms.literal },
    { pass: 2, role: "visible-action", rationale: "Search the visible inspection or consumer action needed to carry the narration when a static package portrait is not the strongest edit.", queries: terms.action },
    { pass: 3, role: "contextual-substitute", rationale: "Only after literal and action searches, allow truthful category context that communicates the mechanism without impersonating the named product.", queries: terms.context }
  ];
  {
    const sigKey = `${shot.topic.section}::${JSON.stringify(searchPasses.map(p => p.queries))}`;
    const priorCount = seenQuerySignatures.get(sigKey) || 0;
    if (priorCount > 0) {
      // A collision means this shot's cue produced no usable keywords and fell back to the same
      // generic phrasing as an earlier shot in the same section -- disambiguate deterministically
      // by ordinal position rather than silently letting two beats share one query set.
      const ordinal = ORDINALS[Math.min(priorCount, ORDINALS.length - 1)];
      searchPasses = searchPasses.map((pass, idx) => idx === 0 ? pass : { ...pass, queries: pass.queries.map(q => `${q} ${ordinal} moment`) });
    }
    seenQuerySignatures.set(sigKey, priorCount + 1);
  }
  const evidenceSources = evidenceSourcesFor(shot.topic);
  const actionIsEvidence = (SCRIPT_BEATS.get(shot.topic.section)?.actionIsEvidence === true) || shot.topic.actionIsEvidence === true;
  const evidenceCard = evidenceCardEligibility({
    root: ROOT,
    evidenceClassVocabulary: DOMAIN_STRATEGY.evidenceClassVocabulary,
    mediaType: cls.mediaType,
    productionClass: cls.productionClass,
    evidenceBearing: cls.productionClass === "product-proof" || cls.productionClass === "source-document" || cls.mediaType === "document",
    actionRequirement: { mode: actionMode },
    actionIsEvidence,
    evidenceSources,
  });
  const fallbackLadder = ladderFor(cls.tier, cls.mediaType);
  if (evidenceCard.eligible && !fallbackLadder.includes(EVIDENCE_CARD_TIER)) fallbackLadder.push(EVIDENCE_CARD_TIER);
  // Tiers actually queried at the primary rung, even though only one is the "official" ladder
  // tier -- see lib/sourcing_policy.mjs's applicableTiersFor / relevantProviders (user-directed
  // 2026-07-29: don't pre-exclude a compatible provider because it might not hit; fetch it and let
  // ranking decide, pooled across every tier that can supply this mediaType, not just the image
  // group). These must NOT get an "excluded" rationale below -- they are not excluded, they are
  // genuinely searched every run; providersAttempted on the resulting candidate record is the real
  // evidence of that, not this plan-time documentation.
  const alsoSearched = applicableTiersFor(cls.mediaType, REGISTRY);
  const excludedTierRationales = {};
  for (const tier of registryOrder.filter(value => !fallbackLadder.includes(value) && !alsoSearched.includes(value))) {
    excludedTierRationales[tier] = tier === EVIDENCE_CARD_TIER && evidenceCard.reason === "no-source-record"
      ? "This beat has no cited S06 source record with non-empty claim text; S09 reports S09_EVIDENCE_SOURCE_MISSING and must not defer the defect to S15."
      : tier === EVIDENCE_CARD_TIER && evidenceCard.reason === "action-is-evidence"
        ? "The visible action itself is the evidence and requires temporal proof; a static evidence card would not establish that action."
        : tier === "generated-last"
      ? "Generation cannot safely recreate current package text or evidence and remains unavailable until every applicable real-media rung is independently exhausted."
      : `The ${tier} route is not the correct evidence class for this ${cls.productionClass} shot; the planned ${cls.tier} route is materially better matched and earlier applicable routes are recorded explicitly.`;
  }
  // 2026-07-29 (user-directed): the video branch used to hard-require "a clearly visible human or
  // production action" as a literal mustShow item on EVERY video beat. CLAUDE.md's 2026-07-19
  // media-sourcing note already documented that phrase as per-topic TEMPLATE BOILERPLATE, "not a
  // literal per-shot requirement" -- but nothing downstream ever honored that: llm_review_media.mjs
  // hands mustShow to Gemini as a literal per-item checklist, and lib/review.mjs hard-fails any
  // candidate that doesn't evidence every mustShow item. The result was structural, not a sourcing
  // gap: competitors run treated stills and category b-roll for the large majority of coverage
  // (research/reference_videos/REFERENCE_VIDEO_FORENSICS.md), so a literal action requirement on
  // every video beat was failing genuinely good, on-topic candidates regardless of how wide the
  // candidate pool was. Video mustShow is now category-level, matching how image mustShow was
  // already phrased -- truthful category context is enough; real action footage is reserved for
  // the beats where it is genuinely available and worth the higher bar, not demanded universally.
  // PHASE 3 (2026-07-30): the permissive multi-option phrasing below used to apply only to
  // process/abstract-claim video beats. Real reviewer evidence (history:review) shows the same
  // over-literal-match problem hits ordinary video AND image beats identically -- competitors'
  // own footage grammar (REFERENCE_VIDEO_FORENSICS.md) doesn't chase a literal depiction for most
  // coverage regardless of claim type, so this is now the default mustShow template for every
  // video/image beat, not a special case reserved for process/abstract claims.
  // NICHE WORDING IS RESOLVED, NOT WRITTEN HERE (2026-08-07, narrow Phase 4.2 slice).
  // "Bread/grocery-category" and "truthful bread category context" were literals here, in universal
  // planner code, so every channel on this pipeline described its beats in bread terms. The fixture
  // exposed the concrete cost: a semantic reviewer would have judged real media against a bread
  // contract, and freezing those verdicts as goldens would have baked one niche into the test
  // baseline.
  //
  // The wording is NICHE-owned. It briefly lived in channel_profile.json, which would have locked in
  // "niche == channel" -- two channels can share a niche and phrase it differently. So this file
  // consumes a RESOLVED value (ownerLayer + resolvedFrom recorded on it) and never reads a profile
  // artifact itself. Phase 3 swaps resolveMediaSemantics() for resolvedContext.mediaSemantics with
  // no change to the semantics below. Every integrity requirement below is unchanged, and nothing
  // here was loosened to help fixture media pass.
  const semantics = resolveMediaSemantics();
  const coverageExamples = semantics.genericCoverageExamples;
  const alternatives = ["literal brand-specific footage", ...coverageExamples].join(", ");
  // The SHOT's own semantic intent leads the phrase; the channel vocabulary only frames it. Both
  // fields are already carried on the topic and used elsewhere in this file, so this adds no new
  // plumbing -- it stops two different shots from receiving one identical generic sentence.
  const beatIntent = [...new Set([shot.topic.subject, shot.topic.context, shot.topic.exact].filter(Boolean))];
  const permissivePhrase = () => `${semantics.categoryLabel} content plausibly connected to ${beatIntent.join(" / ")} -- ${alternatives}, or general ${semantics.categoryLabel.toLowerCase()} context are ALL acceptable; a literal depiction of ${shot.topic.subject} specifically is not required`;
  // Still a literal: de-hardcoding the frame size is Phase 4.1 (renderProfile) and threading it
  // here would smuggle unrelated work into a scoped fix.
  const framing = "clear editable framing at 1920 by 1080";
  const mustShow = cls.mediaType === "video"
    ? [permissivePhrase(), `${semantics.categoryContextPhrase} supporting the narration`, framing]
    : cls.mediaType === "brand-logo"
      ? [shot.topic.subject, "the current recognizable brand mark", "clean legible logo geometry"]
      : cls.mediaType === "document"
        ? [shot.topic.subject, "a genuine source or evidence artifact", "legible evidence relevant to the narration"]
        : [permissivePhrase(), `${semantics.categoryContextPhrase} without impersonating the named brand`, framing];
  const treatmentId = evidenceCard.eligible ? "evidence-card" : cls.mediaType === "video" ? "video" : cls.productionClass === "designed-takeover" ? "designed-scene" : "still-motion";
  const treatmentAssetClass = treatmentId === "designed-scene" ? "designed-html" : cls.mediaType;
  const base = {
    beatId,
    // Owned at the allocation fan-out: copied directly from the canonical script beat projection.
    scriptBeatId: shot.topic.scriptBeatId,
    allocationId,
    lane: "visual-primary",
    productionClass: cls.productionClass,
    treatmentId,
    treatmentParams: Object.freeze({}),
    assetClass: treatmentAssetClass,
    rightsPolicyId: treatmentId === "evidence-card" ? "project-designed-sourced-claim" : treatmentId === "designed-scene" ? "project-designed" : treatmentId === "video" ? "reviewed-video" : "reviewed-media",
    qaProfileId: treatmentId === "evidence-card" ? "evidence-card-v1" : treatmentId === "designed-scene" ? "designed-scene-v1" : treatmentId === "video" ? "video-v1" : "still-motion-v1",
    treatmentRationale: `Resolved from production class ${cls.productionClass} and media type ${cls.mediaType} by the active treatment registry.`,
    sourcingProfile: cls.mediaType === "document" ? "documentary-evidence-first" : "contextual-default",
    timelineStartSec: shot.start,
    timelineEndSec: shot.end,
    fallbackLadder,
    excludedTierRationales,
    evidenceBearing: evidenceCard.eligible || cls.productionClass === "product-proof" || cls.productionClass === "source-document" || cls.mediaType === "document",
    evidenceSources,
    evidenceCardEligibility: { eligible: evidenceCard.eligible, reason: evidenceCard.reason, typedError: evidenceCard.typedError || null, actionIsEvidence },
    ...(evidenceCard.reason === "no-source-record" ? { planningError: { code: "S09_EVIDENCE_SOURCE_MISSING", beatId, message: "evidence-bearing beat has no cited source record with non-empty claim text" } } : {}),
    intendedUse: `A ${cls.productionClass} shot supporting: ${cue || shot.topic.subject}.`,
    narrativeContext: `At ${shot.start.toFixed(1)}-${shot.end.toFixed(1)} seconds the narrator says "${cue || shot.topic.subject}". The edit must advance the Grocery Verdict claim with concrete, truthful media.`,
    // PER-BEAT visualIntent (P2, 2026-08-05): appends this shot's own cue keywords (when the beat
    // has any) so the reviewer is told what THIS shot's narration is actually about, not the
    // section-wide subject repeated identically for every shot in the topic.
    visualIntent: (cls.mediaType === "video"
      ? `Show a visible action that contextualizes ${shot.topic.subject} while preserving narration clarity.`
      : `Show inspectable, correctly attributed evidence for ${shot.topic.subject} with readable framing.`
    ) + (cueKeywords(cue).length ? ` This moment specifically concerns: ${cueKeywords(cue).join(" ")}.` : ""),
    mustShow,
    // PER-BEAT mustAvoid (P2, 2026-08-05): base 3 universal rules plus this episode's adjacent
    // brands (siblingSubjects) named explicitly, so "wrong brand presented as the subject" is a
    // checkable claim instead of a generic phrase repeated identically across all 193 beats.
    mustAvoid: [
      "an unrelated pastry, croissant, cake, or generic food substituted for bread evidence",
      "a different brand or product variant presented as the named subject",
      "fabricated, hallucinated, or unreadable package and source text",
      ...(siblingSubjects(shot.topic.section).length
        ? [`another episode brand (${siblingSubjects(shot.topic.section).join(" or ")}) presented as ${shot.topic.subject}`]
        : [])
    ],
    mediaType: cls.mediaType,
    domain: cls.mediaType === "brand-logo" ? shot.topic.domain : undefined,
    searchPasses,
    queryFamilies: searchPasses.flatMap(pass => pass.queries),
    // YouTube-only query set (2026-07-29, user-directed): "wonderbread review, wonderbread ad" --
    // literal brand + content-type terms, deliberately NOT the brand-stripped category terms every
    // other provider gets. YouTube is a rich brand-aware search engine indexed for exactly this
    // content (reviews, ads, unboxings); stock APIs are literal keyword matchers that never index
    // brand names and whose licensing forbids implying brand impersonation. See providerQueryJobs()
    // in lib/sourcing_policy.mjs for where this routes to youtube specifically.
    // FIX (2026-07-31, user-directed -- "should we not be filling gaps with YouTube candidates?"):
    // previously only authored for mediaType==="video" items, so an image/document/logo item naming a
    // real single brand (shot.topic.subject) had NO brand-aware youtube queries available even when
    // mediaTypeFallbackLadder later routes a gap beat to youtube -- the fallback fell through to the
    // generic brand-stripped searchPasses terms instead, wasting the one provider actually indexed for
    // this content (confirmed live: hook_shot007_stock/hook_shot011_stock/safe01_shot002_stock all
    // image-typed with youtubeQueries undefined). This field is inert metadata until a provider job
    // actually queries youtube (primary route for video items, fallback route for gap items of any
    // other mediaType) -- authoring it always costs nothing and only helps a real fallback fire well.
    youtubeQueries: [`${shot.topic.subject} review`, `${shot.topic.subject} ad`, shot.topic.subject],
    // logo-dev's /search does company-name PREFIX matching (docs.logo.dev, verified 2026-07-29) --
    // the bare brand name, not the "brand logo"/"company mark"-suffixed searchPasses queries. See
    // providerQueryJobs() in lib/sourcing_policy.mjs.
    brandName: cls.mediaType === "brand-logo" ? shot.topic.subject : undefined,
    actionRequirement: actionRequirementFor(cls.mediaType, cue, shot.topic.subject),
    evidenceIntent: cls.mediaType === "document" ? {
      factToSupport: `The source artifact must directly support this narrated statement about ${shot.topic.subject}: ${cue || shot.topic.exact}.`,
      preferredSourceTypes: ["product label or company record", "scientific diagram or attributable document"],
      storyFunctions: [shot.topic.section === "hook" ? "hook" : "proof"]
    } : undefined
  };
  base.localSearchEvidenceFile = `assets/history/_review/library_miss_${beatId}_owned_miss.json`;
  items.push({ name: `${beatId}_owned_miss`, ...base, rung: 1, tier: "owned-library", outcome: "documented-miss" });
  items.push({ name: `${beatId}_${cls.tier.replace("-api", "")}`, ...base, rung: 2, tier: cls.tier, outcome: "selected" });
}

// Re-authoring S09 is intentionally deterministic, but it must not erase a previously verified
// terminal residual when a later recovery refreshes only the plan binding.  That used to turn a
// truthful generated-selected rung back into an ordinary API selection and forced S12-S15 to
// rediscover the same miss.  Preserve only a narrow, portable shape: same episode, same stable
// allocation identity, an existing in-repo manifest/file pair with a matching content hash, and
// the exact generated terminal naming contract.  Anything uncertain is omitted and will be
// sourced/reviewed again; this is an efficiency repair, not a stale-artifact bypass.
function preserveStableGeneratedTerminals(planItems) {
  if (!fs.existsSync(OUT)) return 0;
  let prior;
  try { prior = JSON.parse(fs.readFileSync(OUT, "utf8")); } catch { return 0; }
  if (String(prior?.episode || "").toUpperCase() !== EPISODE) return 0;
  const byName = new Map(planItems.map(item => [item.name, item]));
  const priorItems = Array.isArray(prior.items) ? prior.items : [];
  const stableFields = ["beatId", "scriptBeatId", "allocationId", "mediaType", "productionClass", "timelineStartSec", "timelineEndSec", "intendedUse"];
  const inside = value => {
    const resolved = path.resolve(ROOT, String(value || ""));
    const rel = path.relative(ROOT, resolved);
    return Boolean(rel) && !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  const sha256File = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  let preserved = 0;
  for (const oldGenerated of priorItems.filter(item => item?.outcome === "generated-selected" && /_generated$/.test(String(item.name || "")))) {
    const baseName = String(oldGenerated.name).slice(0, -"_generated".length);
    const oldBase = priorItems.find(item => item?.name === baseName);
    const currentBase = byName.get(baseName);
    if (!oldBase || !currentBase || currentBase.outcome !== "selected" || oldGenerated.tier !== "generated-last" ||
      Number(oldGenerated.rung) !== Number(oldBase.rung) + 1 || !oldGenerated.manifest || !oldGenerated.manifestName || !oldGenerated.file ||
      stableFields.some(field => JSON.stringify(oldBase[field]) !== JSON.stringify(currentBase[field])) ||
      !inside(oldGenerated.manifest) || !inside(oldGenerated.file)) continue;
    const manifestFile = path.resolve(ROOT, oldGenerated.manifest);
    const assetFile = path.resolve(ROOT, oldGenerated.file);
    if (!fs.existsSync(manifestFile) || !fs.existsSync(assetFile)) continue;
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8")); } catch { continue; }
    const entry = Array.isArray(manifest?.assets) && manifest.assets.find(row => row?.name === oldGenerated.manifestName &&
      path.resolve(ROOT, String(row.file || "")) === assetFile);
    if (!entry || !/^[a-f0-9]{64}$/i.test(String(entry.fileSha256 || "")) || entry.fileSha256 !== sha256File(assetFile)) continue;
    const ladder = Array.isArray(currentBase.fallbackLadder) ? [...currentBase.fallbackLadder] : [];
    if (!ladder.includes("generated-last")) ladder.push("generated-last");
    if (Number(currentBase.rung) < 1 || Number(currentBase.rung) > ladder.length) continue;
    currentBase.outcome = "documented-miss";
    currentBase.tier = ladder[Number(currentBase.rung) - 1];
    currentBase.fallbackLadder = ladder;
    byName.set(baseName, currentBase);
    planItems.push({
      ...currentBase,
      name: oldGenerated.name,
      rung: Number(currentBase.rung) + 1,
      tier: "generated-last",
      outcome: "generated-selected",
      manifest: oldGenerated.manifest,
      manifestName: oldGenerated.manifestName,
      file: oldGenerated.file
    });
    preserved++;
  }
  if (preserved) console.log(`PRESERVED ${preserved} previously verified terminal residual rung(s)`);
  return preserved;
}

preserveStableGeneratedTerminals(items);

const plan = {
  schemaVersion: 3,
  episode: EPISODE,
  // Both were literals (2026-08-06). `profile` duplicated build/config/documentary_profile.json's own
  // id -- read it from there instead of keeping a second copy that can drift -- and `styleProfile`
  // hardcoded "listicle_senior" for every channel, which storyboard.mjs then refuses whenever the
  // channel's dominant profile_mix component is anything else.
  profile: PLAN_PROFILE_ID,
  durationSec: round(durationSec),
  styleProfile: STYLE_PROFILE_ID,
  planningEvidence: {
    transcript: path.relative(ROOT, TRANSCRIPT).replaceAll("\\", "/"),
    targetCadence: "1.5-3.5 seconds through the opening, then approximately 4.9 seconds in the body",
    visualMix: "alternating product proof and moving context with source-document and brand-identifier interrupts"
  },
  items
};
fs.writeFileSync(OUT, `${JSON.stringify(plan, null, 2)}\n`, "utf8");
const terminals = items.filter(item => item.outcome === "selected");
const runtime = terminals.reduce((acc, item) => {
  acc[item.mediaType] = (acc[item.mediaType] || 0) + item.timelineEndSec - item.timelineStartSec;
  return acc;
}, {});
console.log(`GROCERY MEDIA PLAN AUTHORED: ${items.length} rungs across ${terminals.length} allocations, ${plan.durationSec}s`);
console.log(`PLANNED VISUAL MIX: ${Object.entries(runtime).map(([type, seconds]) => `${type} ${(seconds / durationSec * 100).toFixed(1)}%`).join(", ")}`);
