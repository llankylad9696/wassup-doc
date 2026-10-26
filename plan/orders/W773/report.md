# W773 implementation report

## Completion

Implemented the P04 one-walk post-dispatch assembly in worktree W773. No commit was made.

- Order model: gpt-6-luna, effort xhigh (requested).
- Returned model/effort, lane request/response IDs, and exact token usage: unavailable in this session host.
- Protocol and authority mode: W773 bounded Luna implementation order dispatched by the Opus director; no additional authority or scope was used.
- Output budget: lane default; no numeric ceiling was supplied in the order.
- Starting worktree HEAD: 1007db531583a2a2779fdb21875c3292362bd20f.

## Changes

runDiscoveryFrontier now calls one validated cursor walk after dispatch. That walk collects query rows, candidate ledger rows, and page response references. The existing CAPABILITY_UNAVAILABLE admission check still runs before candidate rows are schema-asserted and before candidate records or W707 record evidence are emitted. Each page still goes through the full checkpoint identity and stale-evidence validation. The collected page objects are local to one call.

The scale test uses a counting checkpoint-store wrapper to assert one primary page read per page work unit. Its fixture has one separate admission lookup per query and no missing primary checkpoints, so the measured one hundred twenty-page assembly uses two hundred forty total readCheckpoint calls: one hundred twenty admission lookups and one hundred twenty page reads. A two-page, two-query fixture captures the legacy three-walk values at runtime and deep-compares queryLedger, candidateLedger, candidateRecords, and recordEvidence; it exercises duplicate candidate IDs and nonempty date/title evidence.

## Measurements

Measured runDiscoveryFrontier on the largest scale fixture, one hundred twenty one-page queries, using the same counting-store wrapper for the baseline HEAD module and the updated implementation. Each measurement is the median of three fresh fixture runs.

| Metric | W772 baseline | W773 |
| --- | ---: | ---: |
| Wall time median | 6,633.31 ms | 4,596.46 ms |
| Wall time samples | 6,095.46; 6,748.41; 6,633.31 ms | 4,871.77; 4,596.46; 4,428.69 ms |
| Post-dispatch page checkpoint reads | 360 | 120 |
| Post-dispatch admission lookups | 360 | 120 |
| Post-dispatch total readCheckpoint calls | 720 | 240 |
| Whole-run readCheckpoint calls | 1,921 | 1,441 |

The measured median wall time fell by 30.7 percent. No legacy-identity fallback was needed because every primary page checkpoint existed.

## Validation

- PASS — node build/tools/test_p04_frontier_scale.mjs
- PASS — node build/tools/test_p04_frontier.mjs
- PASS — node build/tools/test_p04_budget_carry.mjs
- PASS — node build/tools/test_p04_candidate_conflict.mjs
- PASS — node build/tools/test_p04_circuit_lockout.mjs
- PASS — node build/tools/test_p04_demand.mjs
- PASS — node build/tools/test_p04_handoff_edges.mjs
- FAIL — npm.cmd run test:affected -- --base HEAD: selected 261 tests; the runner reported “affected test mutated repository state: build/tools/test_w771_catalog_harness.mjs”. That test changed the tracked plan/orders/W771/proto/w771-block.jpg and left debug.log; both test-created changes were removed/restored. No pending-requalification failure was emitted in the runner output. W772 facts row Q1 remains a separate pending catalog/treatment requalification item and was not reported by this command.
- PASS — git diff --check.

## Changed paths and evidence

- build/tools/lib/provider_frontier.mjs — SHA-256 EA5BC3F6075EA115EA9AACC0D0C0E344283D0F3285203BDD17433478D5624B13
- build/tools/test_p04_frontier_scale.mjs — SHA-256 D9A1908AE45C069BE00864DBA582A9DFC9AE904C8644F7137272003A608AC9F7
- plan/orders/W773/report.md — this report

Shared files build/tools/lib/gate_file_tiers.mjs, build/config/affected_tests.json, and build/config/rule_registry.json were not edited.

## Blocker and next permitted action

The requested affected-test gate is not green because the existing W771 catalog harness mutates a tracked proto image during its run. W773 source and targeted P04 acceptance checks are complete. The next action is director review of the W771 isolation failure and this report; no release, production run, commit, or publication was performed.
