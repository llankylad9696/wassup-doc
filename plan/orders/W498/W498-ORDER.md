# W498 P07 allocation sees what each candidate shows (candidateSummary + visual role)

Kind: complex

START FROM: HEAD (3376a14 or later). Read first: plan/orders/W496/VISUAL_PLAN_CONTRACT.md (frozen interface - implement
the "Consumer: P07 allocation" section exactly). W497 (parallel lane) adds `visualAssessment` to P05 checks; you only READ
it, tolerating its absence (nulls).

Problem (verified): build/tools/p07_base_allocation.mjs sends Opus `options` of {candidateId, treatmentId, subjectBbox?,
treatmentRank} only (compactOptions, ~line 205). Opus allocates each beat without knowing what any candidate shows.

Do:
1. Build candidateSummary per candidate from the P05/P06 artifacts P07 already reads (find where P07 gets the inventory /
   checks; follow existing readPArtifact usage): caption + visualScore + visualVerdict from the P05 check's
   visualAssessment (null when absent), shotScale, mediaType, durationMs (technical), providerId. Attach it to each option
   in compactOptions (one summary per candidate; keep the payload compact - no URLs, no hashes).
2. Each opportunity in the allocator payload carries visualRole and idealShot from requirement.visualPlan (null when
   absent).
3. Add one systemText line: choose the candidate whose caption best shows the shot's idealShot for its visualRole; prefer
   visualVerdict MATCH over PARTIAL; vary shotScale across consecutive shots; never choose a candidate whose caption
   contradicts the narration.
4. The allocation request identity (requestId / any reuse key) must include the summaries so a changed caption re-asks.
5. Tests: extend build/tools/test_p07_base_allocation.mjs (or a new test_w498_p07_candidate_summary.mjs registered in
   build/tools/lib/gate_integrity.mjs) asserting the payload carries summaries + role/idealShot, nulls when absent, and
   the identity changes when a caption changes.

Files you may change: build/tools/p07_base_allocation.mjs, build/tools/test_p07_base_allocation.mjs,
build/tools/test_w498_p07_candidate_summary.mjs, build/tools/lib/gate_integrity.mjs (registration line only).

Acceptance (run all, report each result):
- node --check on every changed .mjs
- node build/tools/test_p07_base_allocation.mjs (and the new test if added)
- node build/tools/test_p07_p10_contract.mjs
- node build/tools/test_w494_field_contracts.mjs
- node build/tools/test_architecture_regressions.mjs
Commit on your lane branch with a message naming W498. Report: files changed, test results, any decision you could not
make (do not guess - list it).
