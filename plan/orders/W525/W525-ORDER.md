# W525 P12 final watch-through: split-modality observer (Luna frames + Gemini audio), per-sample content-addressed reuse

Kind: complex

START FROM: current HEAD (W524 integrated: explicit fail-closed watch-through binding + readiness row route.watchthrough:p12-independent-review;
read plan/orders/W524/W524.report.md and plan/orders/W524/director_probe.txt).
Director decision (Opus, 2026-10-12, architecture authority): live probe proved Codex gpt-6-luna observes JPEG frames via
`codex exec --image a.jpg,b.jpg` (prompt on stdin, --image is multi-valued) but answers CANNOT_HEAR for WAV. The P12 final watch-through
therefore splits by modality:
- frames (image/jpeg): Codex subscription gpt-6-luna, reasoningEffort high, Luna route receipt as today (validateLunaReceipt, task
  p12-independent-review), account rotation via lib/codex_accounts.mjs (A/B/C, login-verified, pre-dispatch fallback).
- audio (audio/wav): the Gemini actual-media route already qualified live by W522 (build/qualification/gemini_actual_media_v1.json,
  modalities include audio/wav; free tier only, existing key rotation + quota ledger), with its own provenance receipt.
- Each verdict carries authoredBy {provider, model, modality}; the per-beat verdict is the conjunction (FAIL if either modality FAILs, with
  the CRITIC_DEFECT_CONTRACT defect naming the modality). Producer != reviewer still holds (neither observer produced the media).
Update the authorship check in p_delivery_adapters.mjs runFinalWatchthroughReview accordingly: image verdicts must be gpt-6-luna with a valid
Luna receipt; audio verdicts must be the qualified Gemini route with its receipt; observedMediaHashes must still equal the exact JPEG+WAV set.

Do:
1. Extend the bounded Luna request path to attach images (admitLunaOutputBudget/bounded-response-v1 admission for an explicit image
   attachment list with measured input; codex_text_client or codex_native_request: pass `--image <comma list>` and the prompt on stdin).
   Qualify it live ($0) like W522 (a qualification file + tool, cases: correct description, mismatch detection) and commit the evidence.
2. Implement services.finalWatchthroughReviewTransport for both modalities, replacing W524's typed defer only when both routes are qualified
   (fail closed otherwise, readiness row reports which modality is missing).
3. Per-sample reuse (user HARD RULE: never redo unchanged work): cache each sample verdict keyed by exact media sha256 + prompt/contract digest
   + model/route qualification digest, persisted under the channel (build/runtime/...; gitignored there) so a P12 repair re-reviews only
   changed samples; cache entries carry the original receipts and are re-validated on reuse.
4. Run one live end-to-end probe of the bound observer on the W524 fixture set (plan/orders/W524/frame-*.jpg, sample.wav) at $0, save it.
Ownership: lib/p_actual_media_review.mjs, lib/p_delivery_adapters.mjs (P12 watch-through only), lib/p_luna_routes.mjs, lib/codex_text_client.mjs /
lib/codex_native_request.mjs (image attachment only), lib/p_readiness.mjs (watch-through row), build/config/llm_routing.json (P12 block),
qualification tool + file for the Luna image route, schemas touched by authoredBy, lib/gate_integrity.mjs, tests.
Acceptance (run all, report each): node --check; your tests; test_w524_watchthrough_readiness.mjs; test_p_readiness.mjs;
test_p_readiness_ahead_gaps.mjs; test_p12_p13_pipeline.mjs; test_p12_targeted_repair.mjs; test_w515_critic_and_must_avoid.mjs;
test_w515_p12_repair_wiring.mjs; test_w466_p11_p12_contracts.mjs; test_production_routing.mjs; test_route_health_codex_accounts.mjs;
test_architecture_regressions.mjs. If the sandbox blocks the live Codex call (os error 5), say so: the director runs the live step.
Report header lists exact files changed. Commit naming W525 (if the sandbox blocks git, leave the diff and say so).
