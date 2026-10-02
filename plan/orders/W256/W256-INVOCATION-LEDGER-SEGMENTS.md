# Work order W256-INVOCATION-LEDGER-SEGMENTS: build/tool_invocation_log.json is 527 MB and about to break every gated tool

Worker: gpt-6-luna. Work ONLY in `.worktrees/W256` (fresh at HEAD). ORDER = W256. URGENT: keep scope narrow.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W255, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Evidence
- Live channel `../channels/titanic-works/build/tool_invocation_log.json` is 527,063,195 bytes. V8's string limit is about 536.8 M characters. `build/tools/lib/invocation_log.mjs` `mutate()` reads and JSON.parses the whole file, appends, and rewrites it pretty-printed on EVERY gated tool invocation. Within about 10 MB every gated tool fails with "Invalid string length" (same failure class as the gate manifest and build delegation today), and each call already costs a full 527 MB parse/write.
- Readers: `build/tools/audit_all.mjs` (around line 557: provenance proof that a fetch ran, searching the ledger for a matching successful entry), `verifyInvocationLedger`, `production_mode.mjs`, `channel_init.mjs`, `study_competitor.mjs`, `ox_engineering_writer.mjs`.

## Tasks
1. Segment the ledger: when the active file exceeds a configured size (default 32 MB), seal it and move it to `build/tool_invocation_log.segments/<seq>.json` (no re-serialization of the old content: rename the file; compute its sha256 by streaming). The new active file starts with a `__ledger_chain_start__` entry that records `previousSegment` (path, file sha256, last entryHash, entry count). The hash chain continues across segments.
2. Migration for the existing 527 MB file: the same seal-and-rename on the next write, plus an explicit `node build/tools/lib/invocation_log.mjs --rotate` (or a small CLI) the director can run once. Must work without ever building a string longer than the file itself; the existing file is read once to validate its tail/chain (streaming or one parse is acceptable since 527 MB < limit), never re-stringified.
3. Write compactly (no pretty-print) for new segments.
4. All readers search the active file plus segments (newest first, stop on first match where that is the semantics); `verifyInvocationLedger` verifies the chain across segments (streaming sha256 for sealed segments, full validation of the active one).
5. Tests: rotation at a tiny threshold; chain verification across 3 segments; tampered segment fails; audit_all provenance finds an entry in an old segment; migration of a large legacy file without re-stringifying (use a 5 MB fixture and assert no JSON.stringify of the old array).

## Rules
- Never write the live channel, `.worktrees/ENG-rel`, or another lane worktree. No commits. Fail closed on any chain break.
- `invocation_log.mjs` / `audit_all.mjs` may be HARDCODED gate files: edit in the worktree only and list them.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, any existing invocation-ledger tests (`grep -l invocation_log build/tools/test_*.mjs`).
- End with exactly `W256-READY-TO-SHIP: yes` or `W256-READY-TO-SHIP: no`.
