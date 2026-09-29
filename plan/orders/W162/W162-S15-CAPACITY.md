# Work order W162-S15-CAPACITY — S15 refused 215 Gemini reviews as "provider output capacity is missing or unverifiable"; unreviewed beats must never be treated as review failures

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W162`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`. You may make ZERO-cost Gemini model-metadata calls (models.list/get) only if needed to confirm output limits; no review/generation calls.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. Standing user statement (2026-09-28, verbatim): "I authorize Gemini candidate review (S15) and frame review (S27) for all Titanic Works videos and all future videos and projects even from other channels. Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. URGENT: live Video 1 is paused on this.

## Evidence (live channel, 2026-09-29 ~04:15)
- assets/history/_review/shortlist_gaps.json: 215 of 235 gaps are `{"source":"review-quality","reason":"provider output capacity is missing or unverifiable","classification":"review_failed"}` — raised by build/tools/lib/llm_limits.mjs:172 before dispatch, i.e. the review was never sent.
- Routes (build/config/llm_routing.json): media-review gemini-3.5-flash-lite (fallbacks gemini-3.1-flash-lite, gemma-4-31b-it), media-review-strong gemini-3.8-flash (+fallbacks), maxTokens 3000. Capacity comes from providerMaxOutputTokens via resolvedRoute/model metadata (llm_client.mjs ~102/1332). Suspects: missing model metadata for these Gemini models, or a capability cache the stale-state sweep deletes (sweep class `capability-cache`).
- Consequence: the quality-gap recovery treats these as review failures and will run S12 widening passes for ~215 beats (hours of wasted provider searching).

## Task
1. Root-cause why capacity is unverifiable for the Gemini review routes; fix so capacity is always resolvable from a durable, refreshable source (declared per-model limits in config and/or zero-cost metadata refresh), never lost to a sweep. Test.
2. A pre-dispatch refusal (capacity/budget/route/credential, i.e. never reviewed) is an infrastructure/config condition: it must NOT be classified review_failed, must NOT trigger widening/re-sourcing, and must retry the review once the route is healthy. Test.
3. Live Video 1: after adoption, the 215 unreviewed beats are reviewed (reusing the ~20 real verdicts); stale review-quality gaps from refusals are discarded, no S12 widening for them. State the exact behaviour and any command.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, architecture, rule registry, execution blueprint, undefined-identifier scan. Ledger rows via node (preserve newlines).

## Final message (<150 words)
Root cause, fixes, Video 1 behaviour.
