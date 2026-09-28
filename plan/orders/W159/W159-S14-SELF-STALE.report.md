Fixed in `.worktrees/W159`.

Root cause: S14 annotated the first duplicate candidate row, but its ID-keyed merge retained the last. This erased 22 shortlisted outcomes. The merge now preserves occurrences, and S14 validates persisted artifacts before completing.

Added the exact hash-bound standing authorization for bounded provider refreshes. Existing review routes, budget ceilings, and W156’s fingerprint repeat guard remain enforced.

Passed: focused regressions, staleness reconciliation, `node --check`, all 15 affected tests, architecture, rule registry, execution blueprint, undefined-identifier scan, and diff checks. Ledger rows recorded.

After adoption, the changed fingerprint automatically reopens Video 1’s parked failure. Valid artifacts are reused; missing or stale artifacts receive one bounded materialization pass before proceeding to S15. Live files also became missing during diagnosis, so recovery revalidates their actual state.

No commits, gate re-pins, or live-channel writes.