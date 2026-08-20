# Wassup Doc Production Execution Blueprint

This is the agent-neutral human runbook for the current Phase 3.4 production engine. The machine-readable authority is `production/EXECUTION_MAP.json`. If this document and the execution map disagree, the execution map wins and this document must be corrected.

## 1. Source-of-truth order

On every start, resume, crash recovery, or agent switch:

1. Open `CONTINUE_HERE.md`.
2. Read `AGENTS.md`.
3. Read `CLAUDE.md` for the active project's/channel's approved deltas.
4. Read the current schema-v3 override at the top of `PRODUCTION_MASTER.md`.
5. Read this blueprint and `production/EXECUTION_MAP.json`.
6. Read `PIPELINE_STATE.md` for committed episode truth.
7. Read `build/STAGE_STATUS.md` for the latest atomic stage boundary when present.
8. Run `npm.cmd run resume`.
9. Refresh the calculated cursor with `node build/tools/refresh_episode_cursor.mjs EP###` when an episode is active.
10. Read `build/episode_cursor.json` and every file in `contextFiles.requiredNow`.

Precedence is: executable gate/schema > `production/EXECUTION_MAP.json` > current master override > this blueprint > older prose. A conflict is an engine/documentation defect, not a choice left to the agent.

## 2. Normal production contract

Normal production is persistent and zero-touch under an approved engine.

```powershell
npm.cmd run autopilot -- --watch
```

The persistent supervisor owns normal job claim/intake, configured production mode, production preflight, stage dispatch, bounded recovery, guarded S25 assembly, QA routing, S28-S30 delivery completion, and non-destructive project close. `--once` and `--dry-run` are engineering/diagnostic modes.

Manual mode, preflight, individual stage commands, `run:episode`, and destructive reset tools remain canonical diagnostics/maintenance routes. They are not the normal per-episode operator workflow.

### Universal rules

- Set `PRODUCTION_AGENT` to the real acting agent for production tooling.
- Never impersonate `user` from an agent process.
- Use episode IDs in canonical `EP###` form.
- Do not duplicate a stage with a fresh heartbeat.
- A stale heartbeat is not permission to restart from zero; resume the smallest idempotent unit whose input identity still matches.
- Every production package route runs through `stage_runner.mjs` and its capability context.
- Producer and independent reviewer stage identities must differ where the map requires independence.
- Runtime state is derived from evidence; never hand-edit the job, cursor, stage journal, lease, candidate batch, review attestation, or preflight stamp to advance a stage.
- Gate integrity is change control. An approved unchanged engine must not need gate reapproval merely because the episode, topic, channel, language, media set, or profile changed.
- During an explicitly delegated build, a genuinely changed protected baseline may be re-pinned only through the canonical delegated route with `actor=agent`, `authority=delegated-by-user`, and the real delegation ID. Delegation must not survive normal/final production.
- A gate or validator failure is repaired at its producing source; validators are never weakened to make existing output pass.
- Provider cooldown/failure blocks only the dependent work. Run unrelated ready work immediately; preserve the blocked chain and its exact `nextEligibleAt`/typed handoff rather than globally sleeping.

## 3. Complete-episode media and recovery contract

Sourcing is sized from the complete narration timeline before acquisition:

1. The media plan covers the narration from `0.000` to its exact duration with zero primary-visual gaps or overlaps.
2. Every allocation carries the complete interval, media class/type, narrative context, `mustShow`, `mustAvoid`, evidence intent, search passes, and locked still treatment where relevant.
3. The cursor exposes the acquisition budget, including visual-primary duration, required video duration plus handle reserve, allocation counts, gaps/overlaps, and comparison target.
4. A partial provider batch is resumable progress, never a usable final candidate batch.
5. One clip may not be silently looped to satisfy a longer allocation.
6. Storyboarding remains locked until the media census proves complete current primary coverage.

### Autonomous segment-level coverage recovery

When review exposes an undersupplied or invalid allocation, recover only the affected scope:

1. Calculate the exact deficit/failure for the named allocation.
2. Prefer already-reviewed valid alternatives from the current immutable pool.
3. Complete any missing required provider/pass coverage before declaring a resource exhausted.
4. If a single truthful asset cannot cover the interval without looping/overlong still hold, split only at semantically valid transcript cues.
5. Choose the first truthful replacement class appropriate to the claim:
   - evidence/factual proof -> source document, verified evidence still/label/detail, or lawful credited excerpt;
   - consumer/context -> reviewed contextual video, then treated contextual still;
   - mechanism/process/comparison/list/ranking/verdict -> designed motion-graphics scene when the claim is representable without fabricating evidence;
   - historical fact -> archival document/photo/map, then disclosed reconstruction where policy allows;
   - atmosphere/transition -> reviewed contextual media;
   - generated media -> last and only after an explicit terminal-attested eligible residual.
6. Preserve timeline, narrative context, `mustShow`, `mustAvoid`, and evidence intent.
7. Record replacement lineage (`replacesAllocationId`, changed type/class, deficit, exhaustion evidence, rationale, new boundaries).
8. Re-run only changed sourcing/review/materialization keys. Unaffected valid evidence remains valid.
9. Never stretch a static still beyond the active profile's maximum treatment interval.
10. Do not fabricate evidence to make the census or review pass.

### Domain/channel portability boundary

The universal engine resolves domain behavior through approved runtime profile/context rather than protected source edits.

- `build/intelligence/channel_profile.json` may declare `domain_strategy` and `niche_id`.
- `build/config/domain_strategies.json` resolves that declaration.
- An explicit unknown strategy fails closed.
- `generic` is the channel-neutral route.
- `grocery-label-investigation` is the current Grocery Verdict compatibility strategy.
- Historical Grocery filenames in the active canary lineage are compatibility identifiers only; they do not make Grocery semantics universal.
- The S06 research chain must dispatch through the resolved strategy. The generic path must never receive Grocery-specific USDA/openFDA implementation configuration.
- A new episode changes episode inputs; a new channel changes approved profile/context; a new niche uses a registered adapter/strategy. None of those should require editing universal engine code.

## 4. Deterministic episode state machine

The machine map owns exact scripts, evidence, owners, transitions, and conditional branches. This table is a human summary only.

| Stage | Responsibility | Pass boundary / recovery rule |
| --- | --- | --- |
| S01 | Resume arbitration | Determine the first incomplete/current stage from durable evidence; never duplicate a fresh owner. |
| S02 | Production mode | Current episode/mode binding exists and gate baseline verifies. Normal persistent production establishes configured mode; manual `mode` is diagnostic/maintenance. |
| S03 | Production preflight | Local dependencies, doctrine, architecture, credentials/capabilities and gate integrity pass. |
| S04 | Intake | Final narration and script are staged with current hashes and episode binding. |
| S05 | Transcription | AssemblyAI-shaped transcript evidence exists and matches current narration. Reuse unchanged current evidence; no silent engine substitution. |
| S06 | Script and evidence | **S06 research chain** resolves the current domain strategy, authors/searches evidence without fabrication, binds beats/sources/pronunciations, then validates the script package. Current Grocery filenames are compatibility aliases, not universal semantics. |
| S07 | Session briefing | Current provider, asset, skill, policy and lesson inventory is acknowledged from real files. |
| S08 | Media provider preflight | Required live provider capabilities pass with freshness/TTL semantics. Do not reprobe unchanged healthy routes unnecessarily. |
| S09 | Media plan | Validated schema-v3 complete-duration plan with truthful evidence/search intent. |
| S10 | Owned-library inventory | Current compatible durable library is hash-inventoried. |
| S11 | Independent owned-library review | Separate-run current plan/inventory attestation proves picks or local misses. |
| S12 | Candidate acquisition | Immutable complete candidate batch; `candidate_checkpoint.json` preserves byte-identical completed work after interruption while remaining non-usable until a full current batch is published. |
| S13 | Global shortlist/assignment | Reuse-aware globally feasible shortlist from current candidate identity graph; minimal genuine comparisons. |
| S14 | Review artifact materialization | Only changed/missing current candidates produce previews/strips/waveforms; current batch identity is preserved. |
| S15 | Independent media review | Actual media is reviewed independently; only a globally valid final assignment unlocks S16. Recovery is typed, bounded, and never falls through to unbounded generic widening. |
| S16 | Apply final selections | Only current `FINAL_SELECTED`/attested assets are materialized and registered. Provisional selections are not applicable. |
| S17 | Generated residuals (conditional) | Only explicitly terminal-attested generation-eligible residuals may be generated, registered and independently reviewed. Evidence-bearing factual gaps remain fail-closed/source work. |
| S18 | Media census | Deterministic current hash-bound gap-free primary coverage. |
| S19 | Music | Outer supervisor authors/validates plan; candidates and independent review/apply are provenance-bound. Owned/silence paths do not open paid generation unnecessarily. |
| S20 | SFX | Sparse intentional cue plan; generated cues only when needed, independently reviewed and exact-timed. Zero generated cues is a valid normal path. |
| S21 | Storyboard convergence | Prepare scaffold -> authored revision -> independent review. Lock after the first clean review; a failed review requires a finding-resolving revision, with 1-3 reviewed revisions maximum. **S21 owns cycle-finalization lock only; canonical storyboard lock, compile, geometry, render-input, serialization, and timestamp verification remain S22-only.** Cycle finalization writes only `build/storyboard_cycle_lock.json`. |
| S22 | Deterministic aggregate bridge | Locked storyboard -> compile -> media geometry -> `render_input.json` -> compatibility `data.mjs` -> verification. No creative invention inside the bridge and no hand-edit of `data.mjs`. |
| S23 | Composition generation | Generate composition/render plan from the verified S22 package. Renderer executes resolved decisions; it does not invent strategy. |
| S24 | Slice + structural audit | Canonical episode slice and full structural/sequence/text/layout/media audit pass. Fix producer, not audit. |
| S25 | Autonomous guarded assembly | Outer/persistent supervisor owned. Only the canonical `run:episode` wrapper may assemble/render/concat and write the current hash-bound run summary/identity. It is not a normal user handoff. |
| S26 | Deterministic run-summary routing | Route only the current S25 result: semantic QA -> S27; named producer failure -> repair producer then S25; current final pass -> S28. Never retry unchanged failure. |
| S27 | Independent semantic/visual QA | Current rendered frames are independently reviewed against bound storyboard intent; deterministic verifier requires complete current coverage and zero fails. Repairs invalidate only affected dependents and return through S25. |
| S28 | Delivery verification | Bind current final MP4, ffprobe/media evidence, semantic/visual QA, audio/meta evidence, run identity and execution-map hash. Filename existence alone is never completion. |
| S29 | Delivery finalization | Write current delivery completion from S28 evidence; does not emulate destructive user acceptance. |
| S30 | Non-destructive project close | Record complete retained-evidence handoff and revoke any active build delegation. Reset/deletion remains separate optional user maintenance. |

## 5. Item-level checkpoints

Long work must survive process/agent changes:

| Work | Durable progress identity |
| --- | --- |
| Whole episode | `build/episode_cursor.json` plus stage journal/heartbeat and execution-map hash |
| Candidate acquisition | `assets/history/_review/candidate_checkpoint.json` plus current candidate progress/plan/item identity; interrupted checkpoints are non-usable until a full immutable batch is published |
| S14 artifacts | current candidate batch/review-evidence hash plus intact artifact bytes |
| S15 review | allocation + candidate/shortlist/review contract + reviewer/model/artifact identity |
| Apply | manifest record and selected content hash per allocation |
| Storyboard | revision/reviewer findings, census hash and lock hash |
| Render/assembly | per-chapter render/provenance plus current `RUN_SUMMARY.md` and `run_summary_identity.json` |

Atomic final artifacts replace progress only when complete.

## 6. S15 bounded recovery invariant

S15 is intentionally stricter than ordinary retry logic because review work is expensive and previously became an engineering loop.

- `PROVISIONAL_SELECTED` and `FINAL_SELECTED` are distinct.
- Provider transport/cooldown is not semantic failure.
- Coverage deficit, semantic gap, action-window gap, assignment conflict, rights failure, and ledger/cache state remain separate typed causes.
- Current explicit recovery manifest outranks stale historical markers.
- Sparse producer output must remain a subset of its authorized input frontier.
- Assignment conflicts first receive deterministic global conflict-core analysis; do not buy pair-by-pair review indefinitely if each judgment merely moves the bottleneck.
- Reviewed alternatives -> solver-only reassignment.
- Materialized unreviewed alternatives -> review only the minimum relieving set.
- Current candidates needing artifacts -> exact materialization only.
- Only a proven absent resource class may open exact sparse acquisition.
- Action-required video remains a temporal/window problem; do not collapse it into generic semantic widening.
- When bounded recovery lineage has no explicit next frontier, the result is reconcile-or-stop. It must never silently fall through to ordinary adaptive widening.

## 7. Recovery decision tree

1. Fresh heartbeat + live process -> do not duplicate; observe bounded progress.
2. Fresh heartbeat + no owning process -> allow one heartbeat reconciliation, then classify interrupted.
3. Stale heartbeat + live process + advancing checkpoint -> keep it.
4. Stale heartbeat + live process + no productive progress -> terminate only after proving the owner is stale/hung, then resume the exact unit.
5. Stale heartbeat + no process -> canonical reconciliation/resume.
6. Matching input/item identity -> reuse completed work.
7. Changed identity -> invalidate only dependent work.
8. Provider throttle/cooldown -> defer that dependency and keep unrelated ready work running.
9. Hard provider/credential failure -> persist diagnostics; stop only if the route is required and no qualified alternative is legally configured.
10. Gate/validator failure -> repair the producing artifact/engine; never weaken the gate.
11. Repeated identical failure without new evidence -> circuit/typed stop; no unchanged retry loop.

## 8. New-episode and cross-project isolation

Normal jobs enter through the production inbox/persistent supervisor. Episode identity is never inherited from filenames or an old final.

- New episode-specific inputs/state must bind to the new episode ID and current profile/context.
- The cursor is atomically replaced and bound to execution-map/input hashes.
- Provider caches, qualified provider capability state and reviewed shared library evidence may persist when their identity contracts still match.
- Media plan, candidate progress/batch, shortlist, selections, attestations, storyboard, chapters, run summary, delivery evidence and acceptance/reset tokens are episode-scoped.
- Stale artifacts cannot satisfy a new episode gate by renaming/copying them.
- A new project/channel may reuse the universal engine only through its approved profiles/config/adapters and separate project runtime state.

## 9. What V1 completion means

A green offline fixture is necessary but not sufficient. The readiness registry remains authoritative:

1. integrate the reviewed engine release on the real production workstation;
2. complete a real current-engine episode through S30 without manufactured state;
3. complete the repeatability proof required by `build/audit/production_readiness_registry.json` across multiple episodes/contexts with zero normal source/state surgery, unbounded retry, or false completion;
4. only then label the full engine `PRODUCTION_PROVEN`.

Post-V1 optimization and hardware/adoption-gated architecture remain governed by `AFTER_AUTONOMY_V1.md` and `MIGRATION_ROADMAP.md`; do not reopen them merely because V1 integration is occurring.
