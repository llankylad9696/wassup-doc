# W522 P12 independent actual-media review: make the production route ready (readiness FAIL ahead of EP001 P12)

Kind: diagnosis

START FROM: current HEAD. EP001 is running toward P12 now (ship 70). The supervisor prints, every pass:
`P_READINESS_AHEAD_GAP route.actual-media:p12-independent-review stage=P12`. Director probe in the channel (../channels/titanic-works):
inspectPActualMediaReviewCapability -> {"status":"FAIL","code":"ACTUAL_MEDIA_ROUTE_UNAVAILABLE","adapterId":"p12-luna-actual-media-v1",
"modalities":["image/jpeg","audio/wav"],"transport":null,"serviceBindings":{"transport":false,"identity":false,"packetFactory":false},
"independentIdentitySupported":false}. Read: build/tools/lib/p_actual_media_review.mjs (native Luna vs Gemini "actualMediaReview" policy paths,
policyFor, validatePActualMediaPolicy), lib/p_readiness.mjs (row route.actual-media:p12-independent-review, how the policy is built),
build/config/llm_routing.json (p12-independent-review task, actualMediaReview / productionLunaTransport), lib/p_delivery_adapters.mjs
createP12ProductionServices (P12_FINAL_WATCHTHROUGH observer, Luna authorship check gpt-6-luna), W379 history in plan/HANDOFF_CODEX_20261004.md
(grep "actual-media", "W379", "media observation"), how P09's Gemini audio route was qualified (build/tools/qualify_gemini_p_audio.mjs,
build/qualification/gemini_p_audio_v1.json) as the model for a genuine live qualification. DECISIONS.md: no false blockers; fail closed;
zero spend (Gemini free tier / Codex subscription only).

Do:
1. Facts first (report section "Diagnosis"): which route P12 actually uses in production today for (a) the actual-media review (chapters/final)
   and (b) the final watch-through observer; is the readiness FAIL a real missing capability or a false blocker (readiness inspecting a policy
   that production does not use)? Cite file:line.
2. If false blocker: make the readiness row inspect exactly the route production uses (fail closed only when THAT route is unavailable).
3. If a real gap: implement the missing production binding (transport, identity, packet factory) for the configured route and, if the route
   needs a genuine qualification like P09's, add/extend the qualification tool and RUN it live in the engine checkout ($0; Gemini free tier keys
   via the existing rotation, or Codex subscription Luna), committing the qualification file.
Ownership: lib/p_actual_media_review.mjs, lib/p_readiness.mjs (that row only), lib/p_delivery_adapters.mjs (P12 services binding only),
build/config/llm_routing.json (P12 route block only), qualification tool/file for this route, lib/gate_integrity.mjs, tests.
Acceptance (run all, report each): node --check on changed files; your tests; test_p_readiness.mjs; test_p_readiness_ahead_gaps.mjs;
test_p12_p13_pipeline.mjs; test_p12_targeted_repair.mjs; test_w515_critic_and_must_avoid.mjs; test_w466_p11_p12_contracts.mjs;
test_production_routing.mjs; test_architecture_regressions.mjs; and the readiness probe against ../channels/titanic-works (read-only) showing
the row PASS (or the exact remaining blocker).
Report header lists exact files changed. Commit naming W522 (if the sandbox blocks git, leave the diff and say so).
