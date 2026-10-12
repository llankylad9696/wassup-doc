# W527 Ship never fails on a long running stage: adoption at the next stage boundary

Kind: complex

START FROM: current HEAD. User HARD RULE (2026-10-12): no wall clock may be spent redoing unchanged work; an error/change re-does only
that unit; every phase must be the fastest possible.

Facts: ship 73 (plan/orders/W449/ship73_runner.out) passed preship (22 min) and engine:release (3.5 min, tagged), then
`stop_autopilot` in plan/tools/ship_release.sh waited 900 s for the live P04 stage owner to drain and exited 1
("autopilot stop refused: autopilot drain timed out after 900000ms; no stage owner was killed"). The tagged release was not synced or
adopted; the drain request (channel build/runtime/autopilot_drain_request.json) stayed active, so no new stage could start after P04 either:
the episode stalled AND the ship was lost. Long stages (P04 discovery, P06 materialization, P11 render) routinely exceed 15 min.

Do:
1. Design + implement: after engine:release succeeds, the ship records a durable "pending adoption" (release tag, engine tree hash, ship id)
   in the channel instead of failing on a drain timeout. The autopilot supervisor, at its next stage boundary (no live stage owner), performs
   the existing sync + adopt-release steps (same code paths and checks as ship_release.sh: channel_sync.mjs, mode --adopt-release, packet
   identity refresh, gate manifest commit), then continues the episode on the new engine (engine rebind decides which stages reopen).
   A newer pending adoption supersedes an older one; failures leave the episode on the old engine with a typed, visible stop.
2. ship_release.sh: if the stage owner drains within a short wait (e.g. 60 s), adopt immediately as today; otherwise write the pending
   adoption, report "adoption queued for next stage boundary", exit 0, and never leave a stale drain request behind.
3. Make the drain request scoped: a drain request whose ship has exited must not block new stage claims (sweep it).
4. Tests: pending adoption written on drain timeout; supervisor applies it at a boundary and not while a stage owner is live; supersede
   order; failure path keeps the old engine and reports; no orphan drain request after ship exit.
Ownership: plan/tools/ship_release.sh, build/tools/lib/autopilot_supervisor.mjs (boundary hook only), build/tools/channel_sync.mjs
(call surface only), build/tools/production_mode.mjs (adopt call surface only), a new lib/pending_adoption.mjs, lib/gate_integrity.mjs, tests.
Do NOT run a ship. Acceptance (run all, report each): node --check / bash -n; your tests; plan/tools/test_ship_release.mjs;
test_autopilot_drain.mjs; test_p_supervisor.mjs; test_autopilot_workflow_resume_integration.mjs; test_ship_validate_once.mjs;
test_adopt_replay_reuse.mjs; test_architecture_regressions.mjs. Report header lists exact files changed. Commit naming W527
(if the sandbox blocks git, leave the diff and say so).
