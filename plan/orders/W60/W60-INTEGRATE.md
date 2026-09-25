# Work order W60-INTEGRATE — make W53 + W56 + W58 green together (blocks the Titanic Works Video 1 re-pin)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W60-INTEGRATE" in .codex/control-packet.json; standing user amendment + Video 1 amendment). Local-only: no network, no paid calls, no git commits (the director commits), no real-episode state; do not edit the control packet. Never weaken the protected property a test checks. Concurrent: W59-V1CLIPS (research + .tmp/voice only) — don't touch its files.

## Evidence
Lanes W53 (channel standards), W56 (channel-neutral tests) and W58 (clip decisions/credits/dispute packet/SOT phase B) each passed their own tests but were integrated together at e30ba7f (+ 1cdb716, fdbf01a). On the Titanic Works channel (d62ee22, clean copy at .worktrees/TW-val4 — you may run tests there and restore it with `git -C .worktrees/TW-val4 checkout -- .` and `git -C .worktrees/TW-val4 clean -fd -e .tmp -e node_modules -e build/runtime -e .env`; never touch its junctions/.env), critical fails 4/35 and all fails 8/166. Logs: .tmp/tw_crit3.log, .tmp/tw_all3.log. Failures:
- test_architecture_regressions: "production package route is not atomic-stage wrapped: test:channel-standards=node build/tools/test_channel_standards.mjs" (package.json route convention).
- test_autopilot_supervisor + test_delivery_integrity_audio_qa: "YouTube dispute packet JSON binding is malformed" (W58 delivery binding vs existing fixtures).
- test_semantic_frame_cache_entrypoint: "protected wrapper must hash-bind the exact legacy extraction/verifier core" (hash pin not updated after audit_semantic_frames_core change).
- test_execution_blueprint, test_schema_check, test_w27_sound_design: see logs.
- test_treatment_fixture_render: "channel standards missing for fixture-treatment-channel" — fixtures without standards must not require them (required only for a real production episode; a fixture profile should supply its own synthetic standards or opt out explicitly).

## Task
1. Fix each at the root (correct the new code or update the fixture/pin to the new contract — never delete the assertion). 2. Run `--critical`, `--all` and `--stress --rounds 2` in the engine AND in .worktrees/TW-val4 (copy your changed files there, run, restore it clean). All must pass. 3. List protected (HARDCODED) files changed.

## Final message (<250 words)
Per failure: cause, fix; suite counts engine + channel; protected files changed.
