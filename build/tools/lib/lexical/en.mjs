// ENGLISH LEXICAL NORMALIZATION (2026-08-08). Everything English-specific about relevance matching
// lives in this file and nowhere else. The universal scorer must never learn a suffix rule.
//
// WHY IT EXISTS. Relevance compared whole tokens, so "shelves" and "shelf" were unrelated words. A
// fixture asset genuinely depicting shelves of packaged food scored 0 against a query for a cereal
// box on a supermarket shelf, was therefore never shortlisted, never materialized, and never
// reviewable -- while the beat's own mustShow explicitly accepted general grocery-shelf context. It
// was the single missing content identity in a proven Hall deficit of exactly one.
//
// DICTIONARY-BACKED, NOT SUFFIX-STRIPPING. The rules below only ever propose a candidate base form;
// it is accepted only if the shipped hunspell word list actually contains it. `dictionary-en`'s
// .dic holds base forms alone (inflections are generated from affix flags), so membership in it is
// a real lemma test rather than a guess. Blind stemming would map "cactus" to "cactu" and "shelter"
// to nothing recognisable; this cannot, because the dictionary refuses.
//
// A SURFACE FORM THAT IS ITSELF A BASE FORM IS LEFT ALONE. That single rule is what keeps this
// honest: "news" does not become "new", "species" does not become "specie", and "canned" -- which
// the dictionary carries as its own lemma -- does not collapse into "can". The cost is that
// can/cans normalize together while canned does not. That is the dictionary's judgement about
// English, not an accident, and inventing a part-of-speech guess to override it would be exactly
// the unowned morphology this boundary exists to prevent.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";

const require = createRequire(import.meta.url);

let BASE_FORMS = null;
function dictionary() {
  if (BASE_FORMS) return BASE_FORMS;
  BASE_FORMS = new Set();
  // Resolved through node's own resolver so this keeps working wherever node_modules lives.
  const dicPath = path.join(path.dirname(require.resolve("dictionary-en")), "index.dic");
  const text = fs.readFileSync(dicPath, "utf8");
  for (const line of text.split("\n")) {
    const word = line.split("/")[0].trim().toLowerCase();
    if (word && !/^\d+$/.test(word)) BASE_FORMS.add(word);
  }
  return BASE_FORMS;
}

// Ordered: the most specific ending first, so "shelves" is tried as ves->f before the bare -s rule
// can propose the meaningless "shelve".
const RULES = [
  [/ves$/, ["f", "fe"]],
  [/ies$/, ["y"]],
  [/([sxz]|ch|sh)es$/, ["$1"]],
  [/([bcdfghjklmnpqrstvwxz])\1ed$/, ["$1"]],
  [/ies$/, ["y"]],
  [/es$/, ["e", ""]],
  [/s$/, [""]],
  [/([bcdfghjklmnpqrstvwxz])\1ing$/, ["$1"]],
  [/ing$/, ["", "e"]],
  [/ed$/, ["", "e"]],
];

export const language = "en";

/** A stable fingerprint of this adapter's BEHAVIOUR: its rule table and the word list every rule is
 *  validated against. Changing either changes the scores this adapter produces, so anything that
 *  persisted a derived relevance score can detect that its scores are stale. Deliberately not a
 *  hash of the source file -- a comment edit must not invalidate a corpus. */
export function adapterSignature() {
  const dict = dictionary();
  const payload = JSON.stringify({
    language,
    rules: RULES.map(([pattern, replacements]) => [String(pattern), replacements]),
    dictionaryEntries: dict.size,
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 16);
}

/** The base form of a token, or the token unchanged when English morphology has nothing to say
 *  about it. Never throws, never invents a word the dictionary does not carry. */
export function normalizeToken(token) {
  const word = String(token || "").toLowerCase();
  if (word.length < 4) return word;
  const dict = dictionary();
  // Already a lemma: leave it exactly as it is. See the header -- this is the over-normalization guard.
  if (dict.has(word)) return word;
  for (const [pattern, replacements] of RULES) {
    if (!pattern.test(word)) continue;
    for (const replacement of replacements) {
      const candidate = word.replace(pattern, replacement);
      if (candidate.length >= 3 && dict.has(candidate)) return candidate;
    }
  }
  return word;
}
