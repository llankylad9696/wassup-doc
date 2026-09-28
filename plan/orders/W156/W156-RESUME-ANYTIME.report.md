Implemented in `.worktrees/W156`, without commits, gate re-pins, or channel runtime changes.

- Upstream cascades now wait and re-resolve after the earliest stale prerequisite.
- Refresh attempts use evidence fingerprints, allowing later TTL expiries while blocking unchanged repeats.
- Adoption wakes the watcher immediately and clears obsolete scheduling delays for eligible repair retries.
- Added read-only `resume:audit`, startup runtime reports, advisory post-adoption output, and defect-ledger entries.

Validation passed: all 26 affected tests, focused recovery regressions, syntax checks, architecture, rule registry, execution blueprint, undefined-identifier scan, and legacy identity checks.

Run `npm.cmd run resume:audit -- --episode EPxxx`, optionally with `--json`. Output lists every stage’s recovery state, class, cause, and proceed/stop decision, followed by upcoming gates and missing authority.

After adoption, Video 1 would refresh expired S08, reuse valid S09–S11, and resume sourcing. Missing S15 transmission authorization would be visible immediately and remain enforced. AI33 credit balances remain explicitly unknown offline.

The complete time-bound inventory is in the [W156 report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W156/docs/W156_RESUME_ANYTIME.md>).