# Work order W100-REVISE — revise the pool-first design per Astra review

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W100`. Do the work yourself in this worktree (codex-router is retired; see AGENTS.md routing). Design only; change no code. No commits.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W100-POOL-FIRST-DESIGN" in the main checkout's .codex/control-packet.json). User (verbatim, 2026-09-27): "yes thats fine lets build for video 2 this way".

## Task
Rewrite `plan/design/POOL_FIRST_STORYBOARD.md` to adopt Astra's "Simpler path" in `plan/design/POOL_FIRST_STORYBOARD.review.md` (director decision) and resolve all nine required changes: keep S09 schema-v3 slot items plus a deterministic `coverageEntities` projection; S12 pool-first with allocation aliases/lineage; S13 emits the compact pool index and bounded shortlist; keep S15 exact-use review/global assignment, S16 apply, optional S17 generation, S18 census; placement-advisory artifact only guides S13/S15; bind flowId, pool hash, rights snapshot and placement hash into existing identities. Make the metadata-only library/rights reconciliation (W103) a hard cutover gate. Replace the cost table with a shadow-telemetry plan. Re-sequence work orders into lane-sized units, marking which can run in parallel (Astra: W102/W103 parallel after a frozen schema interface; split W104, W108, W110; add S08/preflight and batch-hash work). Each order: bounded paths, acceptance command, dependencies. Keep < 500 lines.

## Final message (<150 words)
Final stage disposition in one paragraph and the work-order DAG (which run in parallel).
