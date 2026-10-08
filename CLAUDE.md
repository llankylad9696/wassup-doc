# Claude entry point

Read CONTINUE_HERE.md, then follow the universal rules in AGENTS.md. The active authority and allowed scope come from the current control packet and work order.

Current stage contracts are PRODUCTION_EXECUTION_BLUEPRINT.md and production/EXECUTION_MAP.json. Current enforced production rules are at the top of PRODUCTION_MASTER.md. Use SCRIPT_RESEARCH_CONTRACT.md and API_PROVIDER_CONTRACTS.md for their respective contracts; channel identity lives in the channel project under ../channels/<slug>.

## Active mandate (survives compaction and account switches)

Until EP001 is delivered, plan/ONE_SHOT_BUILD/MANDATE.md and DECISIONS.md (current decisions; anything conflicting is superseded) govern all work: complete inspection, complete gap map,
frozen exact Luna orders (up to six parallel, disjoint write sets), full layered validation including live checks,
then EP001. Resume from the last numbered UPDATE in plan/HANDOFF_CODEX_20261004.md. Disk hygiene and safe-deletion
rules are in that mandate; never delete outside the repo, never follow a link while deleting.
