# Work order W116-DOCS-CURRENT — one small, current, non-contradictory documentation set

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W116`. Do the work yourself in this worktree; never re-dispatch it. No commits; do not edit the control packet. Offline only. Documentation only: change no code, config or tests except test fixtures that assert on a doc path you move (update those paths).

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W116-DOCS-CURRENT" in the main checkout's .codex/control-packet.json; active EP001 delegation with protected-engineering-repair). User (verbatim, 2026-09-27): "i think you also need to just have a look at all our docs like agent.md as i think they are likely well outdated in many other places". Earlier: "there should be no stale things or leftovers from previous runs or even the prototype all should be clean and smooth". Protected edits authorized; never re-pin.

## Current truth (sources, in priority order)
Code and config at HEAD (production/EXECUTION_MAP.json with the W90 10-phase map, build/config/*.json incl. llm_routing.json, build/tools/**, plan/tools/**); AGENTS.md "Routing (current ...)" paragraph; plan/OVERNIGHT_20260926.md (operating procedure, state log, backlog); channel repos under ..\channels\<slug> (read-only) for what is channel-owned; git log. Where docs and code disagree, code wins.

## Task
1. Inventory every *.md at repo root and docs/ (about 50; many from July–August prototype era: handovers, status snapshots, session prompts, audit contexts, migration roadmaps, S15_S30 handover/qualification files). For each: keep-and-update, merge-into, or archive. Report the table.
2. Target canonical set (adjust if the code says otherwise; justify in the report):
   - AGENTS.md — universal rules for any agent: architecture overview (engine vs channel repos, overlay sync, releases/adoption, supervisor + work orders, 10 phases), routing, authority/delegation, hard rules (numbers as words, voice is user's choice, image models, no secrets, no push/publish, never edit a running script, fix the class), how lanes work. Remove contradictions and dead mechanisms. Concise.
   - CLAUDE.md / CAPABILITIES_FOR_CLAUDE.md — thin pointers only.
   - PRODUCTION_EXECUTION_BLUEPRINT.md — the 10-phase / 30-step pipeline as implemented: each phase, its steps, inputs/outputs, gates, provider routes, recovery.
   - PRODUCTION_MASTER.md — keep only the current schema-v3 production rules that code enforces; cut history.
   - SCRIPT_RESEARCH_CONTRACT.md, API_PROVIDER_CONTRACTS.md (current providers only), docs/CHANNEL_LAUNCH_PLAYBOOK.md, docs/CHANNELS.md, docs/*_CONTRACT.md that match code.
   - One status entry point (e.g. CONTINUE_HERE.md) that points to plan/OVERNIGHT_20260926.md and the latest release, not a copy of status.
   - An operator runbook section (in AGENTS.md or a RUNBOOK.md): start/stop autopilot, ship_release.sh, lanes, reading job state, common blockers and their classes.
3. Archive everything else with `git mv` into archive/docs/2026-09-27/ (moves, never deletes), and fix every inbound reference (grep) so no doc, test, or tool points to a moved path.
4. Every statement in the canonical set must be true of HEAD; cite the file for non-obvious claims. No aspirational text presented as current.
Lane W115 (running in parallel) removes retired identifiers from code/config and may touch some docs; you own all *.md — where you both touch a doc, write yours fully current so the director can take your version.

## Final message (<150 words)
Canonical set, counts updated/merged/archived, references fixed, open questions.
