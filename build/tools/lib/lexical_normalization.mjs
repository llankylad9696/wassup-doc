// LEXICAL NORMALIZATION BOUNDARY (2026-08-08).
//
// WHO OWNS WHAT. Niche and channel profiles own domain MEANING -- what a grocery episode is about.
// This boundary owns lexical EQUIVALENCE -- that "shelves" and "shelf" are the same word. Those are
// different questions and they must not be answered in the same place: putting inflection lists in
// a niche profile makes every niche, in every language, accumulate its own copy of English grammar.
//
// THIS FILE KNOWS NO MORPHOLOGY. It selects an adapter by language and calls it. Every suffix rule
// lives inside the adapter that owns that language (see lexical/en.mjs).
//
// UNSUPPORTED LANGUAGES FALL BACK TO EXACT MATCHING, NEVER TO ENGLISH. Applying English morphology
// to Spanish or Japanese would silently produce confident nonsense -- worse than the exact-token
// behaviour it replaced, because it would look like it was working. A language without an adapter
// gets identity normalization, which is precisely the old, honest behaviour.
import * as en from "./lexical/en.mjs";

const ADAPTERS = new Map([["en", en]]);

// The episode language is not yet resolved through a context stack (that is Phase 3's resolved
// context; starting it here would be a migration, not a bug fix). Until then this is the single
// declared default, in one place, rather than an assumption spread across the scorer.
export const DEFAULT_LANGUAGE = "en";

/** The language tag reduced to the subtag an adapter is registered under: "en-GB" -> "en". */
export const languageOf = (language) => String(language || "").toLowerCase().split(/[-_]/)[0];

export const supportsLanguage = (language) => ADAPTERS.has(languageOf(language));

/** Normalize one token for lexical comparison. Returns the token unchanged when the language has no
 *  adapter -- exact matching, the same answer the scorer gave before any of this existed. */
export function normalizeToken(token, { language = DEFAULT_LANGUAGE } = {}) {
  const adapter = ADAPTERS.get(languageOf(language));
  const word = String(token || "").toLowerCase();
  if (!adapter) return word;
  return adapter.normalizeToken(word);
}

/** A fingerprint of the normalization behaviour in force for a language. An unsupported language is
 *  exact matching, which is itself a stable, nameable behaviour rather than an absence. */
export function normalizationSignature(language = DEFAULT_LANGUAGE) {
  const adapter = ADAPTERS.get(languageOf(language));
  return adapter ? `${languageOf(language)}:${adapter.adapterSignature()}` : `${languageOf(language) || "unknown"}:exact-token`;
}

/** Normalize a list of tokens, preserving order and dropping nothing. The caller keeps the raw
 *  tokens: normalization is an ADDITIONAL comparison key, never a replacement for the evidence. */
export function normalizeTokens(tokens, options) {
  return tokens.map((token) => normalizeToken(token, options));
}
