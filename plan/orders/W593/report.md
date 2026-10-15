Implemented W593 in this worktree without committing. [readQualificationLineage](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W593/build/tools/lib/provider_qualification_release.mjs:206>) now checks every row’s canonical hash chain, uses a hash-bound runtime record to skip historical release verification, and fully verifies the tail on every read. Missing, corrupt, or mismatched records trigger full verification. I added a [regression and 1/50/150-row benchmark](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W593/build/tools/test_w593_lineage_incremental.mjs:44>) and registered it in the gate tier, affected tests, and rule registry.

**Timings remain unmeasured:** the fixture cannot start Git in this lane (`spawnSync git EPERM`). The director needs to run the new test to obtain before/after timings at 1, 50, and 150 rows and verify the fallback cases.

Acceptance results:

| Command | Result |
|---|---|
| `node --check` on all changed `.mjs` files | Pass |
| `node build/tools/test_w593_lineage_incremental.mjs` | Blocked by fixture Git spawn `EPERM` |
| `node build/tools/test_provider_qualification_genesis.mjs` | Blocked by fixture Git spawn `EPERM` |
| `node build/tools/test_provider_protected_context.mjs` | Pass, 19 tests |
| `node build/tools/test_rule_registry.mjs` | Pass |
| `node build/tools/test_architecture_regressions.mjs` | Pass |
| `npm run test:affected -- --base HEAD` | Blocked by Git spawn `EPERM` |

Other growth paths found: `engine_release.mjs`’s `findPreviousRelease` fully checks every prior tag on each ship, **O(releases)**; it is outside W593 ownership. `recordAdoptionReplayReuse` reads the entire reuse ledger, and its append reads it again, **O(ledger rows)** per adoption replay; fixing the append requires changing `reuse_ledger.mjs`, outside ownership. `protected_validation_evidence.mjs` verifies a directly named release and has no release-list scan.