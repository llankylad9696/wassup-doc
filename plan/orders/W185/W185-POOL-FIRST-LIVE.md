# Work order W185-POOL-FIRST-LIVE — make pool-first (sourcing first) selectable live for Video 2 and every future episode

Worker: gpt-6-luna. Work ONLY in `.worktrees/W185` (fresh at current HEAD incl. W184). ORDER = W185. No provider calls.

## Evidence (plan/orders/W184/W184.report.md)
Pool-first is not selectable live: the W103 selector reports `selectable:false`, gate `not-passed`. Required checks: metadata-only library, rebuildable index, metadata-only apply registration, unavailable/unverified-rights handling, atomic pointer updates, lifecycle/channel isolation. W104-W108 pool path shares the provider set and (after W184) the generic narrative query builder; W166-W180 role floors, ladder and fill priority apply.

## Tasks
1. Find the canonical way the W103 gate passes (build/audit/production_readiness_registry.json, gate_integrity, the selector code). Implement whatever engine work is still missing for each required check, with tests.
2. Produce the gate's required proof the supported way: a full offline pool-first S09-S18 run on a synthetic channel/episode (stub providers returning realistic metadata, including video and still, unavailable and unverified-rights rows), proving each check. If the gate requires a real-episode proof, say exactly what, and design it so Video 2 itself produces that proof on its first run without a manual step.
3. Make pool-first the default flow for new episodes (Video 2+) once the gate passes, with Video 1 pinned to the legacy route; the selection is data (channel/episode config), not code.
4. Wall clock: estimate pool-first S12-S18 for a 235-allocation episode vs legacy, using W184 timings (S12 about 22.5 min).

Report what the gate needs and whether it now passes. Do not hand-edit gate records.

## Authorization and rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim excerpt): "I trust with video 2 with sourcing first we will get better results than this video 1". Protected edits authorized; never re-pin gates by hand; never weaken truthfulness/rights/secret checks. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel. Parallel lanes W181 (S15-S18), W182 (LLM client/key pool), W183 (S19-S30) are running; stay in the pool-first/library area.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger row. A protected gate pin left untouched is NOT a reason for "no". End with exactly `W185-READY-TO-SHIP: yes` or `W185-READY-TO-SHIP: no`.
