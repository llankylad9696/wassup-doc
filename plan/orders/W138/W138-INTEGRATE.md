# Work order W138-INTEGRATE — integrate W131–W137 onto current main; prove with shadow run + e2e + critical

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W138` (created at current main HEAD). Do the work yourself; never re-dispatch. Do not commit (the sandbox blocks the git index; leave the result as working-tree changes); do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full overnight authority ("implement any upgrades or fixes that will make the engine work better and reliably for future videos"). No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin.

## Inputs (one snapshot commit per worktree; apply `git diff $(git merge-base <snap> <main>)..<snap>` from each worktree in this order; read each report under that worktree's plan/orders/<id>/)
Order: W137 (general shadow_run, drain-before-stop ship, runtime-record migrations), W136 (canonical test plan, hotfix path, P7 parallel, S06 step invalidation, release lane split, S12 adaptive depth + per-provider concurrency), W131 (delivery profiles, 1440p upload master, final-file QA), W134 (colour grade, B-roll quality), W135 (motion/storyboard gates), W132 (audio premium), W133 (packaging with proven-winner patterns). Snapshot SHAs:
W137 c3ffc0b
W136 38846c6
W131 1afc944
W134 cb69247
W135 cac5bb1
W132 4833059
W133 42fa273
Resolve conflicts in favour of current main behaviour plus each lane's decision row in plan/design/PREMIUM_DECISIONS.md. Main already has: resolver AUTO-only gate drift = ready (build/tools/autopilot.mjs), S14 dead exact-branch removal, W124/W125/W126/W128 integration, rule registry. Every AGENTS.md HARD RULE paragraph stays verbatim; new gates get rule_registry.json entries. The AI33 voice id stays elevenlabs_csPujZH2YrfFvthjB8ed. Video 1 is live at S14 — nothing may change S01–S13 evidence identity in a way that reopens completed stages unless a lane's decision requires it (report any such effect explicitly).
## Acceptance (report each)
node --check on changed files; `node plan/tools/shadow_run.mjs titanic-works S14` (general after W137) reaches S30; engine/tests/test_pipeline_e2e_fixture.mjs; every CRITICAL test individually; the affected tests for the combined diff; test_rule_registry.
## Final message (<150 words)
Integrated lanes, conflicts, any effect on Video 1's completed stages, acceptance results.
