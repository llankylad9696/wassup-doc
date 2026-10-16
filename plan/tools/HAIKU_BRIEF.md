# Haiku subagent brief (rule subagents-haiku-only)

Every Agent/Task call is Haiku 5.5 and its prompt carries the three lines below (plan/tools/subagent_model_guard.mjs denies
it otherwise). Haiku bills 5x for the whole request once input passes 100k tokens, and its context grows every turn, so the
brief keeps the job small. Split a big order into several briefs of one to three files each and run them one after another
(at most two at once).

```
Task: <one concrete outcome, e.g. "add field X to fn Y and its test">
Worktree: <absolute path; work and run commands only there>
Files: <exact paths (and line ranges) it may read or change; nothing else>
Budget: <=15 tool calls; read only the named ranges (Read offset/limit, grep -n), never a whole large file or a full test suite
Acceptance: <exact commands that must pass>
Stop: when Acceptance passes, or at the budget, or on anything outside Files: write <worktree>/plan/orders/<ID>/report.md
  (what changed, test output, what is left) and stop. Make no design decisions; commit nothing.
```

Haiku implements frozen, pre-diagnosed steps only. Design, diagnosis and judgement stay with the director or a Codex Sol lane.
