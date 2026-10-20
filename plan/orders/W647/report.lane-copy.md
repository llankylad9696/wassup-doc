Implemented W647 steps one through three. P07 now enforces retention reuse limits using eligible, non-overlapping video moments, and binds moment counts into checkpoint identity. Existing `foldedRuleOutcomes` behavior is preserved.

All seven targeted acceptance commands passed. `npm.cmd run test:affected` passed with 188 tests and zero failures. The required report is at [report.md](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W647/plan/orders/W647/report.md>).

`git diff --check` passed. The diff covers the five authorized source files; `report.md` is also present as requested. No commit was made.