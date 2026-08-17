#!/usr/bin/env node
// LEXICAL NORMALIZATION IN RELEVANCE SCORING. Relevance compared whole tokens, so "shelves" and
// "shelf" were unrelated words. Live consequence: a fixture video genuinely showing shelves of
// packaged food scored 0 against a cereal-shelf query whose own mustShow explicitly accepted general
// grocery-shelf context -- so it was never shortlisted, never materialized, never reviewable, and it
// was the single missing content identity in a proven Hall deficit of exactly one.
//
// These checks pin both directions: the morphology that must now be recovered, AND the
// over-normalization that must never creep in behind it.
import assert from "node:assert/strict";
import fs from "node:fs";
import { ensureFreshRelevance, relevanceDerivationVersion, candidateRelevanceForRecord } from "./lib/relevance_derivation.mjs";
import { normalizeToken, supportsLanguage, DEFAULT_LANGUAGE } from "./lib/lexical_normalization.mjs";
import { assessCandidateRelevance } from "./lib/provider_clients.mjs";

let failures = 0;
const check = (name, fn) => {
  try { fn(); console.log(`  ok   ${name}`); }
  catch (error) { failures++; console.log(`  FAIL ${name}\n       ${error.message.split("\n")[0]}`); }
};

console.log("LEXICAL RELEVANCE NORMALIZATION");

check("shelf and shelves normalize to one form", () => {
  assert.equal(normalizeToken("shelves"), "shelf");
  assert.equal(normalizeToken("shelf"), "shelf");
});

check("can and cans normalize to one form", () => {
  assert.equal(normalizeToken("cans"), "can");
  assert.equal(normalizeToken("can"), "can");
});

check("canned stays its own lemma, because the dictionary carries it as one", () => {
  // Deliberate and documented: "canned" is a dictionary headword, and the guard that protects
  // "news" from becoming "new" protects this too. Collapsing it would need part-of-speech
  // knowledge this normalizer does not have and must not fake.
  assert.equal(normalizeToken("canned"), "canned");
});

check("package and packages normalize to one form", () => {
  assert.equal(normalizeToken("packages"), "package");
  assert.equal(normalizeToken("package"), "package");
});

check("regular inflections resolve to their dictionary base", () => {
  assert.equal(normalizeToken("categories"), "category");
  assert.equal(normalizeToken("bottles"), "bottle");
  assert.equal(normalizeToken("stacked"), "stack");
});

check("an unrelated token is not pulled toward a similar-looking word", () => {
  // The failure this guards: prefix or fuzzy matching would happily relate these to "shelf".
  assert.equal(normalizeToken("shelter"), "shelter");
  assert.equal(normalizeToken("shelving"), "shelving");
  assert.notEqual(normalizeToken("shelter"), normalizeToken("shelves"));
});

check("words that merely look inflected are left intact", () => {
  for (const word of ["news", "species", "cactus", "address", "focus"]) {
    assert.equal(normalizeToken(word), word, `${word} was over-normalized`);
  }
});

check("brand tokens the dictionary does not know survive unchanged", () => {
  // The guarantee is bounded and worth stating exactly: a token with no dictionary base form
  // cannot be normalized into one, because every rule must land on a real headword. A name the
  // dictionary DOES carry ("watsons" -> "watson") still inflects, which is correct English and
  // helps relevance rather than harming it -- the two are different cases, not one leaky rule.
  for (const word of ["kikkoman", "pexels", "hyperframes"]) {
    assert.equal(normalizeToken(word), word, `${word} was altered`);
  }
});

check("an unsupported language falls back to exact matching, never to English morphology", () => {
  assert.equal(supportsLanguage("es"), false);
  assert.equal(normalizeToken("shelves", { language: "es-ES" }), "shelves");
  assert.equal(normalizeToken("estantes", { language: "es" }), "estantes");
  // And the default language is declared in one place rather than assumed at each call site.
  assert.equal(DEFAULT_LANGUAGE, "en");
});

check("a locale tag resolves to its language adapter", () => {
  assert.equal(normalizeToken("shelves", { language: "en-GB" }), "shelf");
});

// ------------------------------------------------------------ the live blocking case

check("the proven blocker: shelves-of-packaged-food scores above zero for a shelf query", () => {
  const before = { queryTerms: ["cereal", "shelf"], exactOnly: 0 };
  const result = assessCandidateRelevance(
    "cereal box supermarket shelf grocery shelf video",
    ["shelves stacked with packaged food", "Fixture corpus asset depicting shelves stacked with packaged food.", ""],
  );
  assert.deepEqual(result.queryTerms, before.queryTerms);
  assert.ok(result.relevanceScore > before.exactOnly, `scored ${result.relevanceScore}, the exact-token scorer gave 0`);
  assert.deepEqual(result.matchedTerms, ["shelf"]);
  // Recorded as a morphological match, not passed off as a literal subject hit.
  assert.deepEqual(result.normalizedMatches, ["shelf"]);
});

check("normalization adds matches without inventing them", () => {
  const result = assessCandidateRelevance("cereal box supermarket shelf grocery shelf video",
    ["water running from a kitchen tap into a sink", "", ""]);
  assert.equal(result.relevanceScore, 0, "an genuinely unrelated candidate must still score zero");
  assert.deepEqual(result.normalizedMatches, []);
});

check("an exact match is still recorded as exact, not as normalized", () => {
  const result = assessCandidateRelevance("cereal box supermarket shelf grocery shelf video",
    ["a breakfast cereal box standing on a supermarket shelf", "", ""]);
  assert.deepEqual(result.matchedTerms, ["cereal", "shelf"]);
  assert.deepEqual(result.normalizedMatches, [], "neither term needed normalization");
  assert.equal(result.relevanceScore, 100);
});

// ------------------------------------------------------------ derived-relevance freshness
//
// The defect: relevanceScore is frozen into candidates.json at fetch time and deliberately excluded
// from batchHash, so correcting the relevance ALGORITHM left every stored score untouched and the
// shortlist kept ranking on the old numbers. The first corrected run was only right because an
// operator happened to refresh before shortlisting -- which means the autonomous path and the manual
// path could make different selections from identical inputs.

const staleSheet = () => ({
  items: {
    a_beat: {
      mediaType: "video",
      candidates: [
        { id: "fixture-local:shelves-stacked-with-packaged", query: "cereal box supermarket shelf grocery shelf video", title: "shelves stacked with packaged food", description: "", recordUrl: "", relevanceScore: 0 },
        { id: "fixture-local:water-tap", query: "cereal box supermarket shelf grocery shelf video", title: "water running from a kitchen tap into a sink", description: "", recordUrl: "", relevanceScore: 0 },
      ],
    },
  },
});

check("a sheet with no derivation stamp is refreshed before it can be ranked", () => {
  const sheet = staleSheet();
  const result = ensureFreshRelevance(sheet);
  assert.equal(result.refreshed, true);
  assert.equal(result.changed, 1, "only the candidate whose score actually moves counts as changed");
  assert.equal(sheet.items.a_beat.candidates[0].relevanceScore, 50, "the previously unreachable candidate now ranks");
  assert.equal(sheet.items.a_beat.candidates[1].relevanceScore, 0, "an unrelated candidate stays at zero");
  assert.equal(sheet.relevanceDerivationVersion, relevanceDerivationVersion());
});

check("a sheet stamped with a DIFFERENT derivation is refreshed", () => {
  const sheet = staleSheet();
  sheet.relevanceDerivationVersion = "some-earlier-algorithm";
  assert.equal(ensureFreshRelevance(sheet).refreshed, true);
  assert.equal(sheet.items.a_beat.candidates[0].relevanceScore, 50);
});

check("a sheet already on the current derivation is not recomputed or rewritten", () => {
  const sheet = staleSheet();
  ensureFreshRelevance(sheet);
  const second = ensureFreshRelevance(sheet);
  assert.equal(second.refreshed, false, "a resumed or repeated run must not churn candidates.json");
  assert.equal(second.changed, 0);
});

check("historical library reuse is ranked against the current beat, not synthetic library-reuse text", () => {
  const record = {
    queries: ["Wonder Bread Classic White grocery shelf video"],
    visualIntent: "Show Wonder Bread Classic White on a grocery shelf",
    mustShow: ["literal Wonder Bread package or truthful bread-category context"],
  };
  const unrelated = {
    provider: "library", libraryMatch: true, query: "library-reuse",
    title: "Library reuse: Yellow corn flakes breakfast cereal pouring into a bowl",
    description: "Yellow corn flakes cereal in a bowl", recordUrl: "",
    relevanceScore: 120,
  };
  const relevant = {
    provider: "library", libraryMatch: true, query: "library-reuse",
    title: "Library reuse: Wonder Bread package on a grocery shelf",
    description: "Wonder Bread package in a grocery aisle", recordUrl: "",
    relevanceScore: 120,
  };
  assert.ok(candidateRelevanceForRecord(record, relevant) > candidateRelevanceForRecord(record, unrelated));
  assert.ok(candidateRelevanceForRecord(record, unrelated) < 120, "synthetic library-reuse must never remain a perfect match");
});

check("the derivation version tracks behaviour, not time", () => {
  // Two calls in the same process and a fresh computation must agree; nothing time-based may leak in.
  assert.equal(relevanceDerivationVersion(), relevanceDerivationVersion());
  assert.match(relevanceDerivationVersion(), /^[0-9a-f]{24}$/);
  // And it is language-aware: an unsupported language is exact matching, a different behaviour.
  assert.notEqual(relevanceDerivationVersion({ language: "en" }), relevanceDerivationVersion({ language: "es" }));
});

check("the shortlist stage refreshes relevance BEFORE it ranks, not after", () => {
  // The canonical-order guard. Materialization must never be the thing that makes ranking current:
  // whether media happens to have been downloaded has nothing to do with whether a score is fresh.
  const source = fs.readFileSync(new URL("./author_media_shortlist.mjs", import.meta.url), "utf8");
  const refresh = source.indexOf("ensureFreshRelevance(");
  // Anchored on the CALL in main(), not on the function definition that appears earlier in the file.
  const rank = source.indexOf("const beats = eligibility(sheet)");
  assert.ok(refresh > 0, "the shortlist producer must guarantee fresh relevance itself");
  assert.ok(rank > 0);
  assert.ok(refresh < rank, "relevance must be refreshed before any candidate is ranked or filtered");
});

console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
