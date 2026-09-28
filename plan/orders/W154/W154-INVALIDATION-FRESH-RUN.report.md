Implemented receipt bound `invalidated` journal events for S12–S15. The resolver now marks those stages `NOT_STARTED`, and replaying an existing receipt can requeue a later S12–S15 failure. The provider budget gate is unchanged. The fixture verifies the fresh S12 frontier and that an EP001 S14 legacy identity and artifact remain unchanged.

`npm.cmd run test:affected -- --base HEAD` passed all nine tests; `node --check`, architecture regressions, rule registry, blueprint, and undefined identifier checks passed. `lint:architecture` reports nine routed skill files missing from this worktree.

For Video 1, run:

```powershell
npm.cmd run history:invalidate -- --requeue-from-receipt latest --episode EP001
```