Implemented W777: P10 emits and binds an official `index.motion.json` sidecar, P11 checks tween transitions, and the audit gates motion findings. The new fixture test passed with **8 assertions** and confirmed that changing the sidecar changes the chapter hash. No treatments were excluded from `staysInFrame`.

`node --check` and `git diff --check` passed. The affected suite completed with **248 passed and 7 failed**; W777 and W516 passed. The seven failures and their observed causes are documented in the [W777 report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W777/plan/orders/W777/report.md>).

Changes are limited to the authorized W777 files. No commit was created.