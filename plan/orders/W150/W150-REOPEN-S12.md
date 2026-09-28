# Work order W150-REOPEN-S12 — the supported route to re-source Video 1's S12 on the fixed engine (no hand edits)

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W150`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


## Context
Video 1's sealed S12 candidate batch (../channels/titanic-works/assets/history/_review/candidates.json) fails integrity (stored batchHash 9dbe685e…, content hashes to 7cc9213f…; mutated by the pre-W147 S14 strip-progress restore; no preimage exists — see plan/orders/W147/*.report.md). The director decided: re-run S12 on the current engine, then S13/S14 re-run normally. The supervisor currently parks the job at S15 as blocked-infrastructure engine-not-ready ("candidate batch hash is stale or tampered"), and an S12 stale cause of class b ("candidate-source-refresh") previously blocked as stale-reconciliation-provider-budget because no budget/authorization record covered it.

## Task (read-only on the live channel; work in your worktree)
1. Find the canonical, supported mechanism to invalidate S12 (and its S13-S15 descendants) and have the supervisor re-run S12 fresh for an in-flight episode: e.g. a revision/reset command, stage invalidation API, or the provider budget/transmission authorization record the class-b cause requires. Cite files/lines. Do not invent a new bypass.
2. If no supported route exists, implement the minimal supported one (versioned tool + npm script + test): it records a typed, receipted invalidation of S12..S15 for an explicit episode with a verbatim reason, archives (never deletes) the invalid candidates.json/shortlist/strips under build/runtime/, and lets the supervisor re-run S12 with the existing provider budget. Tests.
3. Final message: the exact commands (PowerShell, from the channel root) the director runs, in order, and what the supervisor will do next.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint.

## Final message (<180 words)
Route found or built, exact commands, expected supervisor behaviour.
