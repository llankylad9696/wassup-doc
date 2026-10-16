# W614 P12 escalation (gemini-3.8-flash) never returns: bound it so P12 can never stall

Kind: diagnosis

START FROM: HEAD (W606 integrated 37d0e49, qualifications f512ed7, director dispatch-wait bound in llm_client + gemini_media_escalation
ESCALATION_MAX_DISPATCH_WAIT_MS uncommitted or later). Read plan/orders/W606/report.md and build/tools/live_model_route_contract_check.mjs.
HISTORY: (read, do not redo) 2026-10-16 the director ran `node build/tools/live_model_route_contract_check.mjs --live` from the main
checkout (19 keys present; P12 actual-media and P09 audio QUALIFIED on gemini-3.5-flash-lite). Step log (stderr CONTRACT_STEP):
actual-media finished in 11 s; the watch-through step called escalateGeminiMediaVerdict (first audio verdict FAIL -> escalation,
build/runtime/media_escalation/qualification/calls.json row at 03:24:28Z) and never returned (killed after 10+ min; two earlier runs
hung 28 min). 3.8 Flash is ~20 RPD/key and returned 503 "high demand" on 2026-10-15; its daily quota was largely spent. A
caller-side bound on paced dispatch slots (maxDispatchWaitMs) did NOT stop the hang, so the wait is elsewhere (shared admission
reserve, transport timeout/backoff, or retry loop).
Do: 1. Find exactly where the escalation call waits (instrument; run the contract check or a minimal escalation call live; report
the stack/loop). 2. Fix the class: every escalation (and any P12/P09 media call) has a bounded total wall time from config; on
expiry it returns the typed unconfirmed outcome (first verdict stands, fail closed) and leaves no pending timers/handles, so the
stage process exits. 3. Explain why the benchmark watch-through audio sample got a first-pass FAIL (is the Flash-Lite audio
observation wrong on the qualified sample, or is the benchmark expectation stale?). 4. Rerun the live contract check to a
LIVE_VALUE report (escalation may be reported as unconfirmed if 3.8 Flash quota is exhausted - say so).
Ownership: build/tools/lib/gemini_media_escalation.mjs, build/tools/lib/llm_client.mjs (wait/timeout paths only),
build/tools/lib/p_actual_media_review.mjs (watch-through call bounds only), build/tools/live_model_route_contract_check.mjs, their
tests, build/config/llm_routing.json (escalation group timeout field only). Never print key values. No ship, no channel run.
Acceptance: node --check; changed tests alone; test_rule_registry; test_architecture_regressions; the live contract check output.

DIRECTOR SCOPE ADDITION (2026-10-16 07:05, answering the lane request): you may edit build/tools/lib/p_pipeline_policy.mjs ONLY to admit the new escalation/media timeout field in its frozen comparison (and its test). Do NOT regenerate qualifications - the director re-qualifies P12/P09 from the main checkout (it has the 19-key pool) after integration; leave them stale and say so. RESUME: your worktree holds the draft; finish and run every Acceptance line except the live contract check.
