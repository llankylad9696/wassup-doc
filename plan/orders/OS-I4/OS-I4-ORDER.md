Kind: design
Worker: gpt-6-astra
Title: One-shot inspection slice I4 (read-only)

Read plan/ONE_SHOT_BUILD/MANDATE.md and plan/ONE_SHOT_BUILD/INSPECTION_PLAN.md. You are inspection slice I4 as
defined there. Follow its rules and per-stage template exactly. Paths in the plan are relative to the MAIN checkout
C:/Users/munya/Desktop/TQP hyper/Wassup Doc (read the candidate at its .worktrees/EP001-readiness, read-only).
Write ONLY plan/ONE_SHOT_BUILD/inspect/I4.md inside your worktree, and your report. Write the file incrementally:
append each stage's section as soon as it is complete, so partial work survives an interruption.
No source edits, no commits, no network/providers, no git checkout, never read .env or print secrets.
Evidence with file:line; do not stop at the first blocker. End the file with ranked gaps (classification + fix)
and the line `I4-INSPECTION-COMPLETE: yes`.
