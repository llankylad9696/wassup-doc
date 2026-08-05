#!/usr/bin/env node
// STORYBOARD ADVISOR (2026-07-13, user-directed) — an ADVISORY planning aid, NOT a hard gate.
// "it can even intelligently try a first pass at positioning items ... it then does more passes
// until it is fully covered" — this tool helps an agent make a BETTER FIRST-PASS choice while
// authoring build/storyboard/draft.json. It prints suggestions for review; it does NOT write or
// modify draft.json itself. Authorship stays a human/agent judgment call, the same precedent
// already established for thematicFallback (storyboard.mjs never auto-classifies themes — it
// only validates that reasoning was recorded). The actual ENFORCEMENT layer remains the hard
// gates in storyboard.mjs / audit_all.mjs; this tool never replaces them, it runs BEFORE them
// to reduce how many review→revise iterations a draft needs.
//
// Usage: node build/tools/storyboard_advisor.mjs [path/to/draft.json]
//   (defaults to build/storyboard/draft.json)
//
// For each beat, prints a suggested visual type based on four signals:
//   1. TH BUDGET     — remaining bare-talking-head budget at this point in the episode, against
//                       the same FLOOR.thCeiling (default 0.40) audit_layout.mjs enforces
//                       post-render (PRODUCTION_MASTER §4). If projected bare-TH time up to and
//                       including this beat would exceed the ceiling, suggest broll/card/takeover
//                       over a bare-TH ("type" omitted / type:"talkinghead") beat.
//   2. CARD VARIETY   — running usage counts of card types seen so far in THIS draft; if one type
//                       is disproportionately overused vs. the catalog's variety (PRODUCTION_MASTER
//                       §10 — "rotate widely, never lean on 2-3 favorites"), suggest an
//                       under-used alternative that fits the beat's content per the visual
//                       decision tree (§2 PASS A).
//   3. PACING FIT     — the style profile's pacing.cutsPerMinute / brollSegmentMax target: hook
//                       sections (first ~30s, PRODUCTION_MASTER §4 HOOK RULES) want MORE visual
//                       beats; explanatory/calm sections can justifiably hold ONE visual for
//                       longer (ties directly into storyboard.mjs's new pacingRationale check).
//   4. ZONE FEASIBILITY — flags if the suggested card type would collide in TIME with another
//                       card/beat already planned in the same window, per the §5 zone rules
//                       (same-track/zone concurrency is a structural collision regardless of
//                       rect position — this is a cheap heuristic scan, not the full geometric
//                       audit_layout.mjs collision engine).
//
// This tool is read-only: it never writes draft.json, never calls die()/process.exit(1) on a
// content judgment call, and never blocks a render — storyboard.mjs's own hard gates (segments
// validation, no-silent-loop, scene-repeat, pacingRationale, bleed, loop-visibility) remain the
// actual enforcement layer, run separately via `npm run storyboard -- review|lock`.
import fs from "node:fs";
import path from "node:path";
import {verifyGateIntegrity} from "./lib/gate_integrity.mjs";
verifyGateIntegrity("storyboard_advisor.mjs");

const ROOT = process.cwd();
const draftArg = process.argv[2];
const draftPath = draftArg ? path.resolve(ROOT, draftArg) : path.join(ROOT, "build", "storyboard", "draft.json");

if (!fs.existsSync(draftPath)) {
  console.error(`✘ storyboard_advisor: no draft at ${path.relative(ROOT, draftPath)} — this tool reads an in-progress draft.json, it does not create one. Author draft.json (PASS A) first, then run this to sanity-check placement choices before PASS B review.`);
  process.exit(2);
}

const doc = JSON.parse(fs.readFileSync(draftPath, "utf8"));
const beats = doc.beats || [];
if (!beats.length) {
  console.log("(empty draft — nothing to advise on yet)");
  process.exit(0);
}

let prof = null;
if (doc.styleProfile) {
  const profPath = path.join(ROOT, "build", "style_profiles", `${doc.styleProfile}.json`);
  if (fs.existsSync(profPath)) prof = JSON.parse(fs.readFileSync(profPath, "utf8"));
}
// mirrors FLOOR.thCeiling in audit_layout.mjs (PRODUCTION_MASTER §4), including its channel-level
// override file, so this advisor's guidance doesn't silently drift from the actual enforced
// ceiling when build/audit_rules.json overrides it. (Episode-level audit_rules.json is skipped
// here -- this advisor runs pre-chapter-slice, before an episode chapters dir necessarily exists.)
let THCEILING = 0.40;
let HOOK_WINDOW_SEC = 30; // PRODUCTION_MASTER §4 HOOK RULES default — strictest zone of the video
const channelAuditRules = path.join(ROOT, "build", "audit_rules.json");
if (fs.existsSync(channelAuditRules)) {
  try {
    const o = JSON.parse(fs.readFileSync(channelAuditRules, "utf8"));
    if (typeof o.thCeiling === "number") THCEILING = o.thCeiling;
    if (typeof o.hookWindowSec === "number" && o.hookWindowSec > 0) HOOK_WINDOW_SEC = o.hookWindowSec;
  } catch {}
}
// A channel whose hook rule isn't 30s (a 15s short, a 60s long-form open) can say so in its style
// profile's pacing block or build/audit_rules.json instead of needing this file edited; the
// profile wins because it is the more specific of the two. Advisory output only — no gate reads
// this value, so an absent/invalid override just leaves the documented §4 default in place.
if (typeof prof?.pacing?.hookWindowSec === "number" && prof.pacing.hookWindowSec > 0) HOOK_WINDOW_SEC = prof.pacing.hookWindowSec;

// CARD CATALOG (PRODUCTION_MASTER §10) — used to flag over-leaned-on types and suggest variety.
const CATALOG = [
  "number-callout", "product-hero", "stat-callout-countup", "source-citation-strip",
  "storage-action-chip", "list-reveal", "kinetic-type", "section-divider", "poll-card",
  "recap-grid", "full-frame-takeover", "broll-tint", "progress-rail", "lower-third", "disclaimer",
  "svg-draw-on", "magnifier-callout", "split-screen-dodont", "animated-checklist",
  "odometer-stat-roll", "timeline-ribbon", "map-pin-zoom", "karaoke-keyword", "ken-burns-photo",
  "ai-illustrative-plate", "parallax-cutout-float", "comparison-bars", "ticker-strip",
];

// --- estimate a rough timeline in seconds so we can reason about "budget so far" ---
// Beats don't carry a hard duration field in the schema (estStart is the only anchor + optional
// holdSec) — approximate each beat's span from its own cue word count at a conservative reading
// pace (matches storyboard.mjs's own reasoning: word-anchored, not a fabricated ML estimate).
const WORDS_PER_SEC = 2.3; // ~140wpm, matches PRODUCTION_MASTER §4 readingCPS-adjacent pacing
function estimateBeatDur(b) {
  if (typeof b.holdSec === "number") return b.holdSec;
  const words = (b.cue || "").trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.5, words / WORDS_PER_SEC);
}
function isBareTH(b) {
  // A beat with no assigned visual type, or explicitly marked talking-head, contributes to
  // bare-TH time. Anything with a media/type assignment is presumed to be covering the frame.
  return !b.type || b.type === "talkinghead" || b.type === "th";
}
function cardTypeOf(b) {
  return b.cardType || b.type || "unspecified";
}

// CONTENT SUGGESTIONS (2026-07-13, user-directed) — the advisor previously only suggested visual
// TYPE (card/broll/takeover/etc.), never actual CONTENT (what to search for / place). Extend it to
// suggest a query per beat/segment, split into two honest categories:
//   LITERAL MATCH   — the beat's own cue text names concrete, searchable things (foods, objects,
//                      medical items, places) — a real keyword query can be built straight from it.
//   THEMATIC/CONTEXTUAL — the cue has NO concrete noun to search on (an emotional/conceptual line,
//                      e.g. "...that food becomes almost impossible to force down") but sits inside
//                      a run of nearby beats that ARE about a recognizable theme (a meal, a hardship,
//                      family, a medical routine, aging) — suggest a fitting contextual visual for
//                      that THEME, not a literal keyword. This is a cheap heuristic lexicon scan,
//                      not ML/embeddings (no style_profiles/*.json currently defines a theme/topic
//                      vocabulary to reuse — checked; none exists, so this is a new, small, inline
//                      lexicon rather than a duplicated parallel one). Still advisory-only: this
//                      tool NEVER writes draft.json — it prints a thematicFallback/thematicReason
//                      DRAFT for the agent to review, finalize, or override while hand-authoring,
//                      identical in spirit to how storyboard.mjs never auto-classifies themes either.
const STOPWORDS = new Set(["the","a","an","and","or","but","of","to","in","on","for","with","that",
  "this","it","its","is","are","was","were","be","been","being","as","at","by","from","into","onto",
  "not","no","so","very","just","like","when","if","because","then","than","also","can","will",
  "would","could","should","you","your","we","our","they","their","he","she","his","her","which",
  "these","those","there","here","what","how","why","almost","force","forced","down","up","out",
  "still","even","really","much","many","some","any","all","every","each","only"]);
// Small concrete-object lexicon (2026-07-13) — words that name a literally-searchable thing.
// Deliberately broad across this suite's niches (health/documentary/true-crime/listicle), not
// hyper-specific to one channel, since storyboard_advisor.mjs is shared across all 3 projects.
const OBJECT_WORDS = new Set([
  "rice","lentils","lentil","vegetables","vegetable","bread","soup","meat","fish","fruit","cereal",
  "milk","water","medication","medicine","pill","pills","tablet","tablets","syringe","wheelchair",
  "walker","bed","hospital","doctor","nurse","clinic","pharmacy","heart","blood","pressure","plate",
  "table","kitchen","stove","fridge","refrigerator","can","canned","jar","bottle","spoon","fork",
  "knife","chair","house","apartment","car","phone","book","window","door","stairs","mirror","scale",
  "photograph","photo","letter","document","paper","clock","calendar","garden","yard","street",
  "sidewalk","park","bench","bus","train","office","desk","computer","tv","television","couch",
  "sofa","closet","wardrobe","medication","statin","pillbox","thermometer","stethoscope","bandage",
]);
// THEME LEXICON — keyword -> theme, used only to score NEARBY beats for context when the current
// beat/segment itself has no OBJECT_WORDS hit. Themes chosen from PRODUCTION_MASTER's own niche
// vocabulary (health/aging/hardship channels) rather than invented categories.
const THEME_LEXICON = {
  "meals/food": ["eat","eating","meal","dinner","food","plate","appetite","swallow","chew","bite",
    "hungry","portion","cook","cooking","kitchen","table","rice","lentils","vegetables"],
  "hardship/health": ["struggle","struggling","pain","ache","aching","illness","disease","diagnosis",
    "symptom","suffer","suffering","difficult","hard","cope","coping","weak","weakness","tired",
    "exhausted","impossible"],
  "family": ["family","husband","wife","son","daughter","mother","father","grandchild","grandson",
    "granddaughter","spouse","children","child","loved","loved ones","parent","parents","sibling"],
  "medical routine": ["doctor","nurse","appointment","checkup","medication","prescription","clinic",
    "hospital","treatment","surgery","recovery","therapy","exam","screening"],
  "aging": ["elderly","senior","aging","ageing","retirement","years","grandparent","wrinkles","frail",
    "frailty","old","older","memory","forgetting"],
};
const THEME_VISUALS = {
  "meals/food": { query: "family struggling through a difficult dinner at home", reasonHint: "the surrounding beats are about a meal — a difficult-to-eat plate of food — so a family struggling through dinner conveys the THEME even though this line names no specific food" },
  "hardship/health": { query: "person sitting quietly overwhelmed at home", reasonHint: "the surrounding beats describe hardship/struggle rather than a specific object, so a quiet overwhelmed moment conveys the emotional beat" },
  "family": { query: "family gathered around table supporting elderly relative", reasonHint: "the surrounding beats are about family/relationships rather than a named object, so a supportive family scene conveys the THEME" },
  "medical routine": { query: "senior patient at doctor's office consultation", reasonHint: "the surrounding beats describe a medical routine rather than a named object, so a clinical consultation scene conveys the THEME" },
  "aging": { query: "elderly person alone looking out a window", reasonHint: "the surrounding beats are about aging/time rather than a named object, so a reflective solitary elderly moment conveys the THEME" },
};
function contentWords(cue) {
  // length >= 2 (not 3): OBJECT_WORDS legitimately contains 2-letter concrete nouns ("tv"), which
  // a >=3 filter made permanently unreachable via the literal-match path. STOPWORDS already strips
  // short filler ("an","of","to","is", etc.), so lowering the floor doesn't add noise.
  return String(cue || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(w => w.length >= 2 && !STOPWORDS.has(w));
}
function literalObjectMatch(cue) {
  return contentWords(cue).filter(w => OBJECT_WORDS.has(w));
}
function scoreTheme(cueTexts) {
  const words = cueTexts.flatMap(t => contentWords(t));
  // joined lowercase text lets multi-word lexicon entries (e.g. "loved ones") match as a phrase --
  // contentWords() only ever yields single tokens, so a phrase keyword could never hit the word set.
  const joined = ` ${cueTexts.join(" ").toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ")} `;
  let best = null, bestScore = 0;
  for (const [theme, kws] of Object.entries(THEME_LEXICON)) {
    const singleWords = kws.filter(kw => !kw.includes(" "));
    const phrases = kws.filter(kw => kw.includes(" "));
    const kwSet = new Set(singleWords);
    let score = words.filter(w => kwSet.has(w)).length;
    score += phrases.filter(phrase => joined.includes(` ${phrase} `)).length;
    if (score > bestScore) { bestScore = score; best = theme; }
  }
  return bestScore > 0 ? best : null;
}
// Flatten every beat/segment cue into one ordered list so "nearby beats" can look both directions
// (matches the flatten pattern storyboard.mjs already uses for its own beat+segment checks).
const flatUnits = [];
beats.forEach((b, i) => {
  flatUnits.push({ label: `beat ${b.id || i}`, cue: b.cue, media: b.media });
  (b.segments || []).forEach((seg, si) => flatUnits.push({ label: `beat ${b.id || i} segment[${si}]`, cue: seg.cue, media: seg.media }));
});
const literalSuggestions = [];
const thematicSuggestions = [];
flatUnits.forEach((u, idx) => {
  if (u.media?.query || u.media?.file) return; // already has a placed pick, nothing to suggest
  const objs = literalObjectMatch(u.cue);
  if (objs.length) {
    // QUERY-FAMILY FORM (2026-07-13 architecture upgrade): suggestions emitted as query_families
    // seeds matching the structured-semantic-beat schema storyboard.mjs enforces (>=2 families).
    literalSuggestions.push(`${u.label}: cue names concrete item(s) [${objs.join(", ")}] — query_families seed: { "literal": ["${objs.join(" ")}"], "detail": ["${objs[0]} close up"], "situational": ["person with ${objs[0]} at home"] } — replace/extend with real interpretations; >=2 substantive families required at draft`);
    return;
  }
  const NEIGHBOR_WINDOW = 2;
  const neighborCues = flatUnits.slice(Math.max(0, idx - NEIGHBOR_WINDOW), idx)
    .concat(flatUnits.slice(idx + 1, idx + 1 + NEIGHBOR_WINDOW)).map(n => n.cue);
  const theme = scoreTheme(neighborCues.length ? neighborCues : [u.cue]);
  if (theme) {
    const v = THEME_VISUALS[theme];
    thematicSuggestions.push(`${u.label}: cue "${(u.cue || "").slice(0, 60)}" has no literal object — query_families seed: { "situational": ["${v.query}"], "reaction": [], "metaphorical": [] } (theme: "${theme}") — DRAFT thematicReason: "${v.reasonHint}" — fill reaction/detail/metaphorical interpretations yourself; this tool never writes draft.json.`);
  }
});
if (literalSuggestions.length || thematicSuggestions.length) {
  console.log(`\n━━━ CONTENT SUGGESTIONS (advisory, draft only — never auto-written) ━━━`);
  console.log(`\nLITERAL MATCH SUGGESTIONS (${literalSuggestions.length}):`);
  for (const s of literalSuggestions) console.log(`  → ${s}`);
  console.log(`\nTHEMATIC/CONTEXTUAL SUGGESTIONS (${thematicSuggestions.length}):`);
  for (const s of thematicSuggestions) console.log(`  → ${s}`);
  console.log("");
}

let elapsed = 0, bareTHSoFar = 0;
const typeCounts = new Map();
const windows = []; // {start,end,label} for the cheap zone-collision heuristic

console.log(`\n━━━ STORYBOARD ADVISOR (advisory only — does not write draft.json) ━━━`);
console.log(`draft: ${path.relative(ROOT, draftPath)}  beats: ${beats.length}  profile: ${doc.styleProfile || "(none)"}\n`);

beats.forEach((b, i) => {
  const dur = estimateBeatDur(b);
  const start = elapsed, end = elapsed + dur;
  const inHook = start < HOOK_WINDOW_SEC;
  const bareTH = isBareTH(b);
  if (bareTH) bareTHSoFar += dur;
  elapsed = end;

  const suggestions = [];

  // 1. TH BUDGET
  const projectedBareFrac = elapsed > 0 ? bareTHSoFar / elapsed : 0;
  if (bareTH && projectedBareFrac > THCEILING) {
    suggestions.push(`TH BUDGET: bare-TH time so far (${(projectedBareFrac * 100).toFixed(0)}%) is already past the ${(THCEILING * 100).toFixed(0)}% ceiling (PRODUCTION_MASTER §4 thCeiling) — suggest broll or a full-frame takeover here instead of leaving this beat bare-TH.`);
  }

  // 2. CARD VARIETY
  const ct = cardTypeOf(b);
  if (ct !== "unspecified") {
    typeCounts.set(ct, (typeCounts.get(ct) || 0) + 1);
    const totalTyped = [...typeCounts.values()].reduce((a, c) => a + c, 0);
    const thisCount = typeCounts.get(ct);
    if (totalTyped >= 4 && thisCount / totalTyped > 0.5) {
      const underused = CATALOG.filter(c => !typeCounts.has(c));
      suggestions.push(`CARD VARIETY: "${ct}" is now ${thisCount}/${totalTyped} (${(thisCount / totalTyped * 100).toFixed(0)}%) of typed beats so far — PRODUCTION_MASTER §10 says rotate widely, never lean on 2-3 favorites. Consider an under-used type if it fits this beat's content: ${underused.slice(0, 4).join(", ") || "(catalog fully sampled)"}`);
    }
  }

  // 3. PACING FIT
  if (prof?.pacing) {
    const segMax = prof.pacing.brollSegmentMax;
    const noSegments = !b.segments || !b.segments.length;
    if (inHook && noSegments && dur > 4) {
      suggestions.push(`PACING FIT: this beat is inside the hook window (t<${HOOK_WINDOW_SEC}s) and has no segments for an estimated ${dur.toFixed(1)}s span — HOOK RULES (§4) want more visual beats here; consider beat.segments to break this into multiple visual moments, or confirm a single held visual is deliberate.`);
    } else if (!inHook && typeof segMax === "number" && noSegments && dur > segMax) {
      suggestions.push(`PACING FIT: no segments and an estimated ${dur.toFixed(1)}s span exceeds profile "${doc.styleProfile}"'s brollSegmentMax (${segMax}s) — this is fine for a calm/explanatory beat IF media.pacingRationale is recorded (storyboard.mjs now hard-checks this); otherwise consider segmenting.`);
    }
  }

  // 4. ZONE FEASIBILITY (cheap heuristic — real geometric check is audit_layout.mjs post-render)
  const collides = windows.find(w => start < w.end && w.start < end);
  if (collides && ct !== "unspecified") {
    suggestions.push(`ZONE FEASIBILITY: this beat's estimated window [${start.toFixed(1)}, ${end.toFixed(1)}]s overlaps "${collides.label}" [${collides.start.toFixed(1)}, ${collides.end.toFixed(1)}]s — if both are full-frame/overlay types they cannot coexist per §5 zone rules; verify concurrent overlays are compatible (e.g. one full-frame + one small corner chip is fine, two full-frame takeovers are not) before finalizing.`);
  }
  windows.push({ start, end, label: `beat ${b.id || i} (${ct})` });

  if (suggestions.length) {
    console.log(`beat ${b.id || i}  [~${start.toFixed(1)}-${end.toFixed(1)}s]  type=${ct}`);
    for (const s of suggestions) console.log(`  → ${s}`);
  }
});

console.log(`\n(${beats.length} beats scanned. Suggestions are advisory — apply or override with your own reasoning while authoring draft.json. Hard enforcement remains storyboard.mjs review|lock and audit_all.mjs.)`);
