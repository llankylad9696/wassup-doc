# Work order W146-WORKSPACE-HYGIENE-GUARD — leftovers can never silently accumulate again

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W146`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


## Evidence (2026-09-28)
The engine workspace had 656 untracked leftovers (1,470 files: prototype-era .codex/overhaul-prep evidence, worker checkpoints, orphan build/*.json.<pid>.tmp from dead writers, __pycache__, debug.log, a file named `{}`, a stale nested "Wassup Doc-Build1-integrator/" dir). The director archived them to archive/untracked-leftovers-20260928 (gitignored). Earlier, 51k such files caused ENOBUFS. Also: plan/tools/packet_sync.mjs rewrites the TRACKED .codex/control-packet.json with the new HEAD sha after every commit, so the tree is never clean (self-dirtying tracked state).

## Task (class fixes, each with a test and ledger row)
1. Extend the stale-state sweeper (build/tools/lib/stale_state.mjs) with these classes: orphan `*.json.<pid>.tmp` whose pid is dead; `__pycache__`; zero-byte or junk root files (`{}`, debug.log); untracked .codex evidence not referenced by the control packet (archive, never delete). Junction-safe: never follow reparse points; archive, don't delete, anything that is not a pure temp/cache class.
2. Preship check: fail when the engine root has untracked files outside declared, gitignored runtime locations (list them), so clutter is fixed before a release rather than discovered later.
3. Control packet: make HEAD-tracking fields live in an untracked runtime sidecar (e.g. .codex/control-packet.runtime.json, gitignored) that lane tooling reads, so the tracked packet only changes when governance changes. Update packet_sync, prepare_lane_worktree, ship_release and every reader; keep lane governance behaviour identical.
4. Tests for each; docs updated in the same change.

## Final message (<150 words)
Classes added, preship guard, packet split, tests.
