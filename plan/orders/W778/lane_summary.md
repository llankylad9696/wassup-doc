Implemented W778 in [provider_contract_watch.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W778/build/tools/lib/provider_contract_watch.mjs>) with regression coverage in [test_provider_contract_watch.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W778/build/tools/test_provider_contract_watch.mjs>). No adapter changes were needed.

The live check passed for five providers at HTTP 200. OECD returned HTTP 500 and was classified transient without degradation. GeoNames was not requested because `GEONAMES_USERNAME` is missing. The full URLs and outcomes are in the [W778 report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W778/plan/orders/W778/report.md>).

All three ordered tests and both syntax checks passed. The affected suite passed five tests with zero failures and no pending requalification failures. PowerShell blocked `npm.ps1`; the equivalent `npm.cmd run test:affected -- --base HEAD` passed.

Only the two implementation files appear in `git diff --stat`; the required report is untracked. No commit was made.