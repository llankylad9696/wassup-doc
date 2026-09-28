# Work order W101-POOL-FLOW-INTERFACE — freeze the pool-first flow interface and selector

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W101`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user approved the pool-first design for Video 2+ ("yes thats fine lets build for video 2 this way") and gave full overnight authority. No attestation records are required; the strict-JSON output contract in the design doc does not apply to this lane (use the final-message format below). Never re-pin gates.

## Spec
Read plan/design/POOL_FIRST_STORYBOARD.md in full (with .review.md). Implement card **W101** exactly:
- Paths: build/contracts/pool_flow.schema.json; build/config/media_flow.json; build/tools/lib/media_flow_identity.mjs; engine/tests/pool_flow_contract.test.mjs. Register any new build/tools file in lib/gate_integrity.mjs (AUTO tier for lib helpers) and in build/config/affected_tests.json.
- Define immutable flowId, the legacy/pool-first selector (default legacy; pool-first only when explicitly selected AND the design's cutover gate says selectable — for now pool-first must be refused as not-yet-selectable with a structured reason until W103 passes), common hashes, empty-placement hash, slice/overflow terms, and the compatibility boundary W102/W103/W104-A build against.
- Export a small, documented API. Put the frozen interface summary at the top of media_flow_identity.mjs as a comment block (other lanes read it).
- Hard rules that apply: no hardcoded episode ids; fail closed; no local media library (the pool is metadata-only); shared constants in lib/.

## Acceptance
`node --test engine/tests/pool_flow_contract.test.mjs` proves: default legacy, explicit pool-first refused until cutover gate, no mixed-flow artifacts, stable canonical identities (same input → same hash, key order independent). Also `node --check` on changed files, `npm.cmd run test:affected -- --base HEAD`, test_architecture_regressions, test_rule_registry.

## Final message (<150 words)
Frozen interface (exports + hash definitions), files, tests run and results.
