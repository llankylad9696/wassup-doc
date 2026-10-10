# W458C fix the W458/W458B regressions (director, 2026-10-10)

Kind: implementation

W458/W458B (worktree .worktrees/W458, commit 0e99fce) was cherry-picked to main and reverted (766c19b) because the
affected-test gate failed 3 tests (full output: plan/orders/W458/affected2.out in the main checkout):
- build/tools/test_archival_sources.mjs: "Missing expected rejection" at assertTyped (line ~37) - an adapter change
  stopped raising a typed error the test expects; restore the typed fail-closed error (do not weaken the test).
- build/tools/test_channel_neutral_engine_invariants.mjs: an engine invariant failed (see output).
- build/tools/test_provider_probe_receipt.mjs: crashed with exit 3221226505 (0xC0000409, native stack overrun) -
  find the recursion/unbounded structure introduced by the W458 changes.
Work in a fresh worktree from current main HEAD: re-apply 0e99fce (git cherry-pick 0e99fce), fix the three, keep
W458B's docs evidence decisions. Files: the W458 file set (provider_contracts.json, provider_docs_audit.json,
provider_registry.json, provider_clients.mjs, providers/archival_sources.mjs, test_w458_provider_repairs.mjs).
Acceptance (all must pass):
node build/tools/test_archival_sources.mjs
node build/tools/test_channel_neutral_engine_invariants.mjs
node build/tools/test_provider_probe_receipt.mjs
node build/tools/test_w458_provider_repairs.mjs
node build/tools/test_provider_contracts.mjs
node build/tools/test_architecture_regressions.mjs
