Implemented receipt validated requeue through `AutopilotSupervisor.persist` in [history_sourcing_requeue.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W153/build/tools/lib/history_sourcing_requeue.mjs:70>). Successful invalidation now readies a matching S12–S15 failure and records the receipt path and SHA. Replays are idempotent; mismatched episodes and S20 failures remain untouched. Added regression coverage and updated the affected test map and runbook.

Validation passed: focused invalidation test, `node --check`, `npm.cmd run test:affected -- --base HEAD` (no unmapped files), architecture, rule registry, execution blueprint, undefined identifier scan, and `git diff --check`.

For Video 1, from its channel root with the watcher stopped, run:

```powershell
npm.cmd run history:invalidate -- --requeue-from-receipt latest --episode EP001
```

No live channel state was changed. The protected reset entry was not re-pinned, so the normal gate approval and adoption must happen before this command can run there.