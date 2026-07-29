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
import { loadWords, resolveOrderedCues } from "./lib/transcript_cue.mjs";
import { episodeFrom } from "./lib/stage_journal.mjs";
import { applicableTiersFor, shortQuery } from "./lib/sourcing_policy.mjs";
const REGISTRY = JSON.parse(fs.readFileSync(path.join(process.cwd(), "build", "config", "provider_registry.json"), "utf8"));
const REGISTRY_POLICY = REGISTRY.policy;

const ROOT = process.cwd();
const OUT = path.join(ROOT, "build", "media_plan.json");
const EPISODE = episodeFrom(ROOT, process.argv.find(arg => /^EP\d{3}$/i.test(arg)) || process.env.EPISODE_ID || "");
if (!EPISODE) throw new Error("author_grocery_media_plan: could not resolve an active episode id (declare build/production_mode.json, or pass EPxxx / set EPISODE_ID) -- this tool must never fall back to a hardcoded episode");
const TRANSCRIPT = path.join(ROOT, "videos", EPISODE, "build", "transcript", "TH_Converted.json");
const { words, durationSec } = loadWords(TRANSCRIPT);
if (!(durationSec > 0)) throw new Error(`${EPISODE} transcript is incomplete`);

const TOPICS = [
  { section: "hook", cue: null, domain: "flowersfoods.com", subject: "major American packaged bread brands", exact: "Wonder Bread Nature's Own Dave's Killer Bread Pepperidge Farm Thomas English Muffins packages", context: "American shopper comparing bread packages and ingredient labels in a grocery aisle" },
  { section: "item10", cue: "Number ten, Wonder Bread Classic White.", domain: "wonderbread.com", subject: "Wonder Bread Classic White", exact: "Wonder Bread Classic White package and ingredient label", context: "industrial white bread production, warehouse distribution, soft sandwich bread texture" },
  { section: "item09", cue: "Number nine, Nature's Own Honey Wheat.", domain: "naturesownbread.com", subject: "Nature's Own Honey Wheat", exact: "Nature's Own Honey Wheat package front claims and ingredient label", context: "shopper comparing front-of-pack claims with a bread ingredient label" },
  { section: "item08", cue: "Number 8. Sara Lee Soft Smooth.", domain: "saraleebread.com", subject: "Sara Lee Soft and Smooth", exact: "Sara Lee Soft and Smooth package and ingredient label", context: "soft sandwich loaf compression and industrial bread texture" },
  { section: "item07", cue: "Number seven, Arnold Country White.", domain: "arnoldbread.com", subject: "Arnold Country White", exact: "Arnold Country White package and ingredient label", context: "premium-positioned packaged bread on a grocery shelf" },
  { section: "item06", cue: "Thomas's Original English Muffins.", domain: "thomasbreads.com", subject: "Thomas Original English Muffins", exact: "Thomas Original English Muffins package and ingredient label", context: "English muffins at breakfast and packaged bakery shelf" },
  { section: "item05", cue: "Number five, the ownership structure.", domain: "bimbobakeriesusa.com", subject: "Bimbo Bakeries and Flowers Foods ownership", exact: "Bimbo Bakeries and Flowers Foods bread brand ownership evidence", context: "bread aisle showing many apparently different packaged brands" },
  { section: "item04", cue: "Number four, Pepperidge Farm Farmhouse Soft White.", domain: "pepperidgefarm.com", subject: "Pepperidge Farm Farmhouse Soft White", exact: "Pepperidge Farm Farmhouse Soft White package and ingredient label", context: "heritage bakery imagery contrasted with packaged supermarket bread" },
  { section: "item03", cue: "Number 3. Arrow Wheat Whole Wheat.", domain: "oroweat.com", subject: "Oroweat Whole Wheat", exact: "Oroweat Whole Wheat package and ingredient label", context: "whole wheat bread package and shopper reading nutrition labels" },
  { section: "item02", cue: "Number two, Dave's Killer Bread.", domain: "daveskillerbread.com", subject: "Dave's Killer Bread", exact: "Dave's Killer Bread package organic and Non-GMO seals", context: "organic packaged bread, wheat field drift, premium bread shelf" },
  { section: "item01", cue: "1. Martin's Potato Bread.", domain: "potatorolls.com", subject: "Martin's Potato Bread", exact: "Martin's Potato Bread package and ingredient label", context: "potato sandwich rolls and industrial packaged bread texture" },
  { section: "safe01", cue: "Best option number three, Food for Life's Ezekiel bread.", domain: "foodforlife.com", subject: "Food for Life Ezekiel bread", exact: "Food for Life Ezekiel bread package and certification evidence", context: "sprouted grains and frozen natural bread section" },
  { section: "safe02", cue: "Best option number two, One Degree Organics.", domain: "onedegreeorganics.com", subject: "One Degree Organics bread", exact: "One Degree Organics bread package traceability QR code", context: "farm-to-field grain traceability and organic bread shopping" },
  { section: "safe03", cue: "Best option number one, Silver Hills Sprouted Bakery.", domain: "silverhillsbakery.ca", subject: "Silver Hills Sprouted Bakery", exact: "Silver Hills Sprouted Bakery package and sprouted whole wheat label", context: "sprouted whole grain sandwich bread and transparent sourcing" },
  { section: "outro", cue: "One rule before you go: flip the bag and count.", domain: "groceryverdict.com", subject: "five-ingredient bread rule", exact: "bread ingredient label showing flour water salt yeast and oil", context: "shopper flipping a bread bag and counting ingredients in a grocery aisle" }
];

// Every section after the hook MUST carry a cue and MUST resolve against the live transcript,
// in order -- a cue that fails to match is a hard failure (bad cue text or genuine re-timing
// need), never a segment-index guess. resolveOrderedCues also enforces chronological order:
// a cue matching before the previous section's cue is exactly as wrong as not matching at all.
const cueSections = TOPICS.filter(t => t.cue);
const resolved = resolveOrderedCues(words, cueSections.map(t => ({ id: t.section, cue: t.cue })));
const boundaryStart = new Map([["hook", 0]]);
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
  rows.at(-1).end = round(end);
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

function shotClass(shot, globalIndex) {
  const claim = claimClass(shot);
  if (claim.citation) {
    // A citation-bearing claim (stat, study, regulatory reference) is the one case competitor
    // forensics shows is handled almost exclusively with a designed graphic/document card, not
    // stock footage at all -- route it there regardless of where the rotation would have landed.
    return { mediaType: "document", productionClass: "source-document", tier: "historical-api" };
  }
  const local = shot.localIndex;
  if (local === 0 && shot.sectionIndex > 0 && shot.sectionIndex < TOPICS.length - 1) {
    // Exact-domain logo APIs do not consistently index grocery sub-brands. A failed logo
    // should not become generic filler; section openings instead use attributable source
    // documents/package records, which also match the competitor's evidence-card grammar.
    return { mediaType: "document", productionClass: "source-document", tier: "historical-api" };
  }
  if (globalIndex % 11 === 5 || globalIndex % 11 === 9) {
    return { mediaType: "document", productionClass: "source-document", tier: "historical-api" };
  }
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
  return { mediaType: "video", productionClass: "context-action", tier: "stock-api" };
}

// FIX (2026-07-29, user-directed): every query below used to interpolate topic.subject/context --
// long narrative phrases authored for narration/mustShow, e.g. "American shopper comparing bread
// packages and ingredient labels in a grocery aisle" -- VERBATIM into these provider search
// queries. Confirmed live as the single largest cause of the near-total media-review failure rate:
// Pexels/Pixabay/Unsplash/Wikimedia are literal keyword matchers, not semantic search, so a 10-12
// word compound sentence returns near-random results. subj/ctx below are the same topic fields run
// through shortQuery() first -- real keyword-shaped terms, matching how a human editor actually
// searches a stock library.
function searchTerms(shot, cls) {
  const { topic } = shot;
  const subj = shortQuery(topic.subject), ctx = shortQuery(topic.context);
  if (cls.mediaType === "video") {
    return {
      literal: [`${subj} grocery shelf video`, `${ctx} close up video`],
      action: [`shopper reading bread label close up`, `hands compare packaged bread grocery`],
      context: [`industrial bakery bread packaging conveyor`, `${ctx} cinematic b roll`]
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
      action: [`bread additive calcium propionate diagram`, `packaged bread ownership company document`],
      context: [`bread ingredients archival diagram`, `industrial bread supply chain document`]
    };
  }
  return {
    literal: [`${ctx} editorial still`, `${subj} grocery category`],
    action: [`shopper reading bread label photo`, `${ctx} consumer inspection photo`],
    context: [`${ctx} editorial photo`, `packaged bread aisle evidence detail`]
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
const registryOrder = REGISTRY_POLICY.fallbackOrder;
function ladderFor(tier, mediaType) {
  const primary = ["historical-api", "logo-api", "open-media-api"].includes(tier) ? tier : "stock-api";
  const ladder = ["owned-library", primary];
  // youtube-transformative only supplies VIDEO (provider_registry.json's youtube.capabilities);
  // adding it for a still/document beat would be a dead rung that's never callable. Positioned
  // after the primary API tier, matching its place in policy.fallbackOrder.
  if (mediaType === "video") ladder.push("youtube-transformative");
  return ladder;
}

const items = [];
for (const [globalIndex, shot] of shots.entries()) {
  const cls = shotClass(shot, globalIndex);
  const beatId = `${shot.topic.section}_shot${String(shot.localIndex + 1).padStart(3, "0")}`;
  const allocationId = `${beatId}-primary`;
  const terms = searchTerms(shot, cls);
  const searchPasses = cls.mediaType === "document" ? documentaryPasses(shot) : [
    { pass: 1, role: "literal-subject", rationale: `Start with the exact subject because this shot must visibly support ${shot.topic.subject}, not generic bread filler.`, queries: terms.literal },
    { pass: 2, role: "visible-action", rationale: "Search the visible inspection or consumer action needed to carry the narration when a static package portrait is not the strongest edit.", queries: terms.action },
    { pass: 3, role: "contextual-substitute", rationale: "Only after literal and action searches, allow truthful category context that communicates the mechanism without impersonating the named product.", queries: terms.context }
  ];
  const fallbackLadder = ladderFor(cls.tier, cls.mediaType);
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
    excludedTierRationales[tier] = tier === "generated-last"
      ? "Generation cannot safely recreate current package text or evidence and remains unavailable until every applicable real-media rung is independently exhausted."
      : `The ${tier} route is not the correct evidence class for this ${cls.productionClass} shot; the planned ${cls.tier} route is materially better matched and earlier applicable routes are recorded explicitly.`;
  }
  const cue = wordsFor(shot.start, shot.end);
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
  // 2026-07-29 (user-directed, competitor-forensics-backed): a beat whose claim is
  // process/abstract (manufacturing, supply chain, regulatory, corporate practice -- see
  // claimClass() above) is exactly the case where real competitors do NOT chase literal footage
  // of the named subject -- they run a small reused pool of thematic/generic stock instead
  // (93% generic-or-cutaway at their own miss-moments, 0% literal-brand-match). Using the raw
  // topic.context sentence as mustShow[0] for these beats was demanding footage that plausibly
  // does not exist anywhere sourceable; a broader thematic requirement matches how this content
  // actually gets covered, on our channel and theirs.
  const claim = claimClass(shot);
  const mustShow = cls.mediaType === "video"
    ? claim.processAbstract
      // FIX (2026-07-29, same-session correction): the first version of this phrase read as a
      // NEW specific requirement ("must show generic process b-roll"), not the permissive range
      // it was meant to be -- confirmed live, it rejected a genuinely good literal-brand match
      // for not being generic enough. The point of loosening this for process/abstract claims is
      // that MULTIPLE kinds of content should satisfy it, not that one narrower kind replaces
      // another.
      ? [`bread/grocery-category content plausibly connected to ${shot.topic.subject} -- literal brand-specific footage, generic food-industry process or supply-chain b-roll, or general bread-category context are ALL acceptable; a literal depiction of ${shot.topic.subject} specifically is not required`, "truthful bread category context supporting the narration", "clear editable framing at 1920 by 1080"]
      : [shot.topic.context, "truthful bread category context supporting the narration", "clear editable framing at 1920 by 1080"]
    : cls.mediaType === "brand-logo"
      ? [shot.topic.subject, "the current recognizable brand mark", "clean legible logo geometry"]
      : cls.mediaType === "document"
        ? [shot.topic.subject, "a genuine source or evidence artifact", "legible evidence relevant to the narration"]
        : [shot.topic.context, "truthful bread category context without impersonating the named brand", "clear editable framing at 1920 by 1080"];
  const base = {
    beatId,
    allocationId,
    lane: "visual-primary",
    productionClass: cls.productionClass,
    sourcingProfile: cls.mediaType === "document" ? "documentary-evidence-first" : "contextual-default",
    timelineStartSec: shot.start,
    timelineEndSec: shot.end,
    fallbackLadder,
    excludedTierRationales,
    intendedUse: `A ${cls.productionClass} shot supporting: ${cue || shot.topic.subject}.`,
    narrativeContext: `At ${shot.start.toFixed(1)}-${shot.end.toFixed(1)} seconds the narrator says "${cue || shot.topic.subject}". The edit must advance the Grocery Verdict claim with concrete, truthful media.`,
    visualIntent: cls.mediaType === "video"
      ? `Show a visible action that contextualizes ${shot.topic.subject} while preserving narration clarity.`
      : `Show inspectable, correctly attributed evidence for ${shot.topic.subject} with readable framing.`,
    mustShow,
    mustAvoid: [
      "an unrelated pastry, croissant, cake, or generic food substituted for bread evidence",
      "a different brand or product variant presented as the named subject",
      "fabricated, hallucinated, or unreadable package and source text"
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
    youtubeQueries: cls.mediaType === "video" ? [`${shot.topic.subject} review`, `${shot.topic.subject} ad`, shot.topic.subject] : undefined,
    // logo-dev's /search does company-name PREFIX matching (docs.logo.dev, verified 2026-07-29) --
    // the bare brand name, not the "brand logo"/"company mark"-suffixed searchPasses queries. See
    // providerQueryJobs() in lib/sourcing_policy.mjs.
    brandName: cls.mediaType === "brand-logo" ? shot.topic.subject : undefined,
    requiredAction: cls.mediaType === "video" ? "A shopper, baker, production line, or hands must visibly inspect, compare, handle, or package bread." : undefined,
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

const plan = {
  schemaVersion: 3,
  episode: EPISODE,
  profile: "grocery-verdict-consumer-expose",
  durationSec: round(durationSec),
  styleProfile: "listicle_senior",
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
