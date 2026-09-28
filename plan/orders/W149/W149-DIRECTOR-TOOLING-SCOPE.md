# Work order W149-DIRECTOR-TOOLING-SCOPE — engine tests and gate targets must never depend on director-only plan/ files inside a channel

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W149`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


## Evidence (2026-09-28, three adoption refusals today)
Channel adoption runs the CRITICAL suite inside ../channels/titanic-works. plan/ is director-only and is not synced to channels, yet test_undefined_identifiers, test_workspace_hygiene, test_hardening_harness, test_autopilot_drain and test_architecture_regressions read or require plan/tools/{preship_check.sh,ship_release.sh,packet_sync.mjs,lane.sh,prepare_lane_worktree.sh}, and build/tools/lib/gate_integrity.mjs pins plan/tools files. The director had to hand-copy byte-exact plan/tools files into the channel three times.

## Task (class fix)
1. One shared helper (e.g. lib/engine_tree.mjs or lib/channel_projects.mjs): `isChannelProject(root)` (build/channel_project.json present) or reuse the existing engine-ownership policy (`isEngineOwnedPath`).
2. Every test assertion that reads plan/ runs only in the engine repository; in a channel it logs an explicit `SKIP (director tooling not present in channel projects)` line. Gate-integrity/architecture checks treat plan/ targets as engine-repo-only.
3. Guard: a test that scans build/tools test sources for reads of `plan/` paths and fails unless they are behind the helper.
4. Prove: run the five tests against a channel-like fixture without plan/ (pass with SKIP) and in the engine repo (full assertions).
5. Ledger row; docs (build/tools/CLAUDE.md engine releases section) updated.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; critical suite members listed above.

## Final message (<150 words)
Helper, tests changed, guard, proof.
