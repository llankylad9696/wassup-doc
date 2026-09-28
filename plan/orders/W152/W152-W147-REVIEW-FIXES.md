# Work order W152-W147-REVIEW-FIXES — fix Astra's findings on commit 82e4904

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W147`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only.

## Authorization
Authority for this lane (director statement, binding over any older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user gave full authority to make the engine "work better, faster, more reliably and more predictably across episodes, channels and projects" and to remove bloat. No attestation records are required; the strict-JSON output contract does not apply to lanes. Protected edits authorized; never re-pin gates. Live Video 1 (legacy flow, at S14+) must not be disturbed: prove legacy identities/artifacts unchanged where you touch stage code.


(Work in `.worktrees/W147`, on top of its HEAD 82e4904.)

## Findings (Astra, verbatim)
CHANGES-REQUIRED - commit 82e4904

- P1 - `build/tools/fetch_history_media.mjs:1929`: yt-dlp HTTP failures (line 126) and presenter-face rejection (line 1586) throw untyped errors. The new catch converts these provider/content failures into `tool-crash`, aborting S14. Classify them at their source.
- P1 - `build/tools/fetch_history_media.mjs:1549`: `verifyMaterializedKind` returns false for missing/crashing ffprobe (line 1506), which this line labels a provider-content error. Reproduced ENOENT becoming a candidate skip, allowing S14 completion despite broken tooling. Propagate tool failures separately from invalid content.
- P2 - `build/tools/lib/http.mjs:278`: wrapping request errors drops `status` and `retryAfterMs`. A mocked 429 now makes one attempt with no delay; the parent makes three and honors Retry-After. S14 consequently skips a transiently unavailable candidate. Preserve retry/defer metadata.
- P2 - `build/tools/lib/candidate_batch_integrity.mjs:140`: recovery overlays annotations by array index. Reordering two candidates transfers B's review evidence to A while restoring a valid batch hash. Match verified identities or discard ambiguous annotations.

Validation: offline in-memory probes. Legacy batch/item hash code is unchanged; clone/allowlist checks preserve hashes. Recovery refuses missing/invalid preimages and non-candidate mutations without re-stamping. Full write-producing tests were not run under this read-only order.

## Task
Fix all four at the source, each with a regression test reproducing the reviewer's probe (yt-dlp HTTP failure and presenter-face rejection are typed provider/content skips; ffprobe ENOENT/crash fails S14 as tool-crash; 429 keeps status/retryAfterMs and honours Retry-After with the parent's retry count; recovery matches annotations by verified candidate identity, never by index, and discards ambiguous ones). Keep legacy batch/item hashes unchanged.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan.

## Final message (<150 words)
Each finding: fix + test.
