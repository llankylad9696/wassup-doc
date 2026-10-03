# Work order W199-FALSE-BLOCKERS — no check may fail correct output: every gate and every test derives its expectation from the blueprint's single resolved source of truth

Worker: gpt-6-luna. Work ONLY in `.worktrees/W199` (fresh at current HEAD). ORDER = W199. No provider calls. Never write the live channel; use a copy of its current non-media state in `.worktrees/W199/.tmp/shadow/` when you need real data.

## Why (user, 2026-10-01, verbatim)
"we also need a way to permenantly stop these false positives where the system thinks something is wrong but it is actually correct like the expected 0.5 etc system wide these would slow down the system and anything like this the system should just be following a strict blueprint."

## The class
A false blocker is a check that rejects output which is correct per the blueprint. Recent instances:
- W196: a test expected archival mix 0.2, but the resolver correctly produced 0.5 because the style-profile layer outranks the domain layer.
- W196: the creative lock hashed the whole domain_strategies.json, so a sourcing-only change "invalidated" a valid script.
- W172-W179: S15 verifier mismatches with S14 output.
- W191: a designed-share warning used 30% while the band is 35-50%.
- S08: the parser rejected the real package-script argument `--qualify-gemini-live`.
Common root: a check holds its own copy of an expectation (a literal, a duplicated threshold, a hash scope wider than what it governs, an arg list) instead of reading the one place the blueprint resolves it.

## Tasks
1. Inventory the gates, validators, verifiers, preflights and stage-boundary checks used by S01-S30, plus the tests that assert resolved policy values. For each, record where its expectation comes from: resolver, config with provenance, or a duplicated literal or threshold. Rank by how often the check has blocked a live job (stage_timing failures, DEFECT_LEDGER, REPAIR_LEDGER, plan/orders reports).
2. Fix each duplicated expectation by making it read the same resolver or contract the producer reads:
   - adaptive contract values with provenance;
   - domain strategy bands;
   - EXECUTION_MAP / package.json script args;
   - media review policy.
   A check and its producer must not disagree by construction. Never loosen a quality floor; only remove duplicated or wrong expectations.
3. Hash and lock scope: every lock or identity hash binds only the fields it governs. Use the W197 reuse-identity helper if present in HEAD, otherwise the narrowest field set. Add a static test that flags new whole-file hashes of shared multi-purpose config used for a lock.
4. Producer/consumer contract tests: for each stage boundary S08-S30, run the real producer on a fixture and feed its real output to the real consumer's validator. Expected values come from the resolver, never literals. These tests must catch W172-type mismatches before ship.
5. Blocker triage in the supervisor: when a gate blocks, record the gate id, the expected value with its source/provenance, and the observed value. If the expected value comes from a duplicated literal rather than the resolver, classify it as `false-blocker-suspect` in the job record so the director sees it immediately. This must never auto-pass a gate.
6. Rule registry HARD RULE ("checks derive expectations from the blueprint's resolver; no duplicated expectations"), plus a static test that flags numeric or threshold literals in validators and tests that duplicate a value owned by a config/resolver. Allow-list genuinely local constants with a reason.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved".
- Never re-pin gates by hand. Never weaken quality floors. Never hand-edit records.
- No hardcoded episode ids.
- Do the work yourself; never re-dispatch.
- No commits. Do not edit the control packet or plan/OVERNIGHT_*.md.
- W198 (wall clock) runs in parallel; avoid its files where possible and note any overlap.

Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger row, rule registry entry. End with exactly `W199-READY-TO-SHIP: yes` or `W199-READY-TO-SHIP: no`.
