# W500 Read-only audit: does media that qualifies under the fair-use system get approved end to end?

Kind: facts

START FROM: HEAD. Rules: READ-ONLY. Change no engine files. Write only plan/orders/W500/REPORT.md. No network.
Context: user 2026-10-12: rights can be checked before selection, but media without open rights that fits the engine's
fair-use allowances must be approved. Relevant code: lib/fair_use_fallback.mjs, lib/rights_licenses.mjs
(isFallbackRightsBasis), p05_checks.mjs (orderFallbackLast, buildFairUseAdmission), lib/p_media_adapters.mjs
(materializePSource refuses rights.status!=="KNOWN"; adaptS13S15CandidateChecks), lib/candidate_normalizer.mjs (rights
normalization per provider), lib/provider_frontier.mjs, build/config/credited_excerpt_policy.json,
youtube_transformative_policy.json, P06-P10 consumers of the admission.
Do: trace a candidate whose rights are NOT open (e.g. YouTube standard licence, IA/LOC "rights unknown", Wikimedia
non-free, Smithsonian non-CC0) from provider normalization through P04, P05, P06, P07, P08, P10 to render. At every point
where it can be dropped, rejected, or never reach fair-use admission, give file:line, the condition, and what the fair-use
policy says should happen (cite the policy file). Also report: which providers' candidates can ever enter fair use today,
and whether the admission limits (duration/lane, credit label, audio stripping) are enforced at render. Facts only,
file:line citations, ranked by how many EP001 candidates each drop point would affect.
