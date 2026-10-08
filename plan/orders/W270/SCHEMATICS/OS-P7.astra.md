# OS-P7 — sequenced cross-cutting repair and baseline
max_output_tokens: 12000; reserve at least 4200 for the final plain-Markdown lane report (the dispatch header controls report format).

Files:
plan/tools/ship_release.sh
plan/tools/ship_rehearsal.sh
plan/tools/packet_sync.mjs
plan/tools/install_hooks.sh
plan/tools/retire_worktrees.sh
plan/tools/shadow_run.mjs
plan/tools/shadow_stage_run.mjs
plan/tools/stale_state_sweep.mjs
plan/tools/test_ship_release.mjs
plan/tools/test_ship_rehearsal.mjs
plan/tools/test_shadow_run.mjs
plan/tools/test_shadow_stage_run.mjs
plan/tools/test_stale_state.mjs
build/tools/lib/autopilot_supervisor.mjs
build/tools/lib/job_state.mjs
build/tools/lib/p_pre_run_result.mjs
build/tools/lib/p_readiness.mjs
build/tools/lib/p_pipeline_migration.mjs
build/tools/lib/stale_state.mjs
build/tools/lib/hardening_test_catalog.mjs
build/tools/lib/control_packet.mjs
build/tools/engine_release.mjs
build/tools/test_autopilot_supervisor_p_stage.mjs
build/tools/test_p_pipeline_migration.mjs
build/tools/test_engine_release_train.mjs
build/tools/legacy/test_engine_release_train.mjs

Sequence: after P1-P6 merge. Objective: release/packet/supervisor hygiene, safe deletion, and remaining three baseline failures; P3 owns the fourth NASA failure.
Forbidden: provider_qualification_release.mjs and production_mode.mjs (P8 owns), P1-P6 files, release pin reapproval, channel mutation, network, broad deletion or git push.
Preserve: dual engine/projection digests, lineage refusal, safe release synchronization, packet writer ownership, single stage lease, no destructive close on missing delivery.
Exact behavior: ship_release uses newest valid dual-digest ancestor else newest ancestor legacy release commit as common base; stage qualification ledger with gate files, never claim success before lineage commit. --rehearse runs on scratch clone synced from release before real channel mutation, refuses occupied protected scratch without explicit contained replacement. --restart-only tests current adoption and starts watcher without requiring a new lineage write. ship_rehearsal recognizes an existing DONE P migration receipt and reports already-migrated, otherwise plans/applies only under authority. packet_sync and hook resolve expected branch via channel registry, refresh sidecar on channel commit; readiness includes adopted engine-tree==executed bytes and current packet identity. Supervisor records redacted stderr and STAGE_PROCESS_EXITED_WITHOUT_RESULT before re-dispatch; preserves typed action and park. p_pipeline_migration uses per-job lock and rechecks lease under lock. retire_worktrees archives ignored evidence, unlinks reparse points and refuses any outside-root path before git worktree remove.
Baseline shadow_run: use an explicit copied engine config source for domain_strategies.json; assert its SHA equals source and copy remains within scratch. shadow_stage_run: update fixture's S13 synthetic stage preconditions to current selector/release identity, preserving source channel unchanged and removing scratch safely. stale_state: mutating sweep verifies realpath repository identity and rejects a Git repo outside declared engine/channel root, even if it has .git; add junction and outside-root cases. Do not delete S shadow tools while referenced by affected_tests/failure_policy.
Tests: "second release stages qualification ledger and succeeds"; "rehearsal P job already migrated"; "channel commit refreshes packet identity"; "crashed P stage parks once with redacted stderr"; "migration lock refuses changed lease"; "retirement archives ignored evidence before removal"; "shadow run copies domain strategy bytes"; "shadow stage current fixture passes without source mutation"; "mutating stale sweep refuses outside repository and junction". Move the legacy release-train test into the protected nonlegacy catalog without changing its assertions. Existing baseline test names remain.
Stop if a release requires real channel mutation to test, if deletion target cannot be resolved inside scratch, or if a protected pin needs changing. Report exact blocker.
Acceptance:
node --test plan/tools/test_ship_release.mjs
node --test plan/tools/test_ship_rehearsal.mjs
node --test plan/tools/test_shadow_run.mjs
node --test plan/tools/test_shadow_stage_run.mjs
node --test plan/tools/test_stale_state.mjs
node --test build/tools/test_autopilot_supervisor_p_stage.mjs
node --test build/tools/test_p_pipeline_migration.mjs
node --test build/tools/test_engine_release_train.mjs
