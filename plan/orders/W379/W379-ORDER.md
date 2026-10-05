# W379 — reusable qualified Gemini actual-media observer

Kind: implementation
Worker: gpt-6-luna
max_output_tokens: 6500
final_reserve: 2275

Implement directly. You are the already-dispatched receiving worker: never redispatch. Read `plan/orders/W270/SCHEMATICS/W379.astra.md` as the exact API/schema/transport/qualification/acceptance specification and `plan/orders/W375/W375.media-port.astra.md` as coordinated boundary decisions. No implementation choices are delegated. Record actual source HEAD; unrelated concurrent W377/W378 changes do not authorize expanding Files.

User's reuse directive and safe pool confirmation are recorded in `plan/orders/W375/gemini-pool-confirmation.json`:19 configured/distinct keys and19 configured quota buckets in engine and channel. Preserve existing S implementations, approvals, scope-qualified evidence and resume artifacts as specified by the reuse map. New qualification covers only the new combined JPEG+WAV/provenance contract; do not requalify unchanged behavior or ask for billing proof. Engine must not import plan evidence.

Files:
- build/config/llm_routing.json
- build/config/standing_user_authorizations.json
- build/tools/lib/llm_client.mjs
- build/tools/lib/gemini_actual_media_observer.mjs
- build/tools/lib/gemini_actual_media_qualification.mjs
- build/tools/qualify_gemini_actual_media.mjs
- build/tools/test_gemini_actual_media_observer.mjs
- build/tools/test_gemini_actual_media_qualification.mjs

Use existing generateContent transport/admission/strict completion and exact gemini-3-flash-preview route. Preserve the existing19-key pool and project-shared quotas, eligible rotation on typed429, durable cooldowns and saved-work resume; no replacement pool or model fallback. Record current user's verbatim free-tier attestation/hash in existing canonical standing_user_authorizations config as specified; no billing re-confirmation/document prerequisite. Preserve actual JPEG+WAV bytes, complete observations, authentic provenance, independence and genuine combined-media qualification. Director derives the benchmark from retained approved narration/alignment and treatment visual evidence using the exact source-verification procedure; do not ask user for a new benchmark. No invented labels, transcript-as-audio, fixture promotion, live call or production test. W380 alone owns P05/P12 integration; reusable factory PASS cannot falsely mark an unwired P route ready. All providers remain.

Acceptance (TEMP/TMP/TMPDIR all absolute repo `.tmp/test-runtime`):

`node --test build/tools/test_gemini_actual_media_observer.mjs build/tools/test_gemini_actual_media_qualification.mjs build/tools/test_gemini_admission.mjs build/tools/test_gemini_routing.mjs build/tools/test_gemini_flash_temporal.mjs build/tools/test_gemini_qualification.mjs`

All named behaviors in schematic required. Run applicable engine guards under repository instructions. Do not run `--live`; director owns a later bounded qualification after approved inputs. No .env/credential edits, new providers, release adoption, protected repins or receipts claiming real observation. Final compact JSON: changed paths, exact tests, unresolved qualification inputs, model/effort/usage actual or unavailable.

## Sol 6.1 exact correction, 2026-10-05
In `build/tools/lib/gemini_actual_media_observer.mjs` line 98, replace the undefined `GEMINI_ACTUAL_MEDIA_ADAPTER` reference with the already exported `GEMINI_ACTUAL_MEDIA_ADAPTER_ID`. No other edits are authorized by this correction. Rationale: line 10 exports the `_ID` identifier; neighboring uses and the routing value use that same identifier. Keep exact task-config equality.

Acceptance for this correction: rerun the original complete W379 `node --test build/tools/test_gemini_actual_media_observer.mjs build/tools/test_gemini_actual_media_qualification.mjs build/tools/test_gemini_admission.mjs build/tools/test_gemini_routing.mjs build/tools/test_gemini_flash_temporal.mjs build/tools/test_gemini_qualification.mjs`, then `node build/tools/test_architecture_regressions.mjs` and `node build/tools/check_undefined_identifiers.mjs`.

Sol 6.1 exact runtime credential-source correction (2026-10-05): in the existing runLlmTask function in `build/tools/lib/llm_client.mjs`, use `{...loadEnv(root), ...process.env}`. Process values override file values; file-backed values remain when absent from process. No `.env` files or injection seam. Keep missing/PENDING credential failures, redaction and pool rotation unchanged. Preserve existing mock-key setup and cleanup in test_gemini_actual_media_observer.mjs. Acceptance is the original full Gemini command plus the architecture and undefined-identifier guards.