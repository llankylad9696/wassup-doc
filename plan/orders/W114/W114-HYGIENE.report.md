**Defects:** Channel sync stalled on abandoned locks; spent retry markers and invalid repair records left jobs idle; the release probe read stale channel config.

**Fixes:** Added a registry-based sweeper with safe, journaled cleanup and wired it into watcher startup, claim passes, channel sync, and release boundaries. Added a report-only inventory CLI and made the probe use the candidate engine’s config. Fixed lock-owner cleanup. Details: [W114 report](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W114/plan/orders/W114/W114-HYGIENE.report.md>).

**Validation:** Focused regression suites, `test_engine_release_train`, syntax checks, JSON parsing, shell syntax, and `git diff --check` passed. `test:affected` caught two issues during iteration; both were fixed and covered by focused tests.

**For the director:** Review 59 engine and 60 channel prototype candidates, 29 worktrees, and reconcile the channel’s 26 stale runtime records through authorized sync. No gate re-pin; existing `AGENTS.md` and control-packet diffs were left untouched.