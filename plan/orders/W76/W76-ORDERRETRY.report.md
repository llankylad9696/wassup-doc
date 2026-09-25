Implemented retry-order supersession. New order identity hashes the stage, typed retry cause, and stable cause details, including fingerprints, attempt counts, repair release hashes, or recovery identity. The ledger records the predecessor, successor, and reason. Terminal orders stay terminal; an active generation resumes idempotently, while a second live generation or reuse of a failed cause is refused. Retry counters remain unchanged.

**Tests:** `test_work_orders`, `test_autopilot_supervisor`, `test_stage_input_fingerprint`, `test_failure_policy`, and all 33 mapped affected suites passed. Gate audit found zero issues; `git diff --check` was clean.

**Protected files changed:**

- [work_orders.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/lib/work_orders.mjs)
- [autopilot_supervisor.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/lib/autopilot_supervisor.mjs)
- [test_work_orders.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/test_work_orders.mjs)
- [test_stage_input_fingerprint.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/test_stage_input_fingerprint.mjs)
- [gate_integrity.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/lib/gate_integrity.mjs)
- [affected_tests.json](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/config/affected_tests.json)

No commit, gate re-pin, packet edit, or real job run was performed; the director owns the commit.