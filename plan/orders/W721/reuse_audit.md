# W721 F - P-stage reuse/resume audit (2026-10-24, director; measured on titanic-works EP001)

User rule (DECISIONS 2026-10-24): a stage is non-reusable only for a named live fact, and then reuses everything else; every
stage resumes from checkpoints after pause, crash or rebind.

## System-level mechanisms (state after commits 9fd6c6c4d, 39f6424b1)
| Mechanism | Before | Now |
|---|---|---|
| Run continuity across engine adoptions | Never: applyPEngineRebind threw on stage-less checkpoints of the in-progress stage; P00 re-froze a new run on every ship (18 EP001 runs) | Rebind keeps the run; unowned checkpoints archived when anything reopens; failure logged (P_ENGINE_REBIND_FAILED) |
| Downstream stages after a rebind | All stages from the first reopened one rerun (receipts archived) | Stages whose own traced reads/consumed inputs did not change offer their archived receipt to the normal reuse check (restoreArchivedStage); affected stages always rerun |
| Upstream content identity | Included engine provenance (engineCommit, adoptedEngineTreeHash, sourceEngineCommit, capturedAt) | Provenance is volatile; stage code bound by stageCodeReadSet + traced read sets |
| Verifier caches (lineage, annotated release, engine tree) | Keyed on raw source bytes: LF engine vs CRLF channel flipped each other (P00 442 s, adopt 15.5 min) | CRLF normalized (gate-hash rule) |
| Ship adoption during a long stage | Waited for the stage's budget end; a manual pause stopped the watcher | Ship pauses the stage (checkpointed), adopts, releases the pause (W720) |
| Adoption step timing | Unmeasured in the boundary path | SHIP_SUBSTEP forwarded to the watcher log |

## Per stage
| Stage | Whole-stage reuse | In-stage resume | Measured cost before | Status / residual |
|---|---|---|---|---|
| P00 bind/qualify | yes (receipt) | lineage prefix + per-release verified caches | ~49 runs x ~500 s (re-freeze per ship; lineage re-verification) | fixed by run continuity + CRLF digest; reruns only on refreeze-class input changes |
| P01-P03 | yes | P03 visual-plan cache (67/67 cached) | 5-10 s each, rerun every ship | reuse now survives rebinds; cheap either way |
| P04 discovery | was NON-REUSABLE (blanket) | page cache (P04_HOTPATH memo), frontier checkpoints keyed by run, wall budget keyed by run | 30 runs x ~780 s | guarded reuse (p04LiveGuard: < 24 h, no deferred demand, no running/deferred frontier); live part = unfinished frontier, which reruns |
| P05 checks | yes | judgement cache by judgement key (5,605+ verdicts reused across runs), section borrow reuse | runs per ship; judging throughput was the cost (W718) | code identity trace UNTRACEABLE (git-metadata-read, worker-thread: moment-index worker) -> counted as affected on every rebind, so it always reruns, but verdicts are reused. Residual: trace the moment-index worker reads so P05 can be restored when unaffected |
| P06 inventory gate | yes | section borrow / placement computed from P05 outputs | ~158 s | not yet reached in a rebind; follows the general mechanism |
| P07-P12 | yes | per-unit checkpoints (allocation, gap fill, audio, render chapters), content-keyed media caches | not yet measured on EP001 | general mechanism applies; measure on first pass (stage wall-clock review) |
| P13 finalize | NON-REUSABLE | - | - | genuinely live: purge/close must inspect the current transient-media census |

## Residual items (open)
1. P05 code identity UNTRACEABLE (worker thread + git metadata reads) - trace or declare the worker's reads.
2. Pending-adoption 15.5 min: re-measure on the next ship from SHIP_SUBSTEP lines; expected to be the CRLF lineage cause.
3. Channel build/gate_evidence 1.3 GB (570 files, force-added per adoption): retention policy (W721 E) after the next ship.
4. The whole-stage code identity (P_REUSE_STAGE_FILES) is entry-file only; it is safe because rebinds decide affectedness from
   traced read sets, but a traced code read set in the reuse identity itself would remove that coupling.
