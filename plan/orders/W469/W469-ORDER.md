# W469 diagnose + fix the EP001 P01 pre-dispatch Luna refusal (director, 2026-10-10)

Kind: diagnosis

Live EP001 P01 (channel titanic-works, adopted engine 3e2c67f) fails: error_detail.json shows parsePModelJson throwing
"output-budget-rejected" from extractRetainedContext -> parseLunaResult (build/tools/lib/p_retained_adapters.mjs:166). The
reason was lost because runLunaCompletion (build/tools/lib/p_luna_routes.mjs) RETURNS refusal Errors (fixed on main: fail()
now sets reason). Candidates (p_luna_routes.mjs ~line 78-82): `requested>spec.maxTokens` / non-integer requested, or the
bounded-response media/modality key check, or another returned output-budget refusal in that function or in
codex_text_client.mjs / codex_bounded_response.mjs / codex_native_request.mjs. Rehearsals on the engine root passed.
Copy the channel to .tmp/W469-shadow (never write the live channel; no autopilot). Reproduce P01's Luna call offline up to
the pre-dispatch refusal (no network model call needed: the refusal is pre-dispatch) using the channel's real P00 run config,
frozen policy and script inputs, find EXACTLY which check fires and why it differs from the passing rehearsal, and fix the
root cause in engine code with a regression test built from the real request shape.
Files: build/tools/lib/p_luna_routes.mjs, build/tools/lib/p_retained_adapters.mjs, build/tools/lib/p_route_clients.mjs,
build/tools/lib/llm_client.mjs (Luna branch only), build/tools/lib/codex_text_client.mjs, build/tools/lib/codex_bounded_response.mjs,
build/tools/test_p_luna_routes.mjs, build/tools/test_w469_p01_admission.mjs (new).
Acceptance:
- node build/tools/test_w469_p01_admission.mjs
- node build/tools/test_p_luna_routes.mjs
- node build/tools/test_codex_bounded_response.mjs
- node build/tools/test_p_codex_admission_services.mjs
No commits. Report the exact failing check, evidence, and fix.
