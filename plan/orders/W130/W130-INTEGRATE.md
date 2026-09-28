# Work order W130-INTEGRATE — integrate W124, W125, W126, W128 onto current main; prove with shadow run + e2e + critical

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W130` (created at current main HEAD). Do the work yourself; never re-dispatch. Do not commit (the sandbox blocks git index writes; leave the integrated result as working-tree changes); do not edit the control packet or plan/OVERNIGHT_20260926.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin.

## Inputs (snapshot commits in their worktrees; read each report under that worktree's plan/orders/<id>/)
Apply in this order (git diff <base>..<snapshot> from each worktree, then apply), resolving conflicts in favour of current main behaviour plus the lane's fix:
1. W126 (.worktrees/W126) — S10 empty inventory, S13/S18 470-rows -> 235-allocation adapter, plan/tools/shadow_run.mjs. URGENT: live Video 1 reaches S13 within ~1-2 h.
2. W124 (.worktrees/W124) — metadata-only media library, small-asset allow-list, S30/sweeper purge, AGENTS HARD RULE paragraph.
3. W128 (.worktrees/W128) — S18 still-image treatment (depends on W124 classes).
4. W125 (.worktrees/W125) — rule registry + enforcement (external_action_guard, secret redaction, spoken narration, AI33 voice, authority records). Its W124 rule entry must become enforced now that W124 lands. CAUTION: the AI33 voice must stay exactly the user-given id elevenlabs_csPujZH2YrfFvthjB8ed (en-GB) in every config; never change a voice id.
AGENTS.md must keep every existing HARD RULE paragraph (routing, lean Opus, no local media) verbatim plus the new ones.
## Acceptance (report each)
node --check on changed files; `node plan/tools/shadow_run.mjs titanic-works S12` reaches S30; engine/tests/test_pipeline_e2e_fixture.mjs passes; every test in the protected CRITICAL list (build/tools/verify_project_hardening.mjs) passes when run individually; `PRESHIP_ROOT=.worktrees/W130 bash plan/tools/preship_check.sh`-equivalent test set passes (run the affected tests for the combined diff); test_rule_registry passes.
## Final message (<150 words)
What was integrated, conflicts, acceptance results.
