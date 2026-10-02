# Work order W261-CAPABILITY-REACHABILITY: R1: find every capability a decision stage cannot reach (S09 planned zero 3D for an engineering channel)

Kind: implementation

Worker: gpt-6-astra. Work ONLY in `.worktrees/W261` (fresh at HEAD). ORDER = W261. Network allowed.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W258, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Programme
This is part of the full-system readiness pass: read `plan/READINESS_20261002.md` (plan of record, including the Astra review) first. The user's authorisation (2026-10-02, verbatim): "Find everything that needs to be adresssed you can do live calls to make sure all is fixed and working exactly as intended I give you the budget to do so not synthetic tests real tests." Live calls to configured providers/models are allowed (network on); stay inside free tiers and existing credits, never top up or start paid spend, and never print or persist secret values. Live evidence must be recorded in your report (request counts, outcomes, timings), not only fixture tests.

## Common rules
- Work ONLY in your worktree. Never write `../channels/*` (copy what you need to a temp dir under `.tmp/`), `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Never remove or disable a provider or capability; never weaken quality floors, rights checks, proofs or gates; HARDCODED gate files may be edited in the worktree (list them).
- Fix classes, not instances: every finding gets a structural fix plus a test that would have caught it.
- Report: findings table (finding, evidence, fix, test, live proof), remaining risks, and exactly one final line `W261-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
- Acceptance always includes `node --check` on changed files, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, plus focused tests.

## Scope and tasks
1. Build the matrix: decision stage x narrative need x niche x capability x access path. Discover capabilities from implementations, registries, provider adapters, treatment/HyperFrames catalogues and schemas (not from prompts). Trace availability -> planner exposure -> eligibility -> selection -> execution -> QA for each. Decision stages: research, script (S06), media plan (S09), sourcing (S12-S16), treatments (S17), sound/music/SFX/ambience, motion/charts/maps/3D/geodata (S19-S22), packaging (titles/thumbnails/metadata), review and delivery.
2. Specifically explain why EP001 S09 (`../channels/titanic-works/build/media_plan.json`, read-only) planned zero model3d slots and which other capabilities it never considered. Lane W258 is researching 3D assets in parallel (`plan/orders/W258/`); use its report if present.
3. Fix exposure/eligibility so each decision considers the full inventory, routed by narrative fit and channel profile, channel-agnostic (no niche hardcoding), and without forcing token usage.
4. Live proof: re-run the S09 planner (its real model route) on a copy of EP001 inputs and on two other niches (an archival/history topic and an abstract/data-heavy topic, small synthetic briefs) and show the capabilities chosen and why. Report counterfactual tests (story-led and capability-led) that fail before and pass after.

## Resume note (2026-10-02 19:40)
Your previous run failed at shell startup (Windows error 1909, elevated sandbox account lockout); lanes now run the unelevated sandbox. Your findings so far are in plan/orders/W261/W261.report.md; W258 (3D research) report is at plan/orders/W258/W258.report.md. Implement, test and live-prove now.


## Astra takeover (2026-10-02 19:50)
This order is complex work and now runs on gpt-6-astra (user hard rule: complex work goes to Astra, not Luna). Any changes already in this worktree were made by a Luna worker and are UNREVIEWED drafts: review them critically, keep only what is correct and complete, redo what is not, then finish every task and write the full report.

## Reasoning effort (user, 2026-10-02)
Astra and every model call use medium or high effort only. Do not add or keep xhigh, max or ultra anywhere (lanes, production engine calls, decision records). Earlier drafts recommending max/xhigh are superseded.
