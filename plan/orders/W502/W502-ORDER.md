# W502 Fair-use lane: any provider's non-open / rights-unknown media can be admitted under the existing caps

Kind: complex

START FROM: HEAD (a094bf5 or later). Read first: plan/orders/W500/REPORT.md (audit, file:line drop points),
plan/ONE_SHOT_BUILD/DECISIONS.md rows "Fair-use excerpts" (2026-10-08) and "Hold EP001 ..." (2026-10-12, user: "media that
doesn't necessarily have the correct rights but fits into our new fair use system should be approved").

Keep the user's policy exactly: automatic fallback used only where no open-licence candidate covers the requirement;
caps 6 s/clip, 12 s/source/episode, 2% runtime (build/config/credited_excerpt_policy.json - do NOT change the numbers);
lower-left CREDIT label; source audio stripped; commentaryPurpose + claimSupported recorded. Open licences always preferred.

Problem (W500): only YouTube standard-licence results are normalized to rights basis "fair-use-transformative-excerpt".
Every other provider's non-open or rights-unknown record (IA/LOC "rights unknown", Wikimedia non-free, Smithsonian non-CC0,
NARA/DPLA unclear) is normalized to rights.status UNKNOWN and dropped before materialization
(lib/p_media_adapters.mjs adaptS13S15CandidateChecks ~213-218), and the lane admits video only.

Do:
1. Rights normalization (lib/candidate_normalizer.mjs and/or lib/rights_licenses.mjs): a candidate whose rights are not a
   known open/owned/licensed basis, but which has a provider record URL (sourceUrl/recordUrl) usable as evidence, gets
   rights {status:"KNOWN", license:"fair-use-transformative-excerpt", evidenceUri:<record URL>, statement:<provider
   rights text or "rights not stated by <provider>">, originalRights:<the provider's raw rights fields>} - the same shape
   YouTube already produces (lib/provider_clients.mjs youtubeRightsFor). Records with an explicit prohibition we can
   detect (e.g. "no reuse", "all rights reserved, no reproduction") stay INVALID.
2. Admission (lib/fair_use_fallback.mjs buildFairUseAdmission and the P10 cap checks): allow still images as well as video;
   a still's on-screen duration counts against the same seconds caps (6 s per placement, 12 s per source, 2% runtime).
   Keep every other predicate (open-coverage suppression, claim linkage, credit, window binding).
3. Credits: lib/fair_use_fallback.mjs credit derivation produces "CREDIT: <creator or institution> / <provider name>" for
   non-YouTube sources (fall back to the provider name).
4. Tests: extend build/tools/test_fair_use_fallback.mjs (and any normalizer test) for: IA rights-unknown video -> fallback
   basis; Wikimedia non-free image -> fallback basis, admitted only when no open candidate covers the requirement; image
   seconds counted against caps; explicit prohibition stays INVALID; open-licence candidates unchanged.

Files you may change: build/tools/lib/candidate_normalizer.mjs, build/tools/lib/rights_licenses.mjs,
build/tools/lib/fair_use_fallback.mjs, build/tools/lib/p_media_adapters.mjs (only the rights gate lines), the tests named
above, build/tools/lib/gate_integrity.mjs (registration only, if you add a test file).

Acceptance (run all, report each):
- node --check on every changed .mjs
- node build/tools/test_fair_use_fallback.mjs
- node build/tools/test_p03_p06_pipeline.mjs
- node build/tools/test_w358_p04_p06_real.mjs
- node build/tools/test_w495_p04_sourcing.mjs
- node build/tools/test_architecture_regressions.mjs
Commit on your lane branch naming W502 (if the sandbox blocks git, leave the diff and say so). Report files changed,
results, and any decision you could not make.
