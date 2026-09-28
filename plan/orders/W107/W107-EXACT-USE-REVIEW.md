# Work order W107-EXACT-USE-REVIEW — pool-first storyboard, card W107

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W107`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user approved the pool-first design for Video 2+ ("yes thats fine lets build for video 2 this way") and gave full overnight authority. No attestation records are required; the strict-JSON output contract in the design doc does not apply to this lane (use the final-message format below). Protected edits authorized; never re-pin gates.

## Spec
Read plan/design/POOL_FIRST_STORYBOARD.md (and .review.md) in full. The frozen W101 interface is in build/tools/lib/media_flow_identity.mjs (header comment), build/config/media_flow.json and build/contracts/pool_flow.schema.json: build against it; do not change it (if it is insufficient, stop and say exactly what is missing). Implement card **W107** exactly (paths, dependencies, acceptance as written in the design).
This worktree contains W101-W106 (all prerequisites); build on them without changing them. S15 (llm_review_media.mjs, verify_media_review.mjs) is live-critical for the legacy flow: the advisory path runs only when the flow is pool-first. Creative authoring goes through the lean claude_local_client route only (never spawn Claude directly); tests mock it.


## HARD CONSTRAINT: live Video 1 must not move
Video 1 (legacy flow) is live at S14+. Every legacy-flow identity, hash, journal binding, fingerprint and artifact byte must be unchanged when the flow is legacy (the default). Prove it with a test that computes the legacy identities before/after your change on a fixture and asserts equality. Pool-first stays unselectable (W101 selector) — nothing you add may run in the legacy flow except no-op branches.
Other hard rules: no local media library (metadata-only; fetch per episode, purge at S30); no hardcoded episode ids; fail closed; shared constants in lib/; register new build/tools files in lib/gate_integrity.mjs and build/config/affected_tests.json; every new rule gets a build/config/rule_registry.json row.

## Acceptance
The card's acceptance command; node --check on changed files; `npm.cmd run test:affected -- --base HEAD`; test_architecture_regressions; test_rule_registry; test_execution_blueprint.

## Final message (<150 words)
What was built, files, the legacy-unchanged proof, tests and results.

## Resume note
A previous run of this order was cut off by an Agent.Space outage; partial changes are already in `.worktrees/W107`. Inspect them (git status/diff), keep what is correct, and finish the card.
