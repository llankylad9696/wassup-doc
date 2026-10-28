# Claude entry point

Read CONTINUE_HERE.md, then follow the universal rules in AGENTS.md. The active authority and allowed scope come from the current control packet and work order.

Current stage contracts are PRODUCTION_EXECUTION_BLUEPRINT.md and production/EXECUTION_MAP.json. Current enforced production rules are at the top of PRODUCTION_MASTER.md. Use SCRIPT_RESEARCH_CONTRACT.md and API_PROVIDER_CONTRACTS.md for their respective contracts; channel identity lives in the channel project under ../channels/<slug>.

## Active mandate (survives compaction and account switches)

CRITICAL PATH FIRST (user 2026-10-28): run `node plan/tools/critical_path.mjs` and work ONLY its CURRENT checkpoint from
plan/ONE_SHOT_BUILD/CRITICAL_PATH.json (or a declared side job). The SessionStart hook prints it after every compaction and account
switch; keep `node plan/tools/work_pulse.mjs --watch` running in the background whenever work is in flight. Mark a checkpoint DONE
with its sha the moment its evidence exists, and add a short handoff UPDATE naming it.

FINAL STRETCH (user 2026-10-20): plan/ONE_SHOT_BUILD/FINAL_SYSTEM_PLAN.md is the ordered step plan. After any compaction or
account switch read it (section 0 order) and work its first open step; apply its professional gate (section 2) to every decision;
update its status table and a handoff UPDATE at every checkpoint. Storage-aware always (its section 3.3).

VALIDATION EPISODE (user 2026-10-25/26; DECISIONS rows "Current EP001 is the engine validation episode" + canary): the current
EP001 is a draft used to validate, fix and optimise EVERY stage (scripting included) on its assets: draft P04->P13, then A01-A05
on the same topic, then a full A01->P13; fix each failure at its root; keep the per-stage scorecard; exit = one zero-intervention
pass within budgets, captured as the permanent canary. Only then research the real EP001. Keep working through compaction; when
the 5-hour limit runs out, wait for its reset and continue.

Until EP001 is delivered, plan/ONE_SHOT_BUILD/MANDATE.md and DECISIONS.md (current decisions; anything conflicting is superseded) govern all work: complete inspection, complete gap map,
frozen exact Luna orders (up to six parallel, disjoint write sets), full layered validation including live checks,
then EP001. Resume from the last numbered UPDATE in plan/HANDOFF_CODEX_20261004.md. Disk hygiene and safe-deletion
rules are in that mandate; never delete outside the repo, never follow a link while deleting.

## Hard rules live in code (user rule W541, 2026-10-13)

Every account and lane: the hard project rules are build/config/rule_registry.json (each row names its enforcing test;
test_rule_registry.mjs) and plan/ONE_SHOT_BUILD/DECISIONS.md. Director memory is only a pointer; a rule found only in memory
is a defect, so add its registry row + enforcement. No decision code may take an undeclared or silent alternate path.

## Quota-aware clean handoff (user rule 2026-10-08)

The user switches Claude accounts between turns. Every session must therefore be handoff-ready at all times:
- Check `get_usage` (5-hour and weekly plan limits) at every checkpoint: after each commit and before starting any multi-step piece.
- User raised the limit to 99% (2026-10-08): work normally below 95%, committing in small verified steps; at 95% start no new large piece.
- Thresholds (user 2026-10-10; 5-hour raised to 98% on 2026-10-11; weekly set to 98% on 2026-10-14, verbatim: "next few days don't need lean sessions, work normally up to 98% of weekly limit and then i will change account remember to be updating handoff constantly so the account that takeover knows where to pick up from and where we are currently"): 5-hour limit stop at 98%; weekly limit stop at 98%. Work normally (no lean mode) up to the threshold, and refresh the numbered UPDATE at every state change (commit, lane dispatch/merge, ship start/end, live-stage start), not only at the stop. At the stop threshold (or when a step could not finish before the limit): stop work, commit, append a numbered UPDATE to plan/HANDOFF_CODEX_20261004.md (state, what is running, exact next step), commit it, and end the turn telling the user it is safe to switch.
- THIS BUILD (user 2026-10-20, DECISIONS "Full quota for this build"): until EP001 is delivered and the full agent works hands-off, stop at 100% weekly and 100% 5-hour; when the 5-hour limit runs out, continue at its reset (a background task sleeping to resetsAt re-invokes the session). The 98% thresholds above apply again after this build.
- Never end a turn with uncommitted verified work or an unrecorded running job; background Codex lanes are fine if the UPDATE names them and how to collect them.
