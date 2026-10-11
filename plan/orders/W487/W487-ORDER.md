# W487 a P stage must never claim COMPLETE for a receipt its own resolver rejects (P00 silent retry loop)

Kind: complex

START FROM: HEAD (ec7c643 or later). Read plan/HANDOFF_CODEX_20261004.md UPDATE 253 first.

Facts (2026-10-11 18:10-18:20, channel ../channels/titanic-works, run run-v1-604c4f66...):
- After a treatment-qualification publish, build/config/channel_profiles.json titanic-works.registrySnapshotHash no
  longer matched the capability snapshot. p00_bind_qualify wrote receipts/P00.json and a COMPLETE result each attempt;
  the supervisor (build/tools/lib/autopilot_supervisor.mjs ~7680-7700) re-resolved the boundary and P00 was
  COMPLETED_STALE "P00 approved treatment projection is stale" (build/tools/lib/p00_context.mjs:103), so the result was
  "not one valid invocation-bound result" -> classification episode-repairable -> P00 re-ran (3 attempts, then the
  autopilot halted). Nothing told the operator the profile binding was stale.
Do:
1. p00_bind_qualify (and the shared P-stage completion path if one exists) validates the receipt it is about to commit
   with the same validation the resolver applies (p00_context checks incl. profile registrySnapshotHash) BEFORE
   writing a COMPLETE result; a deterministic mismatch fails with a typed, non-retryable error (e.g. code
   CONFIGURATION_STALE, action PAUSE_CHECKPOINT) whose message names the stale binding and the fix
   (plan/tools/refresh_profile_binding.mjs for profile snapshot drift).
2. Supervisor: a COMPLETE result whose fresh resolution is COMPLETED_STALE with the same stale reason twice in a row
   for the same stage+input identity must pause with that reason instead of retrying (no silent loop).
3. Tests: unit test reproducing a stale profile snapshot -> P00 fails typed before writing a COMPLETE result; supervisor
   test for the repeated-stale pause.
Files: build/tools/p00_bind_qualify.mjs, build/tools/lib/p00_context.mjs, build/tools/lib/autopilot_supervisor.mjs (the
P-stage result block only), new/updated tests (register new tests AUTO in build/tools/lib/gate_integrity.mjs).
Acceptance (no git in lane; director runs git-backed tests): node --check; the tests you add/change;
node build/tools/test_architecture_regressions.mjs; node build/tools/test_p_recovery_memo.mjs if your change touches it.
Report: the validation hook, error code/action, supervisor guard, tests.
