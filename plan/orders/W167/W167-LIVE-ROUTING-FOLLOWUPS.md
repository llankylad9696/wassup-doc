# Work order W167-LIVE-ROUTING-FOLLOWUPS — finish W165: configurable Live model, overflow and video understanding on unlimited Live lanes, key load-spreading, test mapping

Director: Claude Opus 5.5. Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W167`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. No provider calls; tests offline. Never print or persist key values.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. Do NOT touch S15 gap-resolution/treatment files (build/tools/resolve_review_gaps.mjs, gap logic in llm_review_media, treatment registry): parallel lane W166 owns them.

## User quotas (per key; 19 keys, each its own bucket)
Gemma 4 31B/26B: 30 RPM, 16K TPM, 14.4K RPD. Gemini 3.5/3.1 Flash Lite: 15 RPM, 250K TPM, 500 RPD. 3.x Flash: 5 RPM, 20 RPD (never in bulk chains). Live models (gemini-3.8-live, gemini-3.8-live-extended-thinking, gemini-3.1-flash-live-preview, 2.5 native-audio): unlimited RPM/RPD, 65K TPM. User: Live lanes "are unlimited they could be very useful".

## Tasks
1. `build/tools/lib/gemini_live_client.mjs` hardcodes GEMINI_LIVE_MODEL. Make it config-driven (build/config/llm_routing.json) with gemini-3.8-live preferred and gemini-3.1-flash-live-preview (already qualified) as fallback. Make the qualification record `build/runtime/maintenance/gemini_live_capabilities.json` per model; never use an unqualified model in production.
2. Route video-understanding review (clips where frame strips are insufficient) and overflow bulk review to the qualified Live lane when Flash Lite per-key RPD is predicted exhausted, instead of deferring the frontier. Respect 65K TPM per key through the existing rate tracker.
3. Proactive key load-spreading: pick the key with most predicted headroom (not first-available) so all keys drain evenly. Tests.
4. Daily maintenance: Live qualification renewal (30-day freshness) and qualification for newly configured models, offline-testable with a stub.
5. `affected_tests.json`: map build/config/llm_routing.json and gemini_live_client to test_llm_cost and the routing tests (preship missed this once).

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, architecture + rule registry checks, defect ledger row for the missing test mapping. Report: files changed, tests with results, residual risks.
