# Work order W253-S12-ROUTING-PARTIAL: apply the flagship-approved partial S12 routing cut

Worker: gpt-6-luna. Work ONLY in `.worktrees/W253` (fresh at HEAD). First apply `.tmp/held/W249B.patch` (request dedupe) with `git apply --3way`. ORDER = W253.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W252, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Decision (Agent.Space Astra, flagship reviewer; full text in `plan/orders/W253/astra-decision.md`)
Apply partially: keep every candidate-yielding provider/pass/role/content-class route and the full provisional-winner envelope (NARA passes 1-5; Pexels, Pixabay, Unsplash pass 5). Remove all routes for Commons Agency, DPLA, NASA Images and Poly Haven (zero pool candidates, zero provisional picks; 3,353 jobs) only after validating that the remaining sources preserve each required media type and S12 coverage path. No more aggressive cut; no change to quality, rights or coverage rules. Keep the 1 h cap.
Evidence: `plan/orders/W249/W249-S12-YIELD-ANALYSIS.md`.

## Tasks
1. Validate on the Video 1 plan (read-only copy from `../channels/titanic-works`): for every slot media type and coverage path, at least one remaining enabled provider covers it after the removal. If any path would lose its only source, keep that provider for that content class only and say so.
2. Apply the cut in config (`build/config/provider_capabilities.json` profiles), never as hardcoded provider lists in code.
3. Report jobs and unique requests (with W249B dedupe) for the Video 1 plan before/after, and the modelled wall time.
4. Tests: routing excludes the four providers for the content classes where they are removed; coverage check test; existing suites.

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, `node build/tools/test_provider_profiles.mjs`, `node build/tools/test_pool_slice_stream.mjs`, `node --test build/tools/tests/astra_recovery_policy.test.mjs engine/tests/pool_harvest.test.mjs engine/tests/pool_provider_preflight.test.mjs`.
- End with exactly `W253-READY-TO-SHIP: yes` or `W253-READY-TO-SHIP: no`.
