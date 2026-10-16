## W616 report

**Cause and fix:** `runLlmTask` normalizes Gemini’s `STOP` finish reason to `stop`, but the escalation binder accepted only `STOP`. I updated [gemini_media_escalation.mjs](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W616/build/tools/lib/gemini_media_escalation.mjs:14>) to accept both forms while retaining the closed JSON and authorship checks. The [fixture test](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W616/build/tools/test_w606_model_route_contract_check.mjs:22>) reproduces that normalization and checks malformed answers still fail.

`node --check`, the changed test, `test_rule_registry`, and `test_architecture_regressions` pass. No commit was made.

**Live verdict remains unverified.** The rerun stopped at the first actual media case with `TRANSPORT_FAILURE`, before escalation. A direct escalation probe returned `quota-state-unavailable`: the shared quota ledger is outside this worktree’s writable sandbox. W614 retained only the rejection summary, so its raw answer could not be recovered; the fixture uses the reconstructed transport shape. The prior `UNCERTAIN` verdict remains in force.