# W546 Director hard rules in code: lane dispatch, handoff, memory pointers, line endings, watchers

Kind: complex

START FROM: current HEAD (bc87a93). Read plan/orders/W543/W543.report.md rows classed DIRECTOR_BEHAVIOUR (19) and the director
rows in REGISTERED_UNENFORCED (luna-no-decisions, luna-workers-opus-director, effort-medium-high, fresh worktrees, parallel+clean,
never-recycle-links, no-rehearsal-when-clear, opus-unlimited-architect), plus DECISIONS row W541 (verbatim: "the things in your memory
should be hardwired aswell ... accross different accounts each account should do this for its memory make sure the hard project rules
are hard coded"). HISTORY: plan/tools/lane.sh already enforces Kind/model tiering (rc 65/66), effort (rc 67), worktree isolation (rc 68),
order path; plan/tools/lane_build.sh enforces Luna exact scope. Do not duplicate those; cite them as the enforcement.

Do (mechanically checkable rules get code; judgement rules get the closest real proxy check, named honestly):
1. lane.sh refuses an order without a `START FROM:` line AND a `HISTORY` mention (read-history-before-dispatch; 2026-10-13 the
   director dispatched W540 without reading W454B1). Exit code 69 with a clear message. Also refuse Acceptance-less orders.
2. plan/tools/director_guard.mjs (one CLI, subcommands, each with tests under plan/tools/test_director_guard.mjs):
   - `crlf`: staged files that are LF in HEAD must stay LF (python-crlf rule); usable as a pre-commit check.
   - `handoff`: the last numbered UPDATE in plan/HANDOFF_CODEX_20261004.md is newer than the newest commit touching build/ or
     plan/tools when lanes are running (quota-clean-handoff); prints what is missing.
   - `memory`: reads the director memory dir (argument; default ~/.claude/projects/<this-project-slug>/memory) and fails for every
     feedback/project memory whose frontmatter lacks `registry: <rule id>` naming an existing rule_registry row, or `superseded: true`
     (memory is a pointer, never the only home of a rule). This is the per-account check the user asked for.
   - `watch`: given a job/log, verifies the watcher reads the current job id and that a blocked/failed status is surfaced
     (verify-watchers rule) - reuse plan/tools/watch_job.sh logic, do not fork it.
3. Registry rows (prefixed "w546-") for every DIRECTOR_BEHAVIOUR rule: enforcement = the guard subcommand / lane.sh check + its test,
   or for judgement rules (premium mandate, improve-as-we-go, fix-the-class, architecture permission) the proxy that exists in code
   (e.g. W528/W530 review work items must be consumed: `director_guard workitems` fails when plan/orders/auto has items older than
   24 h with no linked order) - say plainly which rules have only a proxy.
Ownership: plan/tools/lane.sh, new plan/tools/director_guard.mjs + plan/tools/test_director_guard.mjs, build/config/rule_registry.json
(new "w546-" rows only). Do NOT edit build/tools (other lanes own those files). No network. Do NOT run a ship or touch real memory files
(tests use fixture dirs).
Acceptance (run all, report each): bash -n plan/tools/lane.sh; node --check; test_director_guard.mjs; build/tools/test_rule_registry.mjs;
a dry run of `node plan/tools/director_guard.mjs memory plan/orders/W543/memory_snapshot` (expected: lists every memory lacking `registry:`).
Report header lists exact files changed and the rule -> enforcement table.
