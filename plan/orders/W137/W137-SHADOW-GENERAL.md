# Work order W137-SHADOW-GENERAL — shadow_run from any stage, any channel; ship stops no stage mid-flight

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W137`. Do the work yourself; never re-dispatch it. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user ordered the overnight work with full authority ("implement any upgrades or fixes that will make the engine work better and reliably for future videos"). No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin.

## Task
1. plan/tools/shadow_run.mjs currently refuses any fromStage except S12 ("supports fromStage S12, the authorized Video 1 checkpoint"). Generalize it: any channel slug and any fromStage S01–S30. Derive the starting state from the copied channel's actual job/cursor/evidence, mock every provider/model from that stage onward, and report per-stage results and defects. Keep the same safety (copy only; never touch the real channel; skip .git, dependencies, >25 MiB files; purge media at S30). Tests: from S01 (fresh synthetic channel), from S13 and from S21 (fixture states).
2. plan/tools/ship_release.sh + build/tools/autopilot stop: stopping the autopilot left a child stage process (S12 history:candidates) running as an orphan, which then (correctly) blocked channel sync. Fix the class: before stopping, ask the supervisor to drain (stop claiming, let the current package step finish up to a bounded wait, or interrupt it cleanly at a checkpoint boundary and record the stage as interrupted); stop descendants too; the ship then waits for no live stage owners. Never kill a network sourcing step without its checkpoint being durable.
3. Runtime-record schema changes need migrations: add a check (test) that every runtime record schema version bump or newly required field in build/tools/lib/build_delegation.mjs, job state and work-order store ships with a migration applied on read or at adoption (W125 made userStatement mandatory without migrating the live delegation record and adoption was refused).
Run focused tests + `npm run test:affected -- --base HEAD` + the CRITICAL list.

## Final message (<150 words)
Changes and tests.
