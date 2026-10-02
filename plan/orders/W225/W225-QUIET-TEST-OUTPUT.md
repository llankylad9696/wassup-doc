# Work order W225-QUIET-TEST-OUTPUT

Worker: gpt-6-luna. Work ONLY in `.worktrees/W225` (fresh at HEAD). ORDER = W225.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W223, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 6)
Tests and tools print large outputs, which lanes re-read; a single lane log can reach 10 MB.

## Tasks
- Add a shared quiet mode (env `TQP_QUIET=1`, set by `affected_tests.mjs` and the hardening runner when they invoke tests) that prints only failures and a single summary line per test.
- Apply it to `affected_tests.mjs` and the hardening suite runner first, then to the 15 chattiest tests: measure their output bytes.
- Report the before and after output size of `affected_tests --base <a recent ref>`.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W225-READY-TO-SHIP: yes` or `W225-READY-TO-SHIP: no`.
