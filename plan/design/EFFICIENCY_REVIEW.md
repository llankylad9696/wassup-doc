# Efficiency review — W127

Reviewed 2026-09-27 at `35fb540fab0a25190be3efd263327c37c9fe33a5`. Review only; no production, provider, release, gate, or source changes were performed.

**Decision: the system is not yet using wall clock efficiently. Fix repeated validation and broad invalidation first, then implement real cross-phase concurrency. Keep the evidence gates; reduce the work needed to satisfy them.** Thirty checkpoint IDs are not the main problem. Serial work, repeated expensive fixtures, and repair/release cycles are.

The work order's live director authorization supersedes older authority/attestation and strict-JSON lane rules. The packet revision matches this checkout. Its W127 order is dispatched; the engine cursor is idle, with no required-now context files. Existing packet/order modifications were left untouched. No lane was redispatched.

## 1. Evidence and limits

Sources inspected: `production/EXECUTION_MAP.json`, the production blueprint, `build/tools/**`, release/affected-test runners and policies, `plan/tools/ship_release.sh`, `plan/tools/preship_check.sh`, `plan/OVERNIGHT_20260926.md`, and committed release evidence. `.tmp/evidence` is absent in this worktree. Consequently, this review does not claim measured Video 1 stage runtimes, a completed real episode, or an observed end-to-end episode speedup.

Three kinds of numbers below are kept separate:

- **Measured:** `durationMs` in committed release records. The latest ten records span 2026-09-27 10:06–16:56 UTC. Critical: 47–152 seconds, median 69; all: 261–545 seconds, median 396; stress when required: 119–416 seconds, median 162, six observations.
- **Logged:** the overnight state log reports a 15 → 9.6 minute release after parallel affected tests, a preship failure caught in 33 seconds, and roughly ten minutes for repeated S06 query/research/author work. These are operator observations, not instrumented per-stage distributions (`plan/OVERNIGHT_20260926.md:67`, `:69`, `:72`, `:104`).
- **Estimated:** future savings, conditioned on the dependencies and workload stated below. A clean episode has no S06-retry saving; a silence-only audio path has little audio-overlap saving. Do not add overlapping release estimates.

### Recent measured release bottlenecks

| Release prefix; source commit | Affected tests | Critical | All | Stress | Protected suites alone |
| --- | ---: | ---: | ---: | ---: | ---: |
| `aec3344f8181`; `77db9e04` | 128 | 72.2 s | 440.2 s | 163.7 s | 11.27 min |
| `fc0dd736511f`; `2c0abd75` | 1 | 76.5 s | 403.3 s | Not required | 8.00 min |
| `0022a27e94e2`; `f89aad4f` | 25 | 73.0 s | 391.3 s | 159.9 s | 10.40 min |

These totals exclude preship, affected-test execution, comparison reruns, sync and adoption. Evidence is under `build/releases/<full-hash>.json`; for `0022a27e94e2…`, suite timings are at lines 500–501, 1421–1422 and 1676–1677. The one-change/one-affected-test `fc0dd736511f…` release still spent eight minutes in protected suites.

In `0022a27e94e2…`, the full-suite tail lists:

- `engine/tests/test_pipeline_e2e_fixture.mjs`: 160.06 s.
- `build/tools/test_engine_release_train.mjs`: 156.12 s.
- `build/tools/test_treatment_fixture_render.mjs`: 74.76 s.

Their sum is 390.94 seconds against 391.32 seconds for the whole full suite. All three occupy one serial lane. That is the current limiting path, despite the other tests running in parallel. In `fc0dd736511f…`, the same sum is 402.80 seconds against 403.31 seconds.

`HARDENING_SUMMARY.totalSeconds` is the **sum of child durations**, not elapsed wall clock (`verify_project_hardening.mjs:257`). For example, the latest full suite reports 1,144.90 aggregate child-seconds but took 391.32 seconds. Do not use the former as release latency. Affected-test result rows lack individual duration fields, and the committed release record does not retain the complete release-start timeline; exact attribution of every minute is unavailable here.

## 2. Stages: consolidate execution, preserve meaningful boundaries

| Steps | Finding and decision | Required evidence retained |
| --- | --- | --- |
| S01–S04 | Setup is already executed as a phase by `autopilot_supervisor.mjs:6811–6861`. Do not sell another four-to-one rename as a major optimization. Share parsed policy/config and fingerprint work within one invocation where profiling supports it. | Mode, preflight, intake, ownership and input binding remain separate durable facts. |
| S07 + S09 | S07 is deterministic context/creative-contract preparation plus acknowledgement, not a separate human review (`briefing.mjs:2–4`, `:56`). Fold its executable work into an S09 preparation unit, leaving its checkpoint available for recovery. Run provider health preparation beside creative planning where inputs allow. | Current creative contract and acknowledgement must exist before the author consumes them. |
| S08, S12, S14 health checks | Health checking is necessary, but repeated broad **network probes** are unnecessary when the exact provider health lease is still valid. Existing code already reuses stamps, has a four-hour acquisition TTL and probes providers concurrently (`preflight_media_sources.mjs:85–108`, `:282`, `:330–337`). Optimize separation of provider health identity from plan coverage binding; do not remove freshness checks or claim there is no cache. | Fresh provider/credential/contract health; independently recomputed current-plan coverage. Acquisition-refresh still refreshes when required. |
| S10–S11 | Inventory and independent review are different operations. Keep both for compatible owned files. If the inventory proves zero compatible candidates, use the existing typed empty/miss path without buying meaningless media reviews. A paid call to review an empty set would be bloat; its occurrence on Video 1 is not evidenced here. | Inventory hashes, role exclusions and truthful local-miss attestation. `verify_library_review.mjs:47–63` already distinguishes deterministic exclusions from reviewed rejections. |
| S12–S14 | Acquisition, shortlist and materialization are necessary, but the global batch barriers are mergeable execution boundaries. Pipeline immutable completed allocation shards: shortlist/materialize a shard while later queries run. Retain final batch publication before global S15 assignment. | Complete current `candidates.json`; incomplete acquisition checkpoints never become final candidates. Preserve comparison/search obligations and declared frontier. |
| S15–S18 | Keep the independent review → final assignment → conditional generation → coverage census boundaries. These are not duplicates. Fast-path proven no-op S17 cases and compute census during final application where practical, with an explicit join when generation is needed. | Independent current review, rights, exact final assignment, generation eligibility, and gap-free census. No provisional apply or generation replacing evidence-bearing sources. |
| S19–S20 | The unnecessary restriction is their late scheduling. Their production dependencies currently block them behind S18; S20's author also reads music and selected-media review evidence. Split preparation from final binding, as described below. | Exact cue timing, reviewed bytes, music/SFX compatibility and event truthfulness. |
| S21–S22 | Keep creative convergence separate from deterministic compilation. S22 already aggregates lock/compile/geometry/render-input work; do not split it into more dispatch stages. | First clean independent review locks S21; S22 proves current geometry and serialization. |
| S23–S27 | **Actual duplication:** S24 runs `audit_all.mjs`, then S25 `run_episode.mjs:319–326` slices, audits again and renders. S25 deliberately yields for semantic review, and re-entry starts at slice/audit/render again (`:328–336`). Existing slice/render reuse reduces repeat work; repeated strict audits still need a current-artifact reuse path. | One current strict audit for the exact post-slice inputs, independent rendered-frame QA and deterministic result routing. Pre-slice and post-slice audits are not automatically equivalent. |
| S28–S30 | Combine delivery verification, finalization and non-destructive close into one resumable terminal transaction with three checkpoint records. Three separate scheduling turns add little value; verification versus completion are still distinct facts. | Verify actual final bytes, then commit completion, then close. Crash recovery must never report completion before verification or delete evidence. |

**Keep all 30 IDs for compatibility initially.** Collapse redundant process launches and dispatch turns within them. Renumbering the map, registry, journal and recovery contracts creates migration risk without a measured latency benefit. S05 transcription, S06 evidence, S15 independent review, S18 coverage and S27 actual-output review must remain substantive gates.

For S24/S25 specifically, introduce an immutable audit receipt covering chapter/slice bytes, render input, asset hashes, validator version, policy and standards. S25 validates that receipt under its existing assembly capability, rerunning only invalidated audits. Resume after the semantic-review yield from the earliest changed dependency. A filename, DONE marker, duration match, or prior successful exit is insufficient. Estimated saving: **1–3 minutes per affected assembly pass**, pending measurement; zero if those audits prove cheap or slicing legitimately changes the inputs. Do not count the already-avoided 8–10 minute forced re-slice mentioned in `run_episode.mjs:313–316` as a new saving.

## 3. Parallelism: implement dependencies instead of list order

The lower-level scheduler supports a bounded DAG, quotas, reservations and typed defers (`lib/worker_scheduler.mjs`). However, `workflowWorkOrderPlan()` assigns every workflow step the previous step as its dependency (`lib/work_orders.mjs:1386–1410`), and the supervisor iterates the workflow serially (`lib/autopilot_supervisor.mjs:6259`). Ten named phases do not create concurrency.

### First priority: audio beside visual sourcing

The execution map explicitly records P7-with-P5/P6 as **not implemented** (`EXECUTION_MAP.json:1587–1595`). S19 currently requires S18 and reads `media_census.json`; S20 reads that census, `review_attestation.json` and `music_plan.json` (`:925–1051`). Simply deleting `requires: S18` would be unsafe.

Implement this dependency structure:

```text
S06 script + verified evidence + timed transcript
                  |
              S09 frozen plan
                  |
        +---------+----------------------+---------------------+
        |                                |                     |
  S10–S18 visual media         music draft/validate/       SFX intent + owned
  acquisition and review       acquire/review              kit preparation
        |                                |                     |
        +--------- selected-media + music binding -------------+
                                         |
                         final event-SFX review / audio binding
                                         |
                                 S21 storyboard join
```

Narrative music mood, broad cue ranges and reusable owned/abstract SFX can be prepared from frozen script/plan inputs. Cues claiming a visible action, final shot synchronization, ducking and last-resort generated SFX wait for the relevant visual/music evidence. A changed selected shot invalidates only cues that reference it. Do not bind a provisional census into an approved final plan.

Use one episode coordinator with branch work orders and disjoint artifact ownership, not two competing supervisors or two writers to the cursor/job JSON. Extend atomic work-order updates and capability scopes; project concurrent branch state into the single cursor. Limit provider calls using the existing quotas and resource classes. Stop/defer one branch without idling eligible independent branches, and drain or checkpoint running children before release adoption.

Savings obey `visual + audio - max(visual, audio) = min(visual, audio)` for the independent portion, minus the final join. **Planning estimate: 5–20 minutes per episode with generated/reviewed audio and a longer visual sourcing path.** This is a workload assumption, not a measured Video 1 improvement; silence/owned-only episodes may save seconds.

### Other useful overlap

- **S08 health versus S09 authoring:** independent authentication/response-shape probes can start once provider configuration is known. Final coverage validation waits for the authored plan. Existing probe concurrency must be preserved. Estimate 0.5–2 minutes when uncached probes are the bottleneck.
- **S12 → S13 → S14 streaming:** produce immutable per-allocation objects and use a bounded materialization queue. Hash shared downloads once, deduplicate by source identity and obey provider limits. The existing acquisition query scheduler, preview reuse, review ledger and four-wide selection application already provide local parallelism (`fetch_history_media.mjs:916`, `:1348`, `:1952`); this proposal removes inter-stage batch waiting. Estimate 2–10 minutes only on large candidate batches; measure first.
- **Render-related work:** metadata/package preparation and independent chapter analysis can overlap renders when inputs are fixed. Chapter rendering is currently a serial loop (`render_chapter.mjs:317`). Do not assume concurrent GPU renders will be faster on this host. Benchmark one versus two against GPU memory, encoding throughput and the live episode; stop increasing concurrency when wall clock worsens.
- **Release validation versus production:** `ship_release.sh` already builds in an isolated checkout and stops the watcher only before sync. Preserve that behavior. Independent fixtures may run alongside provider-bound episode work, subject to one machine-wide CPU/GPU budget; separate pools each choosing eight workers do not constitute a shared budget.

## 4. Release cycle: why it takes 10–30 minutes

The effective sequence is:

```text
preship affected + critical + scanner set
  -> live candidate-engine supervisor probe
  -> engine:release affected set
  -> baseline classification for affected failures
  -> critical suite
  -> all suite
  -> conditional 5-round stress suite
  -> remaining failure classification / release evidence
  -> stop, sync, exact-hash adoption, restart
```

Evidence: `ship_release.sh:58–69`, `preship_check.sh:11–52`, `engine_release.mjs:318–327`. The array constructing critical and all suite results contains synchronous calls; it is serial. The release still enters protected suites after targeted failure classification, even when new failures will later block it.

All **37 critical tests are also in the latest all suite**. A changed critical test may execute in preship, release affected, critical and all, plus five stress rounds if it is a stress member. Repeated intentional race stress is useful; repeating the identical deterministic check through four orchestration layers is not. Preship logs cannot currently satisfy canonical release evidence, so the duplicate execution is required by the current implementation, not required in principle.

The former serial affected-tests bottleneck has already been fixed. The all suite also has a bounded pool and overlaps its serial lane with that pool (`verify_project_hardening.mjs:167–210`). Existing exact-tree release/tag reuse and adoption without rerunning suites are also implemented (`engine_release.mjs:303–306`, `ship_release.sh:52–54`, `build/tools/CLAUDE.md`). Preserve these gains.

Measured suites alone now cost roughly 8–11 minutes in the three recent examples. Preship adds logged 0.5–3 minutes. A broad affected set can rerun all three expensive fixtures: the 128-test `aec3344f8181…` affected list includes each one, before all runs them again. On slower loaded runs, release-train alone took 426–462 seconds. Serial stress has reached 416 seconds. Comparison reruns and discovering a new failure at the end add more lost time. These mechanisms explain the reported 10–30 minute range; no complete 30-minute trace is present here.

### A. One validation executor and a single test ledger

Replace preship's shell test runner and the separate release runners with one planned execution inventory. Prioritize affected/critical/scanner tests, then execute the remaining full-suite members. Derive logical `affected`, `critical` and `all` suite coverage from the same exact run records. Keep the same required test set and checks; do not obtain speed by silently deleting coverage.

Each result needs canonical path, test hash, dependency/config/fixture hashes, exact argv, harness version, Node/OS/dependency/tool identity, start/end/elapsed time, exit/signal, output digest and source-isolation result. Preship must use the same executor if its result is to be consumed. A successful raw `node test.mjs` log is not interchangeable with a harness run: preship currently omits special arguments such as `--temp-map-projection`, uses its own 600-second timeout, excludes two heavy tests, and ignores `SERIAL_ONLY_TESTS`.

Fail fast once a new blocking regression is confirmed; stop launching unnecessary heavy work and retain a truthful partial attempt report. Baseline classification remains diagnostic, and a protected-suite failure still blocks regardless of whether it is pre-existing. Reserve full diagnostic runs for an explicit investigation need.

Estimated saving: **2–6 minutes per typical release**, more on a broad change set that currently runs fixtures twice. Critical alone offers approximately 0.8–2.5 minutes of directly measured duplicate execution. Implement this before cross-release caching because it is easier to prove equivalent.

### B. Resource-aware fixture and stress scheduling

Separate the Git/worktree-heavy release-train fixture from GPU fixtures after proving isolated temporary roots, ports, Git state and cleanup. The E2E and treatment fixtures can share a single GPU lane, while release-train occupies an independent Git/CPU lane. For the latest release the ideal heavy-work lower bound becomes `max(156.12, 160.06 + 74.76) = 234.82 s`, rather than 390.94 s: **156 seconds of potential overlap**. Allow 1.5–3 minutes of practical saving, subject to load and isolation validation.

Resolve an existing policy contradiction first: `test_timeouts.mjs:22–25` says these tests must never share the machine with a parallel pool, but `verify_project_hardening.mjs:197–200` runs them alongside it. A filename list cannot express CPU/GPU/filesystem exclusivity. Declare resources in one test manifest and enforce them identically in preship, affected and all runners.

Keep five fresh stress rounds when required. Independent stress tests/rounds may occupy isolated, bounded workers alongside suitable full-suite work; preserve tests designed to exercise contention inside their own fixture. Never count a cached deterministic result five times as stress. The stress trigger is currently six exact paths in `engine_release_policy.json`; before any incremental path, include their behavioral dependencies (job store, leases, worker/recovery contracts and configuration), not only those filenames.

### C. Safe fast-hotfix path

**Target: 2–5 minutes for an eligible small producer fix, saving roughly 5–12 minutes versus the current cycle. This is a proposed policy/evidence change, not a currently valid shortcut.** The current validator requires critical/all/conditional-stress evidence and must continue to do so until the new canonical format and verification rules are implemented and tested.

1. Start with a clean, immutable candidate and a validated annotated release baseline. Compute the candidate engine-tree hash, complete change set, protected-file hashes and test inventory. Keep the current early channel-dirt check and candidate-engine live-state probe.
2. Admit only a mapped, narrow change whose dependency closure is understood. Recompute test discovery so new/deleted/renamed tests cannot disappear. Unmapped code, unknown dynamic inputs, dependency/lockfile/toolchain changes, gate/policy/schema changes, routing/rights changes, supervisor/recovery/lease changes or release/adoption/harness changes go to full validation. Do not make the code under test responsible for granting its own reduced validation.
3. Run the reproducer, all impacted tests and cheap repository-wide invariants fresh. Reuse successful baseline results only for unchanged test **input closures**, including modules loaded by subprocesses, data files, schemas, fixtures, generated registries, command flags, environment and native tools. Import traversal alone is insufficient: `affected_tests.mjs` follows local imports plus manual mappings, and recent release records contain unmapped paths.
4. Produce a new candidate-bound evidence manifest listing every required test as `executed` or `reused`, with the original result digest and an equality proof for reused inputs. Validate full logical suite coverage. Old release evidence is never relabelled with a new tree hash. Any missing/corrupt/stale result, unexplained coverage difference or isolation failure falls back to a full run.
5. Exercise the repaired boundary in an isolated fixture seeded from current job inputs and run the read-only candidate supervisor probe. For a fix affecting rendered output, render/check representative changed output. A green synthetic fixture does not establish real-episode completion.
6. Publish/adopt through the existing release identity and protected-evidence route only after that manifest passes. No `--skip-gates`, ad hoc protected re-pin or in-place source copy. Quiesce only the target channel at a checkpoint; verify its current owner/children rather than trusting a two-second sleep. `ship_release.sh:29–32` currently stops processes by broad command-line matching; replace that with channel-scoped ownership before expanding concurrent release activity.
7. Retain the previous release and evidence for recovery. Rollback must respect state/schema compatibility and active ownership; incompatible migration failures hold for recovery rather than blindly downgrading. Run full validation periodically and on all fallback classes; discrepancy invalidates the cache/admission rule. A later full run must not be the first test of an unknown dependency before shipping.

Begin with **same-candidate reuse within one release attempt**. Enable cross-release reuse only after a shadow period comparing reuse decisions with full runs, including deliberate changes to hidden JSON, subprocess scripts, fixtures, environment and renderer versions. Test cache corruption, stale hashes, new/deleted tests, source mutation, clock-independent identity and concurrent writes.

## 5. Recovery and bloat

### Broad S06 invalidation remains expensive

The overnight log's statement that every S06 reopen reruns everything is no longer universally true. Current code has a validation-only path when the authoring identity is current (`autopilot_supervisor.mjs:6213–6217`), completed-step resume (`:6265–6278`), and reuse across some retry generations (`work_orders.mjs:827–833`). The precise remaining problem is `work_orders.mjs:826`: S06 `input-change` and `s06-authoring-input-drift`, plus job revisions, invalidate all completed steps.

Replace stage-wide invalidation with step input/output identities: query plan → retrieved evidence → deterministic merge → script author → binding/validation. Include policy, task/model/prompt identity and fetched-source freshness where relevant. Repairing an author's formatting should preserve current research; changing the claims or narration must invalidate the affected research/transcript and all dependents. The workflow order currently records step IDs, package commands and args rather than an explicit per-step dependency hash closure (`:1401–1410`). Extend that contract instead of copying completed flags optimistically.

Estimate **5–10 minutes saved per narrow S06 reopen**, using the logged roughly ten-minute full replay as the upper context. Zero on a clean episode; less if only cheap deterministic work was invalidated. This also avoids introducing new stochastic research/author errors while repairing a downstream defect. Keep the existing S09 artifact reuse and targeted-repair work recorded at `OVERNIGHT_20260926.md:133–139`; do not reimplement or count it as unmade progress.

### Concrete bloat inventory

The tracked `build/tools`, `build/config` and `engine` trees contain 830 files, 177,064 lines and 10,898,241 bytes, including 205 test-named files. No exact whole-file duplicates were found in the inspected executable/config set. Size is a maintenance signal, not proof that code is dead.

| Item | Evidence | Decision |
| --- | --- | --- |
| `build/tools/lib/autopilot_supervisor.mjs` | 9,284 lines / 670,893 bytes; central scheduling, workflow, retries and large S15 recovery branches. Its test file is 2,403 lines / 428,465 bytes. | Split pure readiness/identity/retry decisions, stage adapters, workflow execution and episode coordination behind stable interfaces. Preserve table-driven regression cases. This enables narrow dependency closures and smaller changes; splitting files alone has no credited runtime saving. |
| `llm_review_media.mjs`; `fetch_history_media.mjs`; `lib/llm_client.mjs` | 3,646 / 2,027 / 1,717 lines. Review policy, materialization, assignment, provider behavior and orchestration are concentrated. | Extract by independently testable behavior and ownership, not arbitrary line count. Avoid a second parallel implementation during migration. |
| `lib/acquisition_proof.mjs`; `lib/s15_current_batch_continuation.mjs` | 420 + 351 lines. No external filename references or exported-symbol consumers found in tracked build/engine/production/plan-tools/package executable/config sources. | High-confidence orphan candidates: remove after checking dynamic entrypoints, registered contracts and supported recovery orders. The missing wiring could also be a correctness gap; do not assume removal repairs it. No episode latency saving credited. |
| `build/config/provider_rate_limits.draft.json` | Explicit `draft: true`, purpose says “NOT wired into any gate”; no executable/config filename consumer found. Active code reads `provider_rate_limits.json`. | Move research material out of runtime gate config, or delete after preserving its useful sources. Do not maintain two apparently authoritative policies. |
| `normalize_backdrops.mjs`, `qualify_review_gateways.mjs`, `reconcile_s15_verifier_exclusions.mjs`, `smoke_archival_sources.mjs` | No external filename reference found in the inspected executable/config tree. | Classify as supported diagnostic CLI, archived recovery tool or delete candidate. Direct CLI tools need not have imports, so this is a candidate list, not proof of dead code. |
| Narration generation/review | S04's map note says the former narration-review stage was removed because user-supplied audio could never produce its required TTS manifest. `tts`, `narration:review`, and `narration:review:llm` remain package commands. | Keep out of the default user-narrated pipeline. Either document/test a supported TTS profile or archive the optional toolchain; do not delete a callable feature solely because Video 1 does not use it. |
| `build/tools/tests/astra_recovery_policy.test.mjs`, `control_plane_writer.test.mjs` | `hardening_test_catalog.mjs:7–19` discovers top-level `test_*.mjs` under tools and recursively named tests under engine roots. These two `.test.mjs` files are outside that discovery and have no package-script entry. | Resolve ownership: obsolete governance tests should be retired explicitly; still-required contracts should enter the canonical inventory. An undiscovered test is a coverage gap, not a latency optimization. |
| Large configuration catalogs | `domain_strategies.json`: 12,163 lines; `treatment_registry.json`: 7,747; `designed_scene_kinds.json`: 7,339; `hyperframes_catalog_adopted.json`: 7,148. | Generate overlapping representations from one authoritative schema where equivalence can be proved; load only the active strategy/treatment slice into model prompts. Do not replace runtime catalogs with incomplete subsets. No measured runtime gain yet. |
| Release evidence duplication | 82 committed JSON files total 15,441,491 bytes. Each release duplicates suite detail under `suites` and `releaseSteps` (`engine_release.mjs:386–411`), including output tails. | For future evidence versions, store one content-addressed result per test/suite and reference it from the manifest; keep concise summaries in Git. Preserve historical proof and availability. This is storage/context hygiene, not a justification to purge evidence. |

Do **not** classify provider specification JSON as dead from a basename search: `lib/provider_contract_watch.mjs:373` dynamically loads the baseline directory. Do not remove old-format rejection tests merely because they mention legacy behavior; they protect fail-closed boundaries. Do not call automatic repair dead based on the older state-log backlog: current `autopilot.mjs:20,334` imports and invokes `runAutomaticRepairPass`, which uses `dispatchAutomaticRepair`.

The lean Opus launcher is already implemented and enforced. Retain it; the logged reduction from roughly 48k to 2.6k CLI context is an achieved improvement, not a new estimate. The stale-state log's 59 engine/60 channel prototype candidates and 29 worktrees describe another inspected machine state; they were not independently verified in this bounded worktree and are not a deletion authorization.

## 6. Ranked implementation backlog and expected savings

Ranges below are estimates except where explicitly tied to measured duplicate work. “Per episode” includes only work actually encountered; release improvements shorten a blocked episode only when that episode is waiting for a release.

| Rank | Change | Per episode | Per release / hotfix | Confidence / implementation condition |
| ---: | --- | --- | --- | --- |
| 1 | One canonical test plan; share preship/affected/critical/all results within the candidate | 0 on an unblocked episode; same as release saving when blocked | **2–6 min**; greater if heavy fixtures currently run twice | High confidence in duplicate execution; preserve exact logical coverage and argv/isolation semantics. |
| 2 | Input-closure cache and fail-closed hotfix admission | 0 clean; shorter repair wait | **5–12 min versus current cycle**, target **2–5 min total** for eligible fixes | Medium; excludes policy, scheduler, release/harness and unknown-dependency changes. Overlaps rank 1 and 5; do not add. |
| 3 | P7 preparation beside P5/P6, with a final binding join | **5–20 min** with a substantial independent audio branch | 0 | Medium-low numeric confidence without episode timings; dependencies and missing implementation are certain. |
| 4 | S06 step-level invalidation and selective recovery | **5–10 min per narrow reopen**; **0** without such a reopen | 0 | Medium; logged ~10-min replay, precise broad invalidation confirmed in code. |
| 5 | Separate isolated Git-heavy fixture lane from GPU lane | 0 directly | **1.5–3 min** | Medium-high: latest theoretical overlap is 156 s; machine contention may reduce it. Partly overlaps cached hotfix savings. |
| 6 | Reuse exact S24/S25 audit evidence and resume assembly after QA at the first changed dependency | **1–3 min per affected assembly pass** | 0 | Medium-low pending audit telemetry; preserves actual-output QA and detects post-slice changes. |
| 7 | Batch compatible fixes, fail fast, and probe candidate behavior before full release | Avoid one repair wait when applicable | **10–30 min for each redundant/failed full release avoided**, not per successful release | High qualitative value; observed preship caught a failure in 33 s. Existing batching/probe machinery should be extended, not rebuilt. |
| 8 | Stream S12–S14 allocation shards through shortlist/materialization | **2–10 min** on large sourcing runs | 0 | Low numeric confidence; preserve final global assignment and provider limits; benchmark. |
| 9 | Overlap uncached provider health with authoring; consolidate S07 and terminal dispatch | **0.5–2 min** from real probe overlap; orchestration-only merges likely seconds | 0 | Medium-low; existing cache hits offer little incremental saving. |
| 10 | Remove verified orphans, consolidate catalogs/evidence and split oversized modules | **No direct saving claimed** | **No direct saving claimed** | High maintenance value; enables smaller test closures and fewer integration defects. |

Implement ranks 1 and 4 first, alongside timing instrumentation. They remove known redundant work without introducing simultaneous episode writers. Then validate rank 5 resource isolation and rank 3 branch orchestration. Enable rank 2 only once test-input coverage is demonstrably complete; until then use same-candidate deduplication and the full suite.

## 7. Acceptance criteria

- Record monotonic elapsed time, queue wait, provider time, local CPU/GPU time, retry time, cache hits/misses and invalidation reasons per workflow step; record release/preship/probe/sync/adoption elapsed times separately. Do not infer idle waste from time between operator log entries.
- Compare at least three equivalent runs under a recorded host-load/concurrency policy. Publish median and tail latency, not summed test durations. Count provider calls, repeat work and release attempts as well as time.
- A merged validation plan must cover the exact prior test inventory and produce equivalent verdicts, with distinct fresh stress executions. Resource/isolation failures cannot become passes through a diagnostic rerun.
- Selective S06 recovery must make zero provider calls for an unchanged completed research step, yet invalidate evidence on changed narration/claims/source freshness. Inject missing, modified and stale outputs.
- Audio overlap must demonstrate concurrent eligible work, single ownership, no lost journal updates, safe interruption/restart and unchanged final cue/evidence validation. A provider defer must not block unrelated ready work.
- Assembly reuse must survive an unchanged QA return and reject a one-byte chapter, asset, policy or final-artifact change. Preserve actual final-file hashing and independent QA.
- Verify the document's estimates against the first instrumented real episode. Fixture success remains engineering evidence; the production readiness registry owns the real S01–S30 proof boundary.

Review validation: read-only source/evidence analysis and document checks only. No test suite was executed: this order changes one Markdown file, and full release tests would add cost without validating the timing recommendations.
