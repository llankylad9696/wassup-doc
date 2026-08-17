// DERIVED-RELEVANCE FRESHNESS (2026-08-08).
//
// THE DEFECT THIS CLOSES. relevanceScore is computed when a candidate is fetched and frozen into
// candidates.json. computeBatchHash deliberately excludes it (see lib/batch_hash.mjs), and it must:
// a ranking-only change has no business invalidating a semantic verdict whose reviewer never reads
// relevance -- that separation is what keeps 67 of 78 judgements cached across this very change.
//
// But the same exclusion means a corrected relevance ALGORITHM leaves every persisted score
// untouched, so the shortlist keeps ranking on the old numbers. Proven live: fixing exact-token
// matching moved the ranked top three on 8 of 26 beats, and the only reason the first corrected run
// was right is that an operator happened to run the refresh before the shortlist. An invariant that
// depends on remembering an unusual stage order is not an invariant -- the autonomous path and the
// manual path would make different selections from identical inputs.
//
// SO FRESHNESS IS OWNED BY THE CONSUMER THAT RANKS. Any stage about to rank or filter on
// relevanceScore calls ensureFreshRelevance() first. Materialization does not own this: whether
// media happens to have been downloaded has nothing to do with whether a score is current.
//
// VERSIONED BY BEHAVIOUR, NOT BY TIME. The stamp is a fingerprint of what the scorer actually does
// -- its stopword set, its minimum term length, and the lexical normalization in force. A comment
// edit does not invalidate a corpus; a changed rule table or word list does. Timestamps would make
// every run look stale, and a hand-maintained constant would be forgotten exactly once.
import crypto from "node:crypto";
import { assessCandidateRelevance, relevanceDerivationInputs } from "./provider_clients.mjs";
import { normalizationSignature, DEFAULT_LANGUAGE } from "./lexical_normalization.mjs";

export function relevanceDerivationVersion({ language = DEFAULT_LANGUAGE } = {}) {
  const { stopwords, minimumTermLength } = relevanceDerivationInputs();
  const payload = JSON.stringify({
    schema: 1,
    minimumTermLength,
    stopwords: [...stopwords].sort(),
    normalization: normalizationSignature(language),
  });
  return crypto.createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

/** Recompute every candidate's derived relevance from the CURRENT algorithm, but only when the
 *  persisted stamp says the stored values came from a different one. Returns what happened so the
 *  caller can persist and report honestly.
 *
 *  Idempotent by design: on an already-current sheet this does no work and rewrites nothing, so a
 *  resumed or repeated run neither churns candidates.json nor re-ranks for no reason. */
export function ensureFreshRelevance(sheet, { language = DEFAULT_LANGUAGE } = {}) {
  const version = relevanceDerivationVersion({ language });
  if (sheet.relevanceDerivationVersion === version) return { refreshed: false, changed: 0, version };

  let changed = 0;
  for (const record of Object.values(sheet.items || {})) {
    for (const candidate of record.candidates || []) {
      const fresh = assessCandidateRelevance(candidate.query, [candidate.title, candidate.description, candidate.recordUrl], { language });
      if (candidate.relevanceScore !== fresh.relevanceScore) changed++;
      candidate.relevanceQueryTerms = fresh.queryTerms;
      candidate.relevanceMatchedTerms = fresh.matchedTerms;
      candidate.relevanceNormalizedMatches = fresh.normalizedMatches;
      candidate.relevanceTermCount = fresh.queryTerms.length;
      candidate.relevanceMatchedTermCount = fresh.matchedTerms.length;
      candidate.relevanceCoverage = fresh.relevanceCoverage;
      candidate.relevanceScore = fresh.relevanceScore;
      candidate.relevanceWarning = fresh.relevanceWarning;
    }
  }
  sheet.relevanceDerivationVersion = version;
  return { refreshed: true, changed, version };
}

// Library candidates enter a new beat with a historical source query (older versions used the
// synthetic `library-reuse` query).  Ranking that query against the synthetic title made every
// library row look like a 100% semantic match, even when the remembered bytes were for a different
// product or subject.  Keep the immutable candidate record untouched and derive a beat-local score
// from the current authored intent instead.  This is a ranking hint only: the independent reviewer
// and final selection gates remain authoritative.
export function candidateRelevanceForRecord(record, candidate, { language = DEFAULT_LANGUAGE } = {}) {
  if (!candidate?.libraryMatch && candidate?.provider !== "library")
    return Number(candidate?.relevanceScore || 0);
  const values = [candidate.title, candidate.description, candidate.recordUrl];
  const queries = [
    ...(Array.isArray(record?.queries) ? record.queries : []),
    record?.visualIntent,
    record?.intendedUse,
    ...(Array.isArray(record?.mustShow) ? record.mustShow : []),
  ].map(value => typeof value === "string" ? value.trim() : "").filter(Boolean);
  const scored = queries.map(query => assessCandidateRelevance(query, values, { language }).relevanceScore);
  return scored.length ? Math.max(...scored) : Number(candidate?.libraryMatchScore || 0);
}
