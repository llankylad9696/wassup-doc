Fixed in `.worktrees/W160`, uncommitted.

S15 incorrectly required recovery-only routing metadata during ordinary review. Failed attempts then lost context and crashed at `prior.context.candidates`. The fix separates normal and sealed routing, preserves failure context, and prevents incomplete reviews from triggering semantic expansion.

The 48 semantic-floor warnings were false: zero provider dispatches or verdicts. All 705 shortlist IDs resolve: 619 recorded artifacts and 86 explicit skips. No W159 merge defect was found.

After adoption, the watcher automatically reopens S15 for a bounded retry. Valid ledgered reviews reuse at zero cost; this crash completed none. Currently, all 619 artifact files are missing, requiring canonical S14 rematerialization first.

Passed focused regressions, syntax checks, all nine affected tests, architecture, rule registry, blueprint, and undefined-identifier scan. No provider calls or live writes.

[Detailed report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W160/plan/orders/W160/W160-S15-REVIEW-CRASH.report.md>)