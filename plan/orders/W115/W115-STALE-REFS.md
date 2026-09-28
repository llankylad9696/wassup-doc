# Work order W115-STALE-REFS — remove every prototype-era reference that points at retired routes, models, paths or rules

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W115`. Do the work yourself in this worktree; never re-dispatch it. No commits; do not edit the control packet. Offline only.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W115-STALE-REFS" in the main checkout's .codex/control-packet.json; active EP001 delegation with protected-engineering-repair). User (verbatim, 2026-09-27): "you keep finding things are stale or are pointing to the wrong thing this needs to be fixed 100%" and "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth". Protected edits authorized; never re-pin.

## Task
Current truth is AGENTS.md "Routing (current ...)" paragraph (line ~261): lanes via plan/tools/lane.sh; Codex subscription Luna-only (gpt-6-luna); Agent.Space any tier; Opus director + routed creative author; codex-router / port 4202 / gpt-5.6-luna RETIRED.
1. Inventory every reference to retired things across the engine repo (docs, AGENTS/CLAUDE/PRODUCTION_* docs, build/config/*.json, production/*.json, build/tools/**, engine/**, plan/tools/**, tests): codex-router, 4202, gpt-5.6-luna, Luna-xhigh route rules, Grocery Verdict / other retired channel ids, qwen/deepseek as active providers (deprecated 2026-09-23), old job folder names, dead scripts in package.json, docs describing the 30-stage prototype where the 10-phase map (W90) now applies. Also contradictions between docs and code.
2. Fix each: update to current truth, or delete dead code/config/docs with nothing referencing them (prove via grep + tests). build/config/worker_orchestration.json: make its routing match build/tools/autopilot.mjs's actual adapter order (direct Codex subscription gpt-6-luna; Agent.Space only as that code allows).
3. Add a guard test (e.g. in test_architecture_regressions.mjs or a new registered test) that fails if a retired identifier reappears outside an explicit historical allow-list (archive/, plan/orders/ history, CHANGELOG-like files).
4. Report: table of references found / action taken; anything ambiguous for the director.
Run the focused tests plus `npm run test:affected -- --base HEAD`. Never weaken a gate.

## Final message (<150 words)
Counts by category, what was deleted vs updated, guard test added, tests run.
