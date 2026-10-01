# Work order W194-REAL-COMMAND-DRYRUN — run every real stage command (exact package.json scripts and args) S08-S30 on a copy, so wiring bugs never reach the live job

Worker: gpt-6-luna. Work ONLY in `.worktrees/W194` (fresh at current HEAD). ORDER = W194. No real provider calls: install a network shim (block egress) and stub provider responses. Never write the live channel; copy its non-media state into `.worktrees/W194/.tmp/shadow/`.

## Why
2026-10-01 live: Video 1 restarted at S08 and failed immediately. `npm run media:preflight:s08` passes `--qualify-gemini-live` (added by W182), but build/tools/lib/provider_preflight_scope.mjs `parseProviderScope` rejected it ("Usage: npm run media:preflight ..."). The W190 shadow passed S09-S30 because it stubbed stage commands instead of running the real scripts with their real arguments. Fixed in efc6ee5. This class of defect (CLI args, script wiring, env, cwd, file paths between real scripts) must be caught before live.

## Tasks
1. Build `plan/tools/real_command_dryrun.mjs <copied-channel>`. For each stage S08-S30 in EXECUTION_MAP order, it runs the EXACT package.json script and arguments the supervisor would run (resolve them the way autopilot/stage_runner does), in the copied channel, with egress blocked and provider clients stubbed through the existing injection points (add injection where missing, test-only, never active in production). It records exit code, the first error line and duration per stage, then continues past failures to find them all.
2. Run it on Video 1's copied current state (pool-first route, after the release revision) and fix every engine wiring defect it finds, in one batch, with a regression test for each.
3. Add it to the preship pipeline as a fast mode (argument parsing and wiring smoke only, a few minutes), so every release proves the real commands start.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand; never weaken checks; never hand-edit job/cursor/evidence. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Tests must pass after the director commits. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger rows. End with exactly `W194-READY-TO-SHIP: yes` or `W194-READY-TO-SHIP: no`.
