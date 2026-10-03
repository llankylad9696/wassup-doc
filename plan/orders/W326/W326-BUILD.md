Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W326.astra.md

Implement order W326 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W326.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W326/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W326-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
Tests must use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id.

## Original order (context)

Title: Final-setup cleanup: remove every trace of the old S01-S30 system; lean docs

## Output
Write ONE implementation schematic at plan/orders/W270/SCHEMATICS/W326.astra.md (same shape as the other
SCHEMATICS/W3xx.astra.md files: exact file lists, exact edits, acceptance commands). Luna implements it with no design
decisions, so every keep/delete/rewrite choice must be explicit and grounded in what you READ in this worktree
(imports, package scripts, gate_integrity tiers, rule_registry enforcement, test references). Do not edit code yourself.

## User request (verbatim, 2026-10-03)
"As with this new update also clean up and fix all docs accordingly like agents.md etc remove any bloat we don't need
aswell leave only the lean essentials required nothing stale. No stale branches in the repo no stale folders and files
on the C drive only the essential necessary required things should remain. Ensuring aswell that runs can't run into
stale things from our old project and system. All old worktrees and work orders and everything old and unnecessary
should be cleaned up we want the final setup only. ... So when you finally finish there should be nothing that points
to the old system and the new system should be only thing that remains."

## Director decisions (fixed)
- Production is P00-P13 only (production/EXECUTION_MAP.json pipelineId p00-p13-v1). Anything only reachable from the
  retired S01-S30 path is deleted, not archived. Git history is the archive. No archive/ folder survives.
- Keep a module only if P00-P13 production, the engine release/ship/channel-sync tooling, the gates, the treatment
  registry/qualification, Gemini/Opus/Luna routing, or director lane tooling (plan/tools) imports or runs it. Trace
  this from package.json scripts and the P00-P13 producers; list every deleted path with its reason (unreferenced /
  S-stage-only / superseded by <file>).
- Candidates to evaluate (not exhaustive): engine/stages/S01-S30, engine/adapters/mappers (S-stage mappers),
  engine/tests (S-stage and w07/w247 tests), engine-tests/, engine-tests-archive/, archive/, build/tools/legacy/,
  the ~30 three-line redirect stub docs at repo root (BRIEF.md, HANDOVER_*, S15_S30_*, CODEX_*, LESSONS.md ...),
  root W284.report.md / W284.suites2.txt, PIPELINE_STATE.md, REPAIR_LEDGER.md, WORKSTATION_ACCEPTANCE_S15_S30.ps1,
  run_generated_residuals.mjs, docs/W156_*, docs/W187_*, stale docs/*, .codex/overhaul-prep, research/ (keep only
  inputs a P00-P13 run of the current episode actually reads; say which), build/releases/* evidence (keep only what
  the current release/adoption chain needs), build/config entries and rule_registry rules that point at deleted
  files or S-stage ids, package.json scripts for deleted tools, gate_integrity tier entries for deleted files.
- plan/: keep plan/tools (lane.sh, lane_build.sh, lane_retry.sh, ask_astra.mjs, packet_sync.mjs, auto_tier_targets.mjs,
  watch_job.sh and anything they call) and plan/orders/W270 SCHEMATICS needed by lane_build until this order merges.
  Every other plan/ file and plan/orders/* directory is deleted (old work orders, overnight logs, readiness plans,
  roadmaps, backlogs). Give lane_build/wave_run a final form that does not hard-code W272-W304 wave lists.
- Docs end state, each rewritten lean for P00-P13 only, no stale stage ids, no history narration:
  AGENTS.md (universal rules + hard rules the rule registry enforces), CLAUDE.md (entry pointer), CONTINUE_HERE.md
  (current state + how to run an episode), PRODUCTION_EXECUTION_BLUEPRINT.md, PRODUCTION_MASTER.md,
  SCRIPT_RESEARCH_CONTRACT.md, API_PROVIDER_CONTRACTS.md, docs/CHANNEL_LAUNCH_PLAYBOOK.md, nested CLAUDE.md files
  (build/tools/CLAUDE.md etc.) corrected for P00-P13. Merge or delete everything else. The rule registry counts
  "AGENTS HARD RULE" declarations; keep that test passing by keeping every enforced hard rule.
- New guard test build/tools/test_no_legacy_references.mjs (AUTO tier, in the architecture test set): scans tracked
  files (excluding .git) and fails on references to deleted paths and on old-system markers you define precisely
  (e.g. engine/stages/S\d\d, S15_S30, s-stage pipeline ids, deleted doc names). Patterns must not false-positive on
  P-stage code; list allowed exceptions explicitly, if any.
- Runtime state: production must fail closed on any old S-stage state it finds (already true for the supervisor);
  list any other loader that could silently read old-system state (e.g. build/runtime, episode state, caches) and
  specify its fail-closed or ignore behaviour.

## Acceptance (put in the schematic)
Every build/tools/test_*.mjs that survives passes (director runs the full set outside the sandbox), plus
test_architecture_regressions, test_execution_blueprint, test_rule_registry, test_production_model_routes,
test_no_legacy_references, test_p_supervisor, test_production_routing.
