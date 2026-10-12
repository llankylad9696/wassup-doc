# W524 P12 final watch-through observer: production binding (real P12 blocker found by W522)

Kind: diagnosis + implementation

START FROM: current HEAD (W522 committed 5845cc9: Gemini actual-media route re-qualified live; read plan/orders/W522/W522.report.md).
EP001 is running toward P12 now. W522 found: P12 final watch-through calls `services.finalWatchthroughReviewTransport`
(build/tools/lib/p_actual_media_review.mjs ~line 97, scope P12_FINAL_WATCHTHROUGH) and p_delivery_adapters.mjs runFinalWatchthroughReview
(~line 618) requires a Codex-subscription gpt-6-luna, reasoningEffort high, Luna route receipt (validateLunaReceipt, task p12-independent-review)
that observed the exact JPEG frames + WAV audio sample bytes and returns per-sample verdicts (authoredBy.model gpt-6-luna) with the optional
CRITIC_DEFECT_CONTRACT defect objects. No production code binds that observer, so P12 fails CAPABILITY_UNAVAILABLE / AUTH_UNAVAILABLE.
Read: p_actual_media_review.mjs (createNativePActualMediaReviewTransport: how the native Luna path already sends media), lib/codex_native_request.mjs,
lib/codex_bounded_response.mjs, lib/p_luna_routes.mjs, lib/codex_accounts.mjs (W521: accounts A/B/C, login-verified selection, pre-dispatch
fallback), p_delivery_adapters.mjs createP12ProductionServices, build/config/llm_routing.json p12-independent-review, W515 report
(plan/orders/W515) for the critic loop. DECISIONS.md: zero spend (Codex subscription only), fail closed, no false blockers, Luna = observer only.

Do:
1. Facts (report "Diagnosis"): can the Codex CLI route used by the native Luna transport attach WAV audio, or only images? Cite code + a live
   probe ($0, Codex subscription, any logged-in account) proving it. Where should services.finalWatchthroughReviewTransport be constructed in production?
2. Implement the production binding for services.finalWatchthroughReviewTransport using the existing native Luna machinery (account rotation,
   receipts, bounded response), returning exactly the envelope runFinalWatchthroughReview validates. Cache per sample by exact media sha256 +
   prompt/contract digest + model so a P12 repair re-reviews only the changed samples (user HARD RULE: never redo unchanged work).
3. If WAV cannot be attached to Codex: implement frames now, and in the report give the evidence and the options for the audio part (do not
   pick a substitute that changes the authorship contract); the director decides.
4. Add/extend a readiness row so P_READINESS_AHEAD_GAP reports this observer's real status ahead of P12.
5. Run one live end-to-end probe of the bound observer on a small synthetic sample set (2 frames + 1 short WAV) in your worktree ($0) and save it.
Ownership: lib/p_actual_media_review.mjs (watch-through observer only), lib/p_delivery_adapters.mjs (P12 services binding only), lib/p_luna_routes.mjs
(only if needed), lib/p_readiness.mjs (one row), build/config/llm_routing.json (P12 block only), lib/gate_integrity.mjs, tests.
Acceptance (run all, report each): node --check on changed files; your tests; test_p_readiness.mjs; test_p_readiness_ahead_gaps.mjs;
test_p12_p13_pipeline.mjs; test_p12_targeted_repair.mjs; test_w515_critic_and_must_avoid.mjs; test_w515_p12_repair_wiring.mjs;
test_w466_p11_p12_contracts.mjs; test_production_routing.mjs; test_route_health_codex_accounts.mjs; test_architecture_regressions.mjs.
Report header lists exact files changed. Commit naming W524 (if the sandbox blocks git, leave the diff and say so).
