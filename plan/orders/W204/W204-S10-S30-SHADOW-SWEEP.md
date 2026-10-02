# Work order W204-S10-S30-SHADOW-SWEEP: run the real S10-S30 commands on a copy of the live Video 1 state and fix every blocker before live hits it

Worker: gpt-6-luna. Work ONLY in `.worktrees/W204` (fresh at current HEAD). ORDER = W204. Block egress and stub providers. Never write the live channel.

## Exact command
Copy the CURRENT live channel `../channels/titanic-works` (non-media state, including S09's media plan output) into the W194 shadow area. Then run:
`node plan/tools/real_command_dryrun.mjs --channel-root <shadow copy> --stages S10-S30`
(see `parseArgs` in that file for the exact flags). Use placeholder media bytes where a stage needs files.

## Task
For each failing stage, find the root cause, fix it generically for all episodes and channels, rerun, and continue to the next stage. Stop when every stage from S10 to S30 passes. Also stop if a failure needs a real provider or the user; in that case record it as `needs-live`, with the exact reason.

Out of scope: inventories, audits, refactors and any unrelated improvement.

## Rules
- Never weaken a check or quality floor.
- Never hand-edit records.
- No hardcoded episode ids.
- No commits.
- Acceptance: focused tests for each file you change, `node --check`, and the final dry-run summary line.
- Report a table: stage | error | root cause | fix | file.
- End with exactly `W204-READY-TO-SHIP: yes` or `W204-READY-TO-SHIP: no`.
