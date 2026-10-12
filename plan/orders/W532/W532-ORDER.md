# W532 P04: one query's admission error must not pause the whole stage (user HARD RULE: only the failed unit is redone)

Kind: complex

START FROM: current HEAD (includes the 2026-10-13 fix: protectedTextQuery in build/tools/lib/provider_frontier.mjs, test
test_p04_protected_kinds.mjs). Incident: a map/audio/spatial query variant inherited a structured protected context;
admitProtectedContext threw CAPABILITY_UNAVAILABLE inside pageIdentity -> getPageCheckpoint -> nextPageWork -> drain, and the
whole P04 stage paused (deferred-p-stage) with ~2,500 other queries untouched. Same failure class: any per-query exception thrown
while building page identity or admitting a query (CAPABILITY_UNAVAILABLE, SCHEMA_MISMATCH from a single variant).

Do:
1. In build/tools/lib/provider_frontier.mjs, isolate per-query admission/identity errors: the failing query is settled with a
   typed terminal state (e.g. ADMISSION_REFUSED with code + message), recorded in the frontier ledger/checkpoint so a re-run does
   not retry it unless its inputs change, and every other query continues. Systemic errors (contract file unreadable, ledger
   corruption, credential/qualification baseline missing for ALL queries) still fail the stage: fail closed when more than a
   bounded share of queries (e.g. > 20% or all queries of a requirement with no other route) are refused, and report counts.
2. P04 output/receipt reports refused queries per requirement (counts + codes) so P05+ and the director see them.
3. Tests: one refused variant among many -> stage completes, refused query recorded, others fetched; re-run reuses the refusal
   without re-calling; all queries refused -> stage fails typed; existing P04 tests unchanged.
Ownership: build/tools/lib/provider_frontier.mjs, build/tools/p04_discovery.mjs (receipt reporting only), tests, gate_integrity.
Do NOT call live providers. Do NOT run a ship.
Acceptance (run all, report each): node --check; your tests; test_p04_protected_kinds.mjs; test_p04_frontier.mjs;
test_p04_frontier_scale.mjs; test_w529_p04_speed.mjs; test_w495_p04_sourcing.mjs; test_w358_p04_p06_real.mjs;
test_provider_protected_context.mjs; test_architecture_regressions.mjs. Report header lists exact files changed. Commit naming W532
(if the sandbox blocks git, leave the diff).
