# Work order W94-INTEGRATE-W89 — resolve the W89 fix set onto the current engine

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna (lane). Work ONLY in `.worktrees/W89int` (detached at the director's current HEAD; node_modules and build/runtime/{tools,bin,venv-cv} are junctions — never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work. Authorized (work_orders id "W94-INTEGRATE-W89" in the main checkout's .codex/control-packet.json, copied here; active EP001 engine delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Protected (HARDCODED) edits authorized; never re-pin. No git commits; do not edit the control packet. Offline only.

## State
`git apply --3way` of lane W89's fix set (static S07–S30 readiness walk; report in plan/orders/W89/W89-DRYRUN-S07-S30.report.md) left 28 files with conflict markers (`git status` shows UU). The current HEAD already contains W87 + W91 (shared `readJson` BOM tolerance, `renameWithRetry`, `flagValue`, `jobDirectoryForEpisode`) and W90 (10-phase EXECUTION_MAP), plus many director fixes.

## Task
1. Resolve every conflict: keep HEAD's shared helpers and structure; carry over only W89's genuinely new fixes (never a second copy of a helper; prefer the shared lib form). Resolve build/config/engine_tree_policy.json as the union of runtime paths.
2. `node --check` every changed .mjs; JSON-parse every changed .json; `git diff --check`.
3. Run `PRESHIP_ROOT="$PWD" bash plan/tools/preship_check.sh <base>` where <base> is `git merge-base HEAD HEAD` (i.e. run with no argument if that fails) — or simply run the affected tests for every changed file with `node build/tools/affected_tests.mjs --file <path> ...` plus test_execution_blueprint, test_architecture_regressions, test_zero_touch_delivery, test_runtime_sync_liveness. Everything must pass.
Do not weaken any validator, gate, threshold, rights or creative policy.

## Final message (<200 words)
Conflicts resolved (count), W89 fixes kept vs dropped-as-duplicate, test results, remaining risks.
