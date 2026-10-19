Implemented W670 within the listed files. Variant admission failures are recorded without dropping other provider queries, archive footage variants are generated when the channel target allows them, and skips are persisted in `ProviderPreflightV1`.

All acceptance commands and `git diff --check` passed. The preflight consumer inspection found no exact-key checks that would reject the optional field. No network calls were made; no commit was created.

Report: [plan/orders/W670/report.md](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W670/plan/orders/W670/report.md)