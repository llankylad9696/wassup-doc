# Work order W163-S15-RATE-LIMIT-RESUME — S15 rate-limit deferral must pause and auto-resume, never fail; review throughput must fit the Gemini quotas

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W163`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`. No provider calls.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. Standing user statement (2026-09-28, verbatim): "I authorize Gemini candidate review (S15) and frame review (S27) for all Titanic Works videos and all future videos and projects even from other channels. Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. URGENT: live Video 1 is parked at S15.

## Evidence (live, after W162 d860cda adoption; tail in plan/orders/W163/s15_tail.txt)
- S15 (`media:review:llm`, build/tools/llm_review_media.mjs) printed: `SEMANTIC_PASS_GRAPH_INFEASIBLE -- refusing to write a selection set that cannot satisfy MAX_ASSET_REUSE 3 / MIN_REUSE_GAP 4`; `deferred 146 transport/rate-limit allocation(s) as a sparse mixed-provider retry frontier; semantic widening is frozen`; `recorded 94 current review-quality gap(s)`; then `refusing unsealed S15 frontier (dispatch summary is absent, foreign, or not a read-only plan)` and exit 3. The supervisor recorded failed-nonretryable ("media:review:llm exit: exit 3").
- Gemini limits (build/config/llm_routing.json): flash-lite rpm 12 / rpd 400; flash rpm 4 / rpd 16; gemma rpm 24 / rpd 11520 (80% of recorded AI Studio ceilings, per key/project). ~705 shortlist rows.

## Task
1. A rate-limit/transport deferral frontier is a normal pause: persist it sealed, return a typed deferral (deferred-rate-limit with nextEligibleAt from the provider/bucket reset), and let the supervisor resume automatically; never failed-nonretryable. Fix the "unsealed frontier" refusal at its root. Tests.
2. Throughput: plan S15 dispatch across the configured Gemini key pool and model buckets (route bulk triage to high-RPD models, reserve strong models for finalists) so a 235-beat episode completes within one day of quota; report expected review time for Video 1 from now.
3. SEMANTIC_PASS_GRAPH_INFEASIBLE with 146 deferred rows is expected (incomplete review) — ensure it defers rather than fails while review is incomplete.
4. Live Video 1: after adoption the parked S15 reopens and continues from the sealed frontier, reusing all completed verdicts. State the behaviour.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, architecture, rule registry, execution blueprint, undefined-identifier scan. Ledger rows via node (preserve newlines).

## Final message (<150 words)
Root cause, fixes, expected S15 completion time, Video 1 behaviour.
