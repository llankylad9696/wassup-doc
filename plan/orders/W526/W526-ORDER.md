# W526 Qualification implementation bindings: bind only the code a route executes (no false re-qualification)

Kind: complex

START FROM: current HEAD. User HARD RULE (2026-10-12): nothing unchanged is ever redone; every wall-clock cost must be justified.
DECISIONS.md: no false blockers (no over-wide hashes); reuse identity binds exactly the inputs that can change the result.

Facts (director, 2026-10-12): live qualifications bind whole-file sha256 of shared modules. build/qualification/gemini_p_audio_v1.json binds
build/tools/lib/llm_client.mjs (~whole Gemini/OpenAI/Claude client) and build/qualification/gemini_actual_media_v1.json binds observer +
llm_client + qualification modules. Today a one-line change in llm_client.mjs (the pinned actual-media response-schema hash constant, a
P12-only value) made the P09 audio qualification stale, forcing a live re-qualification (minutes of wall clock, free-tier quota), and W522
found the same after an unrelated llm_client edit. Every engine change touching llm_client.mjs re-qualifies every Gemini route.

Do:
1. Inventory every qualification file under build/qualification/ and what implementation identity each binds (file, function, constant), and
   which readiness rows / validators recompute it (cite file:line).
2. Replace whole-file bindings of shared modules with a route-scoped implementation identity: the exact functions/constants the route's
   request path executes (e.g. a static closure: the route's own modules + the named exported functions it calls in shared modules, hashed
   from their source text via a small deterministic extractor), plus the request-shaping config (task spec, schema, prompt constants).
   Changes outside that closure must not stale the qualification; any change inside it must (fail closed). Keep a version field so the
   format change re-qualifies exactly once.
3. Prove it with tests: (a) editing an unrelated function/constant in llm_client.mjs leaves P09 and P12 qualifications valid; (b) editing the
   Gemini request builder or the route's schema/prompt constant stales them; (c) the extractor is deterministic across CRLF/LF.
4. Do NOT run live qualifications (the director re-runs them on main after integration).
Ownership: build/tools/lib/gemini_p_audio_qualification.mjs, lib/gemini_actual_media_qualification.mjs, lib/gemini_actual_media_observer.mjs
(qualification binding only), lib/luna_image_watchthrough_qualification.mjs, a new lib/route_implementation_identity.mjs, readiness/validator
callers of those bindings, lib/gate_integrity.mjs, tests.
Acceptance (run all, report each): node --check; your tests; test_gemini_actual_media_observer.mjs; test_gemini_actual_media_qualification.mjs;
test_w525_watchthrough_split.mjs; test_p_readiness.mjs; test_p_readiness_ahead_gaps.mjs; every test_*p_audio*.mjs and test_*qualif*.mjs;
test_architecture_regressions.mjs. Report header lists exact files changed. Commit naming W526 (if the sandbox blocks git, leave the diff and say so).
