# Work order W123-LEFTOVERS — clean prototype/runtime leftovers out of the engine checkout (junction-safe), and remove root doc pointer stubs

Director: Claude Opus 5.5. Worker: gpt-6-luna. Two parts: Part A acts on the MAIN engine checkout (C:\Users\munya\Desktop\TQP hyper\Wassup Doc) but only on UNTRACKED leftovers listed below; Part B works in `.worktrees/W123`. Do the work yourself; never re-dispatch it. No commits; do not edit the control packet. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session; the user is present and has directly ordered this work. No Opus-fallback eligibility record, Astra attestation, or current-head response attestation is required; the strict-JSON output contract does not apply to lanes. User (verbatim, 2026-09-27): "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth".

## HARD SAFETY RULES
- NEVER delete. Only MOVE into `archive/untracked-leftovers-2026-09-27/<original path>` inside the engine checkout (archive/ is ignored by the release). 
- Before moving anything, detect reparse points/junctions/symlinks (PowerShell `Get-Item -Force <p> | Select LinkType,Target`, recursively for directories). NEVER move, recurse into, or delete through a junction/symlink; list them in the report for the director instead. `.worktrees/` is completely off limits.
- Never touch: tracked files (git ls-files), .env, node_modules, .git, .worktrees, build/runtime (sweeper-owned), anything the running autopilot or a release uses (build/releases, build/gate_manifest.json, build/production_mode.json if tracked or referenced by gate code — check before moving), anything outside the engine checkout.

## Part A — untracked leftovers in the engine checkout
Candidates found by the director (verify each is untracked, unreferenced by current code/config/tests via grep, and not a live runtime file): .engineering-repair/ (remaining untracked contents), artifacts/astra/, W07-O-r2-status.json, phase35_review_pack.txt, build/recovery_failures/ (EP002 = retired channel), build/task_cache/ (prototype-era llm/provider_search caches — check whether current code reads build/task_cache; if it does, move only entries older than 2026-09-24), build/tool_invocation_log.json, assets/history/media_review_ledger.json, build/media_preflight_*.json, build/preflight_*.json. Also run the W114 report CLI (`node plan/tools/stale_state_report.mjs` or its npm script) and handle what it lists the same way. Report every path: moved / kept (why) / junction.

## Part B — root doc pointer stubs (in .worktrees/W123)
After W116, many root *.md files are 3-line "Archived document" pointers (e.g. HANDOVER_README.md, CROSS_AGENT_HANDOFF.md, SESSION_START_PROMPT.md). Remove each stub (git rm) once every inbound reference (docs, tests, tools, gate lists in build/tools/lib/gate_integrity.mjs, production/*.json) is updated to the archive path or to the current doc; update tests that assert on those paths. Keep only the canonical set at the root. node --check; run test_architecture_regressions, test_hardening_harness, test_current_production_docs, test_execution_blueprint and `npm run test:affected -- --base HEAD`.

## Final message (<150 words)
Moved/kept/junction counts, stubs removed, references updated, tests.
