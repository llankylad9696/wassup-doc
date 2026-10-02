# Work order W262-STATE-LIFECYCLE: R2+R3: bounded state, correct reuse, durable checkpoints, disk lifecycle

Kind: implementation

Worker: gpt-6-astra. Work ONLY in `.worktrees/W262` (fresh at HEAD). ORDER = W262. Network allowed.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W258, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Programme
This is part of the full-system readiness pass: read `plan/READINESS_20261002.md` (plan of record, including the Astra review) first. The user's authorisation (2026-10-02, verbatim): "Find everything that needs to be adresssed you can do live calls to make sure all is fixed and working exactly as intended I give you the budget to do so not synthetic tests real tests." Live calls to configured providers/models are allowed (network on); stay inside free tiers and existing credits, never top up or start paid spend, and never print or persist secret values. Live evidence must be recorded in your report (request counts, outcomes, timings), not only fixture tests.

## Common rules
- Work ONLY in your worktree. Never write `../channels/*` (copy what you need to a temp dir under `.tmp/`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Never remove or disable a provider or capability; never weaken quality floors, rights checks, proofs or gates; HARDCODED gate files may be edited in the worktree (list them).
- Fix classes, not instances: every finding gets a structural fix plus a test that would have caught it.
- Report: findings table (finding, evidence, fix, test, live proof), remaining risks, and exactly one final line `W262-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
- Acceptance always includes `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, plus focused tests.

## Scope and tasks
1. Find every persisted JSON/log/ledger/manifest/cursor in the engine and a copied channel that grows with invocations, approvals, episodes or candidates; measure current sizes on a copy of `../channels/titanic-works`. Already in flight: W256 (invocation ledger segments), W255 (S12 search vs assembly split) - do not duplicate; integrate their designs in your analysis.
2. Bound/segment/stream every other one; add a CI test that fails when any tracked state file exceeds a budget at a simulated 20-episode scale.
3. Reuse/resume: for every stage, verify that crash, ship, engine change, invalidation and time passing neither discard valid completed work nor reuse stale work (shared reuse-identity helper; see held W226). Concurrent-writer isolation, disk-full and orphan cleanup, no-local-media-library rule (media deleted at episode close; metadata only kept).
4. Live proof on a channel copy: kill/restart mid-stage for S05, S08, S12, S14 and show completed work is reused.

## Resume note (2026-10-02 19:35)
The previous run of this order failed on infrastructure (elevated Windows sandbox account lockout, error 1909, and/or Agent.Space 429). Lanes now run the unelevated sandbox. Any changes already in this worktree are yours: review them, finish every task, run the acceptance checks, and write the full report.


## Astra takeover (2026-10-02 19:50)
This order is complex work and now runs on gpt-6-astra (user hard rule: complex work goes to Astra, not Luna). Any changes already in this worktree were made by a Luna worker and are UNREVIEWED drafts: review them critically, keep only what is correct and complete, redo what is not, then finish every task and write the full report.

## Reasoning effort (user, 2026-10-02)
Astra and every model call use medium or high effort only. Do not add or keep xhigh, max or ultra anywhere (lanes, production engine calls, decision records). Earlier drafts recommending max/xhigh are superseded.
