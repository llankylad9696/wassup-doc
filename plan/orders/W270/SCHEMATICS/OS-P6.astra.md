# OS-P6 — W416 bounded-response Luna admission
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
build/config/llm_routing.json
build/tools/lib/codex_bounded_response.mjs
build/tools/lib/codex_text_client.mjs
build/tools/lib/p_luna_routes.mjs
build/tools/lib/p_codex_admission_services.mjs
build/tools/lib/llm_limits.mjs
build/schemas/PLunaRouteEvidenceV1.schema.json
build/schemas/PLunaReceiptSetV1.schema.json
plan/tools/p01_luna_canary.mjs
build/tools/test_codex_bounded_response.mjs
build/tools/test_p_codex_admission_services.mjs
build/tools/test_codex_admission_catalogue.mjs
build/tools/test_codex_text_client.mjs
plan/tools/test_p01_luna_canary.mjs

Objective: finish and audit W416's already integrated bounded-response-v1 admission for Codex subscription Luna tasks.
Forbidden: QUALIFIED_CODEX_CLI_PROFILES positive row, native-admission weakening, arbitrary CLI launcher, API fallback, paid route, provider/account calls, P1 runtime/gates and stage producer files.
Preserve: native-reservation-v1 for API transports, zero native CLI qualification in production, stable launcher identity, thirty-five-percent output reservation arithmetic where native applies, complete completion validation, exact response schema and route receipts.
Exact behavior: llm_routing.json productionLunaTransport declares outputAdmissionClass=bounded-response-v1 and boundedContextCeilingTokens=32768 as a deliberately conservative local request envelope, not a claimed provider context window. validateProductionLunaPolicy accepts the class only for codex-exec/gpt-6-luna/registered task/account with a strict responseJsonSchema; reject route claim without schema. createBoundedRequest computes UTF-8 request byte length including stable instructions, user input, schema and wrapper; conservative pre-dispatch estimate ceil(bytes/2)+2048 tokens and require estimatedInput+requestedOutputTokens+ceil(0.35*requestedOutputTokens) <= boundedContextCeilingTokens; absent/invalid ceiling rejects. Prompt declares logical and byte limits; CLI --output-schema enforces wire object with one payload. validateBoundedWireResponse requires exact successful terminal event, one complete JSON payload, schema, maxResponseBytes=requestedOutputTokens*4, maxWireBytes=maxResponseBytes*6+256, matching event/output file hashes, no trailing text, no truncation. validateLlmCompletion then stage semantic validator must pass. Receipt records admissionClass=bounded-response-v1, request/wire/schema/launcher hashes, unavailable provider token usage honestly. No inference occurs on failed admission. This is bounded accepted output, not a native cap on hidden reasoning or billing.
Current runLunaCompletion chooses codex-session whenever a session registration exists; that path cannot satisfy bounded-response-v1 and deterministically blocks. For the bounded class select codex-exec with the pinned CLI even when a session registration exists; require the selected codex-a/codex-b subscription account to be authenticated for that CLI and prove zero incremental charge before dispatch. Never pass bounded evidence to codex-session. Do not fall back to another account, host or paid API on absence. The native class keeps its current host selection. Remove random UUID substitutions for missing provider requestId, responseId or sessionId: report unavailable and refuse receipt completion when its schema requires a real ID. Do not label costUsd=0 without current subscription billing-class evidence.
Tests: "bounded response admits schema-bound Codex route"; "registered session routes through pinned codex-exec for bounded class"; "unavailable CLI authentication refuses before inference"; "oversized request rejects before process start"; "truncated and extra output rejects"; "unknown context ceiling rejects"; "API route still requires native reservation"; "bounded route without schema rejects"; "receipt records admission class without invented usage or IDs"; "native profile catalogue remains empty". Keep current tests intact.
Export main(argv,deps) from plan/tools/p01_luna_canary.mjs. Director command: node plan/tools/p01_luna_canary.mjs --root <contained-scratch-root> --account codex-a --max-incremental-cost-usd 0 --output <contained-json>. It makes exactly one synthetic public P01 chapter-shape request through runLunaCompletion with responseJsonSchema, verifies returned chapter/beat IDs and complete route receipt, writes sanitized hashes/IDs/usage-or-unavailable, and never touches episode input. test_p01_luna_canary.mjs names "one P01-shaped bounded call records honest receipt" and "canary rejects paid or out-of-root output before inference". Lane does not call provider.
Stop if CLI does not support --output-schema on pinned launcher or context limit is not evidenced; typed capability block, no guessed positive.
Acceptance:
node --test build/tools/test_codex_bounded_response.mjs
node --test build/tools/test_p_codex_admission_services.mjs
node --test build/tools/test_codex_admission_catalogue.mjs
node --test build/tools/test_codex_text_client.mjs
node --test plan/tools/test_p01_luna_canary.mjs
