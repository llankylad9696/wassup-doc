# W543 Memory rules -> code: map every director memory rule to the rule registry and its enforcement

Kind: facts

START FROM: current HEAD. User 2026-10-13 (verbatim, DECISIONS row W541): "the things in your memory should be hardwired aswell
because it being in memory means it can be forgotten or not enforced during actual runs accross different accounts each account
should do this for its memory make sure the hard project rules are hard coded". The director's memory (one machine profile,
several Claude accounts, plus Codex lanes that never see it) is snapshotted in plan/orders/W543/memory_snapshot/*.md (79 files,
MEMORY.md is the index). The enforced source of truth is build/config/rule_registry.json (rows: id, statement, source,
enforcement, status; test_rule_registry.mjs checks it) plus plan/ONE_SHOT_BUILD/DECISIONS.md (wins over memory).

Do (facts only, no code changes): for EVERY memory file of type feedback or project (skip ones marked SUPERSEDED, but list them):
1. State the rule in one line.
2. Find the rule_registry row(s) and DECISIONS row(s) that carry it (id / row title), or "none".
3. Find its code enforcement: the test or guard that fails when the rule is broken (file + the assertion line), or "none".
   Verify the cited test actually asserts the rule (read it), do not trust the registry's enforcement text.
4. Classify: ENFORCED (registry row + real test/guard), REGISTERED_UNENFORCED (row but no real test), DECISION_ONLY
   (DECISIONS row, no registry row), MEMORY_ONLY (nowhere in the repo), or DIRECTOR_BEHAVIOUR (a rule about how the director
   works, e.g. read history before dispatch; say what code check could enforce it, e.g. lane.sh refusing an order without a
   START FROM/HISTORY line).
5. For every non-ENFORCED row propose the exact enforcement: the registry row text and the test/guard (file, what it asserts).
Output plan/orders/W543/W543.report.md: table sorted MEMORY_ONLY, DIRECTOR_BEHAVIOUR, DECISION_ONLY, REGISTERED_UNENFORCED, ENFORCED,
then counts. No edits outside the report. No network. Do NOT run a ship.
Acceptance: every snapshot file appears exactly once in the table; every cited file:line resolves at HEAD.
