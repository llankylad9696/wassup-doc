Implemented W650 and saved the required report at [report.md](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W650/plan/orders/W650/report.md>).

Collect mode now gates changes in an isolated integration worktree, preserves commits made on main during the gate, and avoids revert commits on gate failure. The fixtures cover gate failure, merge conflict cleanup, and a moving main checkout. The rule registry and retire helper were updated.

All five acceptance commands passed. No real collect or retire was run against this repository, and no commit was made. The reported diff stat is **4 tracked files changed, 84 insertions, 46 deletions**; the required report is also present.