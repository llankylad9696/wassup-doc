# Stage architecture decisions (director, 2026-09-28)

Source: plan/design/STAGE_ARCHITECTURE_AUDIT.md (W143, Astra). The user's standard: remove bloat; make every stage faster, more reliable and more predictable across episodes, channels and projects.

## Accepted (all ten audit changes), in build order
1. **Measure first (W142).** Per-stage timing ledger that heartbeats can never evict, plus `stage:timing` report. Every later saving is claimed against measured numbers, not estimates.
2. **Identity/taxonomy on every new path** (audit #1): W139/W141 semantics carried through all pool/recovery branches.
3. **Pool-first cutover** (audit #2): W106-W109 then W110-B, with the audit's episode-only hash/transfer handoff (disk-budgeted, evicted after last consumer; never a durable library) and separate search vs transfer timing.
4. **S14/S15 dedupe** (audit #3): one preview per content+transform; S15 consumes only needed exact-use work.
5. **S25 render/concat checkpoints + hash-bound S24 audit receipts** (audit #4).
6. **Early audio branch** (audit #5): S19/S20 run beside S12-S18 from an immutable early-audio basis; reconcile after S18.
7. **Retry locality** (audit #6): S06 per-input step reuse across retry causes; S09 chunk checkpoints.
8. **Composite startup** (audit #7): S01-S04 (+S07 binding) as one transaction with per-stage receipts; S08 lease next to acquisition.
9. **Owned-library review automation; empty S11 folds into S10** (audit #8).
10. **Post-concat overlap of S27 review and S28 technical/encode; upload-master cache by final+profile hash** (audit #9); **last-consumer eviction + restartable S30** (audit #10).

## Director additions (not in the audit)
- **Cross-episode pipelining.** The biggest throughput gain across episodes: the next episode's S01-S09 (script research, Opus authoring, media plan) runs while the current episode is in S12-S30. S05-S06 alone is ~30 min per episode. Needs per-episode journals/leases (supervisor already keys jobs by episode) and a shared spend/resource scheduler. Build after the audio branch proves the branch scheduler.
- **Release pipeline speed (W145, 2026-09-28):** preship and ENG-rel share source-isolated canonical results through Git's common directory; preship now runs the offline all suite, and release reuses only exact candidate-tree + test-input identities. Stress stays uncached. Supplied baseline timings: affected validation ~26 min, critical ~11 min, all ~6.5 min. Expected end-to-end saving is about 37 min per release from eliminating repeated affected and critical execution; all-suite time moves earlier into preship and is approximately neutral. A full release timing was not run in this lane.
- **Undefined-identifier guard (W144):** scope-aware parse check in preship/critical.

## Rules
- Video 1 finishes on the frozen legacy flow. New workflow versions are episode-pinned and apply to new jobs only.
- Stage ids S01-S30 remain as receipts/steps; merging dispatch never deletes evidence.
- Every change: measured before/after via W142, test, ledger row, and docs in the same commit.
