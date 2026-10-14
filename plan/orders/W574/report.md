# W574 - gate tier lists load lazily (ship speed)

User 2026-10-14: "why are ships taking forever again what happened to the speed ups".

## Cause
Ship 124 preship: 258 tests selected, 222 rerun. Every rerun reason was build/tools/lib/gate_integrity.mjs: it is in
the traced input closure of 220 of 445 tests, and every order that registers a file edits its tier lists.
Trace store (.git/canonical_test_traces): 837 entries name gate_integrity.mjs; 789 only import it (no gate-set read).

## Fix
- build/tools/lib/gate_file_tiers.mjs: the HARDCODED/AUTO lists, verbatim (comments kept), plus its own HARDCODED entry.
- gate_integrity.mjs: loads the tier module on first use (createRequire, synchronous) behind array-identical lazy
  exports (Proxy over the filled target; Array.isArray, spread, includes, JSON all unchanged). No consumer changed.
- Registry: new row gate-tier-lists-load-lazily; five config-governance gate rows now cite gate_file_tiers.mjs.
- Docs/lane prompt point at gate_file_tiers.mjs; build/audit/repo_context.mjs parses the new file.
- Rejected: a test_*.mjs naming rule. A directory listing in the closure would rerun tests on every added file.

## Verification
test_gate_tiers_lazy (new: import-only does not load tiers; lists equal the tier module), test_architecture_regressions,
test_rule_registry, test_board, test_gate_evidence, test_director_tooling_scope, pool_shadow_telemetry, audit_gate_security:
all PASS. Lists compared against HEAD: identical except the new self entry.
Expected effect: from the ship after this one, registering a new file reruns only tier-reading tests (about 48 trace
entries), not about half the suite. This ship pays the one-time rerun for the gate_integrity.mjs edit.

## Not in scope (separate defect)
Ship 123's 164 UNDECLARED_PATH unchanged-identity-cache-miss rows.
