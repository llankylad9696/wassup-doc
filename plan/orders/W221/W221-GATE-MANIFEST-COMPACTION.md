# Work order W221-GATE-MANIFEST-COMPACTION

Worker: gpt-6-luna. Work ONLY in `.worktrees/W221` (fresh at HEAD). ORDER = W221.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W219, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 32)
`build/gate_manifest.json` in the channel is 465 MB. It holds 535 `delegatedApprovals`, each embedding about 8 MB of `validationEvidence`. Every gate inspection (`build/tools/lib/gate_integrity.mjs`, `inspectGateIntegrity`) parses it, costing seconds and GBs per stage. The episode cursor already overflowed once.

## Tasks
- Design and implement content-addressed evidence storage: the evidence goes in a sidecar store, for example `build/gate_evidence/<sha256>.json`, and the manifest keeps only the evidence hash plus the minimal fields validators read.
- Every validator and reader of `validationEvidence` must resolve it by hash and verify the hash, failing closed when it is missing or mismatched.
- Write a one-time, idempotent migration tool for existing manifests, with a dry-run mode.
- Measure parse time and memory before and after, on a COPY of the live manifest.
- This is HARDCODED gate integrity: keep every guarantee, and list each changed protected file in the report. Do not run the migration on the live channel.

## Rules
- Never write the live channel `../channels/titanic-works`; read it only, or copy it into a temp directory. No network unless stated. No commits.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD` (report pre-existing failures separately; `engine/tests/youtube_excerpt_pool_pipeline.test.mjs` is known pre-existing).
- No hardcoded episode ids. Ready-to-ship work must not change any production behaviour beyond the order scope.

End with exactly `W221-READY-TO-SHIP: yes` or `W221-READY-TO-SHIP: no`.
