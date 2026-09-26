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

The persistent supervisor owns normal job claim/intake, configured production mode, production preflight, phase dispatch, bounded recovery, guarded assembly, QA routing, delivery completion, and non-destructive project close. `--once` and `--dry-run` are engineering/diagnostic modes.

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
- Every non-generic strategy is explicit, registered, and isolated behind the strategy boundary.
- The S06 research chain dispatches through the resolved strategy. The generic path never receives another strategy's source implementation configuration. Open factual queries receive one bounded live web-research pass; a deterministic quote/source verifier merges only directly supported claims into the configured episode ledger. Unresolved claims remain attached to their unmatched factual sentences and stop S06 as `unresolved-evidence` until a bound input changes.
- A new episode changes episode inputs; a new channel changes approved profile/context; a new niche uses a registered adapter/strategy. None of those should require editing universal engine code.

## 4. Deterministic episode state machine

The ten rows below are the supervision boundaries. Within each phase the supervisor executes ordered S01–S30 steps back-to-back; every step keeps its existing command, evidence, journal identity, fingerprint, and recovery/work-order contract. The exact workflow and prerequisites remain in `production/EXECUTION_MAP.json`.

| Phase | Ordered steps | Phase work and closing checks | Failure and resume rule | Next phase |
| --- | --- | --- | --- | --- |
| P1 Setup | S01–S04 | Existing supervisor startup routine: resume arbitration, configured mode, preflight, and episode intake. | Startup artifacts and input bindings remain hash-bound; fix the owning startup step. | P2 |
| P2 Transcript | S05 | Canonical `transcribe` route; current word-level transcript must match narration. | Bounded remote retry; no silent engine substitution. | P3 |
| P3 Script + evidence | S06 | Run the existing declared research and script workflow, then `script:validate`. | Keep the S06 workflow, artifact contract, evidence, and work-order IDs unchanged; reopen authorship only when its inputs or outputs drift. | P4 |
| P4 Media plan | S07–S09 | S07 writes its non-blocking briefing record; S08 uses the existing W82 capability-lease provider check; S09 authors and validates the schema-v3 plan. | Briefing, capability, and plan steps still run and fail closed; provider cooldown remains typed. | P5 |
| P5 Sourcing | S10–S14 | In order: owned-library inventory and independent review, candidate acquisition, shortlist/assignment, then preview/contact-strip/waveform materialization. | Reuse matching candidate/item checkpoints and S14 artifact hashes; incomplete candidate batches stay unusable. | P6 |
| P6 Media review + selection | S15–S18 | Bounded independent review, final selection, conditional eligible generation/review, then S18 coverage census as the closing validator. | Keep all typed S15 recovery, assignment, rights, reviewer separation, and current-evidence gates. | P7 |
| P7 Audio | S19–S20 | Music and SFX plan/apply/review workflows. | Preserve provenance, timing, reviewer separation, zero-generation paths, and typed provider defers. | P8 |
| P8 Storyboard | S21–S22 | Bounded storyboard cycle followed by S22 lock/compile/geometry/render-input bridge. | Lock only on clean independent review; run the deterministic bridge and never hand-edit `data.mjs`. | P9 |
| P9 Build + render | S23–S26 | Composition generation, slice and structural audit, guarded assembly, then hash-bound run-summary routing as the closing record. | Assembly stays guarded; repair named producers and do not retry unchanged failures. | P10 |
| P10 QA + delivery | S27–S30 | Semantic/visual QA, delivery verification, delivery finalization, and non-destructive project close. | Require current complete QA and actual final-MP4 verification; close without reset or deletion. | Complete |

The absorbed stage-step actions and evidence remain specified below for audit and recovery. A row crossing phases marks a supervisor boundary; it does not merge or rename the step identity.

| Step ID | Stage and owner | Required input | Exact action | Evidence/pass condition | Failure and resume rule | Next step/phase |
| --- | --- | --- | --- | --- | --- | --- |
| S01 | Resume arbitration; persistent control-plane | durable pipeline state | `npm.cmd run resume` | first incomplete/current step is derived without duplicating a fresh owner | reconcile stale ownership and resume the smallest still-valid unit | S02 |
| S02 | Production mode; persistent supervisor | S01 | normal supervisor establishes configured mode; diagnostic route remains `npm.cmd run mode` | current episode/mode binding and gate baseline verify | repair real mode/gate defect; never manufacture state | S03 |
| S03 | Production preflight; persistent supervisor | S02 | `npm.cmd run preflight` | dependencies, doctrine, architecture, credentials/capabilities and gate integrity pass | repair first failing producer/configuration and rerun | S04 |
| S04 | Intake; persistent supervisor | S03 | `npm.cmd run prepare:episode -- EP### ...` | narration/script inputs are staged and hash-bound to the episode | correct source/input binding only | P1 complete; P2 |
| S05 | Transcription; persistent supervisor | S04 | canonical `transcribe` route | current word-level transcript matches narration | bounded remote retry; no silent engine substitution | S06 |
| S06 | Script and evidence; declared authoring workflow | S05 | query unmatched facts against configured verified research, build query plan, retrieve up to three primary/official sources per open query with live search, quote-check and merge the candidate delta into the configured episode ledgers, author narration/beats/sources/pronunciations/YouTube draft, bind input/output hashes, then `script:validate` | script paragraphs and spoken narration match; visual intent is separate; only directly supported verified claims bind to beat/source; unresolved claims remain in `unmatchedFactualSentences` and fail as `unresolved-evidence` | resume only after evidence/query/profile inputs change; transport failures use typed provider defer; validate current bound artifacts only | P3 complete; P4 |
| S07 | Session briefing; persistent supervisor | S06 | `briefing`; its durable briefing acknowledgement is a non-blocking record | briefing step remains current and hash/evidence behavior unchanged | refresh stale inputs; failure still stops P4 | S08 |
| S08 | Media provider preflight; persistent supervisor | S07 | run `media:preflight:s08` through the existing W82 provider capability lease | required provider capability is fresh under the lease's identity and TTL | defer only unavailable dependency; do not reprobe healthy routes | S09 |
| S09 | Media plan; persistent supervisor | S08 | Opus authors per-beat media intent; Luna/deterministic code binds and validates the schema-v3 plan | complete-duration, gap-free plan with truthful evidence/search intent | typed intent conflicts return to Opus; fix plan producer, not validator | P4 complete; P5 |
| S10 | Owned-library inventory; persistent supervisor | S09 | `media:library` | compatible durable library is hash-inventoried | repair roots/config only | S11 |
| S11 | Independent owned-library review; persistent supervisor reviewer split | S10 | `media:library-review` | separate-run current attestation proves picks or local misses | re-review only affected allocations | S12 |
| S12 | Candidate acquisition; persistent supervisor | S11 and fresh S08 | `history:candidates` | immutable complete candidate batch is published; partial checkpoint remains non-usable | resume `candidate_checkpoint.json`/progress by matching identity; never restart valid completed work | S13 |
| S13 | Global shortlist/assignment; deterministic producer | S12 | `media:shortlist` | reuse-aware globally feasible shortlist is bound to the immutable batch | fix only implicated candidate/assignment scope | S14 |
| S14 | Review artifacts; persistent supervisor | S13 shortlist | `history:strips` materializes current previews/contact strips/waveforms | all changed/missing review artifacts are current and batch-bound | rerun only changed/missing artifact keys | P5 complete; P6 |
| S15 | Independent media review; independent reviewer | S14 Review artifacts | inspect actual media, draft exact verdicts, then verify with `history:review` | globally valid final assignment, current attestation, typed residual taxonomy | bounded typed recovery only; no fallthrough to unbounded adaptive widening | S16 |
| S16 | Apply selections; persistent supervisor | S15 final attested assignment | `history:apply` | only current `FINAL_SELECTED` assets are materialized/registered with provenance | fix exact failed pick/source; do not apply provisional selections | S17 |
| S17 | Generated residuals; conditional producer/reviewer branch | S16 plus terminal-attested eligible misses | author residual plan, generate/register as needed, independently verify with `media:generated-review` | only generation-eligible terminal residuals pass; factual/evidence gaps remain fail-closed | regenerate/review only failed eligible residual | S18 |
| S18 | Media census; deterministic validator | S16 and S17 if needed | `media:census` closes P6 | current hash-bound primary coverage is complete and gap-free | repair only uncovered/stale allocations | P6 complete; P7 |
| S19 | Music; Opus creative author with Luna/deterministic implementation and separate reviewer | S18 census | Opus authors plan decisions; validate, generate or reuse candidates as required, independently review, then `music:apply` | provenance-bound music selection; owned/silence path may require no paid generation | typed provider defer; never fall back to Luna for the creative plan | S20 |
| S20 | SFX; Opus plan author with Luna/deterministic implementation and separate reviewer | S18 census | Opus authors sparse cue plan; generate only when evidence requires it; independently verify with `sfx:review` | intentional attested cues only; zero generated cues is valid | typed provider defer; never fall back to Luna for the creative plan | P8 |
| S21 | Storyboard revision/final creative cycle; Opus authors intent, Luna/deterministic code binds census-exact beats, fresh Opus session independently reviews | S18, S19, S20 | scaffold -> intent -> deterministic exact-beat binding -> independent review via `storyboard:cycle`; lock after first clean review, maximum three reviewed revisions | census candidate/timing identity is immutable; unbindable intent becomes a typed conflict; S21 owns cycle-finalization lock only; canonical storyboard lock, compile, geometry, render-input, serialization, and timestamp verification remain S22-only. Cycle finalization writes only `build/storyboard_cycle_lock.json` | revise named findings only; never force an extra revision after a clean review | S22 |
| S22 | Aggregate storyboard lock/compile/render-input bridge; deterministic aggregate stage | S21 clean cycle | `storyboard:bridge` closes P8 | canonical storyboard lock/compile, geometry, render input, serialization and timestamp verification are current | fix owning storyboard/transcript/media input; never hand-edit `data.mjs` | P8 complete; P9 |
| S23 | Composition generation; outer-supervisor guarded producer | S22 verified bridge | `gen` | verified package produces current composition/render plan | fix generator or owning upstream bridge | S24 |
| S24 | Slice and structural audit; outer-supervisor | S23 generated package | slice canonical episode, then run `audit` | structural/sequence/text/layout/media audit passes | fix producing artifact, then rerun affected generation/slice/audit | S25 |
| S25 | Autonomous guarded assembly; outer-supervisor | S24 audited package | canonical `run:episode` wrapper assembles/renders/concats | hash-bound `RUN_SUMMARY.md` and run identity are current | bare render/concat or unchanged failed retry remains refused | S26 |
| S26 | Run-summary routing; deterministic control-plane | S25 current run summary and identity | `run-summary:route` closes P9 | Run-summary routing classifies only the current S25 result | semantic evidence -> S27; producer failure -> repair then S25; fresh final pass -> S28; never retry unchanged | P9 complete; P10 |
| S27 | Semantic frame QA; Gemini frame reviewer plus Opus creative accept/reject | S26 rendered result and bound intents | `audit:semantic` Gemini inspection of current frames; Opus makes a separately hash-bound creative verdict; deterministic verifier gates S25 | current-sheet coverage is complete with zero FAILs and current creative acceptance | reject blocks delivery; repair source and return through guarded S25 assembly | S25 |
| S28 | Delivery verification; deterministic control-plane | S26 fresh-final-pass | `delivery:verify` | Delivery verification binds final MP4, media/ffprobe, semantic/visual QA, audio/meta, run identity and execution-map hash | no filename-only or stale-final completion claim | S29 |
| S29 | Delivery finalization; deterministic control-plane | S28 verified delivery | `delivery:finalize` | Delivery finalization writes current `delivery_complete.json` from S28 evidence only | does not emulate destructive user acceptance | S30 |
| S30 | Project close; deterministic control-plane, non-destructive | S29 completion | `project:close` closes P10 | Project close records retained-evidence completion and revokes active build delegation | no reset or deletion; destructive maintenance remains separate | Complete |

P7 concurrency is recorded as a future Video 1 follow-up. Music and SFX plan authoring ultimately need only the S06 script/beats, transcript, and S09 media plan; they may start alongside P5–P6 after P4. Current plan workflows also consume the S18 census and, for SFX, the S15 review attestation; decoupling those inputs is a required part of the follow-up. The execution map records this opportunity only; the supervisor remains sequential until a separate implementation is authorized.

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

All entry points share `build/tools/lib/episode_arbitration.mjs`: a unique active job is primary and any present reservation or non-terminal cursor must agree; without an active job, a unique live reservation is primary, then a non-terminal cursor. Completed reservations/cursors are not current authority. An explicit episode ID is only a selector and must match the current authority. Retired, ambiguous, or conflicting episodes fail closed. With no active job, live reservation, or current cursor authority, the engine reports idle; `production_mode.json`, environment values, and filenames cannot infer an episode. Inbox jobs with an explicit episode may be claimed only when that ID has no conflicting authority. Episode-less intake stays unassigned and creates no reservation until manifest validation succeeds; a stale cursor or other current authority blocks that intake.

Startup maintenance, production preflight, and channel-doctor results use capability leases under `build/runtime/maintenance/`. Their SHA-256 dependency fingerprint binds the live engine tree, relevant channel configs, credential names (never values), skill/tool versions, disk budget band, and route-specific inputs. The configured `capabilityTtlSeconds` is the maximum lease age. A changed fingerprint or expired lease triggers the check again; an unreadable, unsafe, mismatched-result, or malformed lease fails closed. Media provider probes share one `provider-<id>` lease across S08/S12/S14. Successful probes live for `providerHealthTtlSeconds`; typed rate-limit/quota/transport defers retain their exact eligibility time, subject to the bounded retry policy and supervisor circuit. Hard credential/contract failures are never cached as health.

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
