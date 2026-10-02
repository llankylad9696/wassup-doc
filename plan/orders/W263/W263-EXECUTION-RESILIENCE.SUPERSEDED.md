# Work order W263-EXECUTION-RESILIENCE: R4: no stalls, deadlines degrade safely, quota/cost/fallbacks

Kind: implementation

Worker: gpt-6-astra. Work ONLY in `.worktrees/W263` (fresh at HEAD). ORDER = W263. Network allowed.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W258, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Programme
This is part of the full-system readiness pass: read `plan/READINESS_20261002.md` (plan of record, including the Astra review) first. The user's authorisation (2026-10-02, verbatim): "Find everything that needs to be adresssed you can do live calls to make sure all is fixed and working exactly as intended I give you the budget to do so not synthetic tests real tests." Live calls to configured providers/models are allowed (network on); stay inside free tiers and existing credits, never top up or start paid spend, and never print or persist secret values. Live evidence must be recorded in your report (request counts, outcomes, timings), not only fixture tests.

## Common rules
- Work ONLY in your worktree. Never write `../channels/*` (copy what you need to a temp dir under `.tmp/`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Never remove or disable a provider or capability; never weaken quality floors, rights checks, proofs or gates; HARDCODED gate files may be edited in the worktree (list them).
- Fix classes, not instances: every finding gets a structural fix plus a test that would have caught it.
- Report: findings table (finding, evidence, fix, test, live proof), remaining risks, and exactly one final line `W263-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
- Acceptance always includes `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, plus focused tests.

## Scope and tasks
1. For every long-running stage (S05, S08, S12, S14, S15, S17, S19-S22, S23-S25), find idle waits with pending work, deadlines that fail whole stages, missing heartbeats/ETA, retries without backoff, missing circuit breakers, missing model/provider fallbacks.
2. Quota/cost: spend ceilings, reservation under concurrency, exhausted-credit paths (Gemini keys, Agent.Space, Codex, OmniRoute free tier, Modal free credits <= $30), rate limits.
3. Fix so no stage can sit idle with work pending (budgeted test), deadlines produce typed partial results only where a downstream stage can safely consume them (never bypass rights/factual/security/delivery gates), and every exhausted resource has a tested fallback or a typed wait with eligibility time.
4. Live proof: induce an exhausted key and an unavailable provider on a copy and show recovery.

## Resume note (2026-10-02 19:35)
The previous run of this order failed on infrastructure (elevated Windows sandbox account lockout, error 1909, and/or Agent.Space 429). Lanes now run the unelevated sandbox. Any changes already in this worktree are yours: review them, finish every task, run the acceptance checks, and write the full report.


## Astra takeover (2026-10-02 19:50)
This order is complex work and now runs on gpt-6-astra (user hard rule: complex work goes to Astra, not Luna). Any changes already in this worktree were made by a Luna worker and are UNREVIEWED drafts: review them critically, keep only what is correct and complete, redo what is not, then finish every task and write the full report.

## Reasoning effort (user, 2026-10-02)
Astra and every model call use medium or high effort only. Do not add or keep xhigh, max or ultra anywhere (lanes, production engine calls, decision records). Earlier drafts recommending max/xhigh are superseded.

## Automatic repair effort (user, 2026-10-02)
The engine automatic-repair Luna lane is pinned to xhigh in auto_repair_runner.mjs, auto_repair_dispatch.mjs (policy check), automatic_repair.mjs (prompt) and test_auto_repair_runner.mjs. Change it to high in all four together and keep the policy check strict (high only).
