# W545 Engine hard rules: give every REGISTERED_UNENFORCED and DECISION_ONLY rule a real failing test

Kind: complex

START FROM: current HEAD (bc87a93). Read plan/orders/W543/W543.report.md (memory -> registry map; its "proposed enforcement"
column per row) and DECISIONS row W541 (verbatim user rule: hard project rules are hard coded; memory can be forgotten or not
enforced across accounts). HISTORY: build/config/rule_registry.json + build/tools/test_rule_registry.mjs already exist (155 rows);
W543 verified only 8 memory rules have a behaviour-specific failing assertion. W541 added rule "reuse-audit-hard"; W544 (running)
adds "no-silent-alternate-path" - do not duplicate those.

Do, for each W543 row classed REGISTERED_UNENFORCED (25) or DECISION_ONLY (3) whose rule is about ENGINE behaviour (sourcing,
providers, routing, review, scripts, packaging, thumbnails, reuse, deletion safety, release/adopt flow, wall-clock reviews):
1. Make the registry row's `enforcement` name a test file + the assertion that fails when the rule is broken. Prefer an existing
   test: add the missing assertion there. Otherwise add one focused test. A text-only "policy" enforcement is not acceptable.
2. The assertion must exercise the behaviour (fixture input -> the forbidden outcome is refused), not grep for a comment.
3. test_rule_registry.mjs: every row with status active must name an existing test file and a `assertion` locator that exists in
   it (extend the registry schema with that field), so a future row cannot claim enforcement it lacks.
Skip rows that are director behaviour (lane/director/handoff/quota/CRLF/watchers): W546 owns those. List skipped rows.
Ownership: build/config/rule_registry.json (edit existing rows + new rows prefixed "w545-"), build/tools/test_rule_registry.mjs, the
tests you extend/add under build/tools. Production code only when a rule is genuinely unenforced in behaviour (then the fix + test;
name each in the report). Do NOT edit plan/tools, p_engine_rebind.mjs (W540), or the W544 files (workflow_resume_cursor,
sourcing_query_planner, sourcing_policy, review.mjs, review_provider_pool, s12_pool_routing, stage_journal, audit_final_media,
audit_final_watchthrough, author_sfx_autoplace, sfx_autoplace, author_music_plan, auto_repair_runner). No network. Do NOT run a ship.
Acceptance (run all, report each): node --check; every test you touched or added; test_rule_registry.mjs; test_architecture_regressions.mjs.
Report: table rule -> registry id -> test:assertion -> PASS, plus the skipped list.

## CONTINUATION (director, 2026-10-13 13:32)
The first W545 run stopped mid-work (Codex account quota). Its partial changes are already in this worktree (git status shows 16 modified/new files). START FROM those changes: review each, finish the remaining rows, run the full Acceptance list, and write the report. Do not discard the partial work.
