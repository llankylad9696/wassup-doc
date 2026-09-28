**Design:** S12 writes a semantic identity sidecar bound to the batch hash, candidate IDs, and source/rights fields. Scores and review annotations are excluded. S15 outcome rebind preserves the sidecar and records unchanged source/rights identity in its zero-call receipt. The resolver uses structured cause codes for S12–S15. See [batch_hash.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W139/build/tools/lib/batch_hash.mjs>) and [recovery_resolver.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W139/build/tools/lib/recovery_resolver.mjs>).

**Video 1:** The read-only production resolver and a redacted fixture both report S12–S14 current, with S15 next. The fixture omitted candidate URLs; no paid call or channel write occurred. Changes remain isolated in W139.

**Checks:** `node --check` passed on nine files; focused tests passed; `npm.cmd run test:affected -- --base HEAD` passed all 39 tests.

**CRITICAL tests:** `test_recovery_resume`, `test_staleness_reconciliation`, `test_autopilot_supervisor`, `test_fetch_history_media_identity`, `test_execution_blueprint`. No commit made.