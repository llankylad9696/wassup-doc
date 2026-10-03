# W308 final conformance audit

Date: 2026-10-03  
Audited revision: the W308 worktree HEAD after W272-W304  
Authority: W308 review order and the approved W270 architecture

This is a read-only conformance audit. I inspected the execution map, supervisor, package routes, W270 stage plan and schematics, the new P-stage modules and schemas, routing policy, qualification evidence, and the render path. I did not change engine code.

## Decision

The approved architecture is **implemented as libraries and locally tested modules, but it is not installed as the production route**. `npm.cmd run autopilot -- --watch` still enters the S01-S30 execution map and the old package-script/recovery path. The new P00-P13 modules are therefore beside the running system. The retained Hoover post-voice-over boundary cannot be restarted safely in this checkout: alignment lacks the required phoneme records, no Titanic Works channel profile is present, and no treatment has a current qualification receipt.

`W308-READY-TO-SHIP: no`

## Findings

| ID | Severity | Evidence | Required change |
|---|---|---|---|
| F1 | **BLOCKING** | `production/EXECUTION_MAP.json:119-183` declares S01-S04; the file continues through S30, and `production/EXECUTION_MAP.json:1777-1786` groups them into legacy P1-P10. `package.json:114`, `package.json:120-123`, `package.json:133-134`, and `package.json:174-180` expose `run:episode`, `prepare:episode`, `script:bind`, `script:validate`, `autopilot`, render, transcription, and other S-stage scripts. `build/tools/lib/autopilot_supervisor.mjs:7835-7845` explicitly treats S01-S04 as startup-owned and `:9507-9520` dispatches the old workflow/recovery/package route. | Replace the production execution map and supervisor dispatch with one P00→P13 route. Retain old S implementations only as explicitly quarantined migration adapters, never as a selectable production stage. |
| F2 | **BLOCKING** | The P-stage files exist (`build/tools/p03_requirements.mjs`, `p04_discovery.mjs`, `p07_base_allocation.mjs`, `p07_overlay_resolution.mjs`, `p08_gap_resolution.mjs`, `p09_audio_plan.mjs`, `p10_lock_compile.mjs`, `p11_render_chapters.mjs`, `p12_delivery.mjs`, `p13_finalize.mjs`), but repository search finds no production call from `autopilot.mjs`, `autopilot_supervisor.mjs`, `stage_runner.mjs`, `package.json`, or `EXECUTION_MAP.json`; the only references are tests, rule registries, and W270 order documents. `plan/orders/W270/STAGE_PLAN.astra.md:23-38` is the intended P00-P13 route. | Add the missing P00/P01/P02/P05/P06 producers and a supervisor-owned P-stage dispatcher. Wire every P module into the authoritative map and package entry point, with an integration test proving order and refusal of S-stage dispatch. |
| F3 | **BLOCKING** | The approved P02 contract requires word **and phoneme** records (`plan/orders/W270/STAGE_PLAN.astra.md:25`; `:49-53`). `build/schemas/NarrationAlignmentV1.schema.json:6-21` has no phoneme property. `build/tools/lib/narration_alignment.mjs:138-143` only allows the word-only top-level shape, and `:227-232` explicitly rejects retained phonemes: `phoneme records are outside NarrationAlignmentV1`. | Extend the schema and validator with phoneme records and make retained S05 adaptation require them. Missing phonemes must return a typed blocking error; remove the word-only adapter path. Add the Hoover retained-audio fixture and a P02 gate test. |
| F4 | **BLOCKING** | `build/config/engine_gate.json:1-3` is `{ "mode": "observe" }`. `build/tools/lib/engine_gate.mjs:6`, `:17-20`, and `:28-36` accept `off`/`observe`, let `ENGINE_GATE_MODE` override the file, and normalize malformed or unreadable configuration to `observe`. `build/tools/stage_runner.mjs:223-234` only fails a non-success verdict when mode is `enforce`. | Hard-code production to `enforce`; remove the environment override and observe/off success path from production. Malformed or missing gate configuration must fail closed. Keep an isolated diagnostic API only if it cannot be reached by autopilot. |
| F5 | **HIGH** | `build/tools/autopilot.mjs:74-79` converts AUTO-tier gate drift into `ok:true` and lets the next invocation self-repin. This is a protected-gate re-pin as a side effect of ordinary supervisor work. | Remove self-repin from the production resolver. Require an explicit release/adoption operation and current evidence before any gate hash changes. |
| F6 | **HIGH** | `build/tools/auto_repair_runner.mjs:30-36` dispatches both Codex and Agent.Space Luna at `reasoningEffort: "xhigh"`, `maxOutputTokens: 8000`; `:99-111` requires repair reports to claim xhigh. `build/tools/lib/auto_repair_dispatch.mjs:182-189` defaults and validates the same values, and `build/tools/lib/automatic_repair.mjs:150-155` writes xhigh/8000 into the order. W270 RunConfig permits only the approved bounded effort (`build/schemas/RunConfigV1.schema.json:45`, `build/tools/lib/stage_input_fingerprint.mjs:313-337`). | Change the repair route, generated order, report validator, and regression tests to the approved bounded effort and configured ceiling (high, with the declared per-call limit). Missing effort/ceiling must fail closed. |
| F7 | **BLOCKING** | The approved model rule is Opus 5.5 + Luna only (`plan/orders/W270/CONSTRAINT_PRODUCTION_MODELS.md:1-20`). The explicit route declarations are correct: `build/config/llm_routing.json:301-319` and `build/config/worker_orchestration.json:89-101` select `claude-local/claude-opus-5-5`, Codex A/B Luna, Agent.Space Luna overflow, Gemini `mayAccept:false`, and `PAUSE_CHECKPOINT`. However, `build/config/worker_orchestration.json:180-224` enables a dynamic OpenCode catalog pool, and `build/tools/lib/model_worker_pool.mjs:34-38`, `:59`, and `:96-100` admit discovered catalog models for `dynamicPool`/`engineering` tasks. `build/tools/autopilot.mjs:175-193` has a reachable `opencode-go` bridge; `build/tools/lib/autopilot_supervisor.mjs:2248-2250` advertises `dynamic-catalog-specialist` escalation. | Remove dynamic catalog models from episode production dispatch. Keep OpenCode only behind a non-production engineering-diagnostic capability that cannot write episode artifacts or advance a gate. Add an allowlist test over every supervisor route. |
| F8 | **BLOCKING** | `build/config/treatment_registry.json` contains 62 treatments; the live status count is 11 `enabled`, 51 `blocked`, 0 `qualified`. `plan/orders/W283/qualification_index.json:1-12` binds all 62 and shows `BLOCKED`; `build/tools/test_all_treatment_qualification.mjs:22-53` deliberately asserts every receipt is blocked pending GPU render and independent review. Critical rows: `chart` is enabled with empty refs (`build/config/treatment_registry.json:396-400`, `:495-500`); `comparison` is blocked (`:800-805`, `:951-964`); `map-locator`/`map-route` are enabled but unqualified (`:1067-1075`, `:1397-1405`); `map-choropleth` is blocked (`:1408-1418`, `:1584-1594`); `tracked-annotation` is blocked with no refs (`:1826-1834`, `:1872-1884`); `object-3d` is blocked (`:1887-1897`, `:2114-2126`); `count-up` is blocked (`:4543-4553`, `:4714-4718`); `us-map-flow` and `us-map` are blocked (`:6396-6407`, `:6543-6550`). `build/tools/p03_requirements.mjs:434-457`, `build/tools/p04_discovery.mjs:133-138`, and `build/tools/lib/render_graph.mjs:87-107` reject unqualified treatment IDs. | Run the qualification workflow with GPU renders and independent visual review; publish current PASS receipts and registry refs for all 62, or keep the run blocked. At minimum qualify the Titanic Works six essentials before Hoover: `object-3d`, a map route, `chart`, `count-up`, `tracked-annotation`, and a before/after comparison. |
| F9 | **BLOCKING** | The engine checkout has no active channel profile: `build/config/channel_profiles.json:1-4` is an empty `profiles` object, and the sibling directory has no `channels` checkout. P00/P01 therefore cannot bind a Titanic Works/Hoover profile, policy hash, delivery profile, or retained artifact identity. | Supply and approve the Titanic Works channel project/profile, then make P00 fail closed when profile identity or retained-input hashes are absent. Add a retained Hoover P00-P03 canary fixture without hard-coded episode IDs. |
| F10 | **HIGH** | The local validators are strong: P03 checks alignment/profile/capability inputs (`build/tools/p03_requirements.mjs:434-479`); P04 admits only qualified treatments (`build/tools/p04_discovery.mjs:133-138`); inventory gate rejects uncovered required rows and terminal gaps (`build/tools/lib/inventory_summary.mjs:186-206`); RenderGraphV2 checks foreign keys, rights hashes, timing, and qualified treatments (`build/tools/lib/render_graph.mjs:172-205`). But the running supervisor does not invoke these boundaries or create a P-stage artifact/checkpoint chain. `build/tools/lib/autopilot_supervisor.mjs:55` imports the legacy artifact journal while its stage loop remains S-stage (`:7835-7845`). | Make every P boundary load and validate its declared schema, write an `ArtifactManifestV1` and checkpoint/work-unit receipt, and route typed errors to the defined recovery action. No stage may manufacture a missing ID, use a guessed default, or advance from a legacy projection. |
| F11 | **MEDIUM** | P07a validates enumerated candidate/treatment pairs and requires Opus receipts (`build/tools/p07_base_allocation.mjs:87-110`, `:153-158`, `:177-181`); P07b restricts choices to supplied option IDs and pauses on Opus failure (`build/tools/p07_overlay_resolution.mjs:197-219`); P08 bounds widening, rejects invented IDs, and records `PAUSED_OPUS_UNAVAILABLE` (`build/tools/p08_gap_resolution.mjs:65-80`, `:108-179`); P09 rejects missing/failed rights checks before creating audio options (`build/tools/p09_audio_plan.mjs:20-81`). These contracts are not reachable from the production route. P07a also defaults an absent budget to `$0.25` (`:157-158`), and P08 defaults absent `maxOutputTokens` to `3000` (`build/tools/p08_gap_resolution.mjs:166-170`). | Wire the validators into the P dispatcher and require explicit budget/ceiling values from RunConfig. Remove the P07/P08 fallback defaults; missing policy is `MISSING_FIELD`, not an inferred reservation. |
| F12 | **MEDIUM / KEEP** | The chapter renderer always passes `--gpu` (`build/tools/render_chapter.mjs:223-227`), and P11 invokes it with `shell:false` (`build/tools/p11_render_chapters.mjs:75-80`). The `--all` path skips only an episode-scoped DONE chapter whose output/provenance and current fingerprint still match (`build/tools/render_chapter.mjs:260-284`); a stale or missing hash is re-rendered. | Keep this idempotency optimization. Preserve the fingerprint/provenance check in the P11 integration test; it is safe only after the P11 route is authoritative. |

## Wiring answer

The approved intended sequence is P00 bind/qualify, P01 script/evidence, P02 narration/alignment, P03 requirements, P04 discovery, P05 checks, P06 inventory gate, P07a base allocation, P07b overlays, P08 gaps, P09 audio, P10 lock/compile, P11 render/inspect, P12 assemble/final QA/delivery, and P13 finalize/close (`plan/orders/W270/STAGE_PLAN.astra.md:23-38`; the module-to-schema map is in `plan/orders/W270/SCHEMATICS/INDEX.md:29-56`). The installed production sequence is still:

| Legacy stage still served | Evidence / current role |
|---|---|
| S01-S04 | Startup resume, production mode, preflight and intake; map entries `production/EXECUTION_MAP.json:121-183`, startup ownership `build/tools/lib/autopilot_supervisor.mjs:7835-7845`. |
| S05 | Legacy transcript/alignment package route; `production/EXECUTION_MAP.json:187-218`, package route `package.json:178`. |
| S06 | Legacy script/evidence authoring and validation; `production/EXECUTION_MAP.json:220-380`, package routes `package.json:121-122`. |
| S07-S09 | Legacy media plan/acknowledgement/research plan; map `production/EXECUTION_MAP.json:381-516`. |
| S10-S14 | Legacy sourcing, checks, batch/frontier and materialization; map `production/EXECUTION_MAP.json:517-692`, with S12-S14 recovery logic visible throughout `build/tools/lib/autopilot_supervisor.mjs`. |
| S15-S18 | Legacy review, selection, residual recovery and census; map `production/EXECUTION_MAP.json:714-1016`, supervisor S15 recovery constants and dispatch at `build/tools/lib/autopilot_supervisor.mjs:99-132`, `:9507-9520`. |
| S19-S20 | Legacy audio routes; map `production/EXECUTION_MAP.json:1018-1123`, package scripts in the audio section of `package.json`. |
| S21-S22 | Legacy storyboard and serialization; map `production/EXECUTION_MAP.json:1195-1331`. |
| S23-S26 | Legacy build, render and guarded assembly; map `production/EXECUTION_MAP.json:1340-1460`, `package.json:114`, and `build/tools/run_episode.mjs:31-92`. |
| S27-S30 | Legacy frame review, final QA, delivery verification/finalization and close; map `production/EXECUTION_MAP.json:1479-1693`, package routes `package.json:115-119`. |

P03-P13 modules are therefore present but beside the old path. P00, P01, P02, P05, and P06 do not have equivalent executable P-stage producers wired into autopilot. No current production invocation creates a P00 `RunConfigV1`, opens a P00-P13 checkpoint frontier, or advances by P-stage artifact identity.

## Escape-hatch audit

The following are the production-reachable switches and fallbacks that can change gate semantics or model admissibility. Disposition is explicit so the fixes do not need another policy decision.

| Mechanism | Evidence | Disposition |
|---|---|---|
| `ENGINE_GATE_MODE=off|observe|enforce` | `build/tools/lib/engine_gate.mjs:6`, `:28-36`; stage runner honors non-enforce success at `build/tools/stage_runner.mjs:223-234`. | **Remove** env override and **hard-code** enforce for production. |
| Missing/malformed engine gate config becomes observe | `build/tools/lib/engine_gate.mjs:17-20`, `:31-36`. | **Remove** silent downgrade; typed `ENGINE_GATE_INVALID` and stop. |
| AUTO-tier drift self-repin | `build/tools/autopilot.mjs:74-79`. | **Remove** from ordinary supervisor work; explicit release adoption only. |
| Dynamic OpenCode catalog and specialist escalation | `build/config/worker_orchestration.json:180-224`; `build/tools/lib/model_worker_pool.mjs:34-38`, `:59`, `:96-100`; supervisor `:2248-2250`. | **Remove from production**. Keep only isolated engineering diagnostics with no episode artifact authority. |
| Repair `xhigh`/8000 defaults and report requirement | `build/tools/auto_repair_runner.mjs:30-36`, `:99-111`; `build/tools/lib/auto_repair_dispatch.mjs:182-189`; `build/tools/lib/automatic_repair.mjs:150-155`. | **Remove** xhigh; **hard-code/validate** approved high effort and the RunConfig ceiling. |
| P07a absent budget uses 0.25; P08 absent output ceiling uses 3000 | `build/tools/p07_base_allocation.mjs:157-158`; `build/tools/p08_gap_resolution.mjs:166-170`. | **Remove** defaults; require a current hash-bound policy value. |
| P08/P07b catches provider failures | P07b maps failure to `PAUSE_CHECKPOINT` (`build/tools/p07_overlay_resolution.mjs:211-218`); P08 emits `PAUSED_OPUS_UNAVAILABLE` (`build/tools/p08_gap_resolution.mjs:166-179`). | **Keep**: typed pause is the approved Opus outage behavior. Ensure dispatcher persists it and does not retry through another model. |
| P09 intentional silence | `build/tools/p09_audio_plan.mjs:124-153` and schema validation `:160-186`. | **Keep** only where the audio policy explicitly permits silence; require policy hash in the P09 input. It does not waive rights/timing checks. |
| Gemini fallback models | `build/config/llm_routing.json:320-363`; every listed task has `mayAccept:false`. | **Keep** as observer-only. Add a test that no Gemini observation can write an accepting verdict or advance a gate. |
| Renderer `--all` skip/resume | `build/tools/render_chapter.mjs:260-284`. | **Keep**: it is episode-scoped, fingerprinted, provenance-checked idempotency. |
| HyperFrames render flags | `build/tools/render_chapter.mjs:223-227`, P11 invocation `build/tools/p11_render_chapters.mjs:75-80`. | **Keep** `--gpu`, `shell:false`, and the mandatory pre-render checks. |
| Legacy adapters/serializers | `build/config/treatment_registry.json:110` retains `legacyRenderer`; legacy data and S-stage code remain in the map and supervisor. | **Quarantine/remove from production dispatch** after the P migration. Compatibility readers may remain only for hash-bound retained Hoover inputs and must fail closed on write. |

## Model routing

The declarative production routes are correct today: Opus is `claude-local/claude-opus-5-5` at medium effort; bounded workers are Codex A/B Luna with Agent.Space Luna overflow; Gemini is observer-only; Opus outage is `PAUSE_CHECKPOINT` (`build/config/llm_routing.json:301-319`, `build/config/worker_orchestration.json:89-101`). P07a, P07b, and P08 also verify the exact Opus provider/model/route receipt (`build/tools/p07_base_allocation.mjs:177-181`, `build/tools/p07_overlay_resolution.mjs:218-219`, `build/tools/p08_gap_resolution.mjs:174-179`).

That is not sufficient for production conformance because the supervisor still offers dynamic-catalog escalation and OpenCode dispatch (F7), and automatic repair still uses xhigh (F6). After those are fixed, the route policy should be tested from the supervisor entry point, not only from config and unit tests.

## Contracts and recovery

The new modules satisfy most local contract requirements: schema validation, exact IDs, rights receipts, content hashes, treatment qualification, timing checks, typed provider failures, bounded widening, and explicit pause codes are present in P03/P04/P07/P08/P09/P10. Examples are `build/tools/p03_requirements.mjs:434-479`, `build/tools/lib/inventory_summary.mjs:186-206`, and `build/tools/lib/render_graph.mjs:172-205`.

The production contract is still incomplete because those validators are not boundary calls in the running S-stage supervisor. A model can be constrained locally to supplied IDs, but no production dispatcher currently proves that the supplied option ledger is the current hash-bound artifact. The P migration must make schema validation, artifact manifest creation, checkpoint/idempotency, typed error classification, and recovery action part of each stage transition.

## Treatment qualification and Titanic Works signatures

All 62 registry entries have a disposition receipt, but the disposition is BLOCKED for every entry and the test explicitly treats BLOCKED as non-qualification (`build/tools/test_all_treatment_qualification.mjs:2-3`, `:22-53`; `plan/orders/W283/qualification_index.json:5-12`). The registry has no qualified treatment today. Enabled rows such as `chart`, `stat-callout`, `map-locator`, and `map-route` are still unusable because they have empty `qualificationRefs`; capability code only admits status `qualified` with receipts (`build/tools/lib/capability_registry.mjs:4-15`, `:137-142`).

The Titanic Works signature essentials are therefore unreachable through the approved P03→P10 path:

| Essential | Current route | Status |
|---|---|---|
| 3D cutaway | `object-3d` | Blocked, no refs (`build/config/treatment_registry.json:1887-1897`, `:2114-2126`). |
| Maps | `map-locator`/`map-route` enabled but unqualified; choropleth/US variants blocked | No qualified map route. |
| Charts | `chart` enabled but unqualified | No qualified chart. |
| Count-up | `count-up` | Blocked. |
| Tracked tags | `tracked-annotation` | Blocked, no refs. |
| Before/after | `comparison`/catalog comparison variants | Blocked. |

## Hoover restart boundary

The W270 plan says Hoover should validate retained S01-S08 through P00-P03 and reuse the retained script, voice-over, and transcript where hashes match (`plan/orders/W270/STAGE_PLAN.astra.md:38`). The restart currently stops for three independent reasons:

1. P02 cannot produce the approved alignment because the schema and retained adapter are word-only (F3).
2. P00/P01 cannot bind the channel identity because this checkout has no active profile or channel project (F9).
3. Even if P00-P03 were repaired, P03/P04/P06/P07/P10 would reject the signature treatments until current qualifications exist (F8).

The restart also cannot be proven end to end while autopilot remains on S01-S30 (F1/F2). The retained boundary needs a canary that binds actual audio/script/transcript hashes, validates phonemes, emits P00-P03 manifests, and proves checkpoint resume without hard-coded `EP###` identity.

## FIX LIST — complete Luna orders

Each order below is lane-sized and decided. Luna should execute the named files and acceptance criteria without making a new architecture choice. Orders are independent where stated; the route/integration order must land before the Hoover canary.

### W308-L1 — Replace the production S-stage route with P00-P13

**Files:** `production/EXECUTION_MAP.json`; `PRODUCTION_EXECUTION_BLUEPRINT.md`; `package.json`; `build/tools/autopilot.mjs`; `build/tools/lib/autopilot_supervisor.mjs`; new `build/tools/p00_bind_qualify.mjs`, `p01_script_evidence.mjs`, `p02_narration_alignment.mjs`, `p05_checks.mjs`, and `p06_inventory_gate.mjs` if no existing equivalent can be safely adapted; route tests under `build/tools/test_*production*routing*.mjs`.

**Changes:** Define P00-P13 as the only production stages in the execution map. Bind startup, supervisor loop, recovery, and package scripts to the P dispatcher. Reuse legacy readers only through explicit retained-input adapters. Remove S-stage package dispatch from autopilot and reject direct legacy production route names. Resolve episode identity from the active job, never a literal ID. Preserve typed stage recovery and supervisor-owned leases.

**Tests:** Add a route test that runs a synthetic job and records exactly `P00,P01,...,P13`; assert no S01-S30 command or package script is invoked. Test a missing P-stage artifact, stale hash, and typed pause. Run `node build/tools/test_production_routing.mjs`, the supervisor suite, and the relevant schema tests.

**Acceptance:** `npm.cmd run autopilot -- --watch` resolves only P00-P13; the execution map contains no selectable S-stage production path; the synthetic route emits current artifact/checkpoint evidence at every boundary; a legacy command cannot advance a job.

### W308-L2 — Repair P00-P02 retained binding and phoneme alignment

**Files:** `build/schemas/NarrationAlignmentV1.schema.json`; `build/tools/lib/narration_alignment.mjs`; new P00/P01/P02 producers from L1; retained-input fixtures and alignment tests; `build/schemas/RunConfigV1.schema.json` only if the alignment binding needs an explicit input hash field.

**Changes:** Add phoneme records with stable `phonemeId`, symbol, word ID, start/end, and confidence. Require audio hash, duration, sample rate, word records, phonemes, chapter boundaries, and provenance. Adapt retained S05 only when phonemes exist or create them through the approved qualified aligner. Missing phonemes return `MISSING_FIELD` and `PAUSE_CHECKPOINT`; delete the word-only acceptance branch and the “phonemes are outside” rejection.

**Tests:** Validate positive and negative schema fixtures, mismatched audio hash, missing phoneme, overlapping phoneme, and chapter boundary cases. Add Hoover retained post-voice-over fixture tests that prove P00-P03 reuse exact hashes and stop before P04 when alignment is invalid.

**Acceptance:** A retained Hoover artifact with words and phonemes produces current `NarrationAlignmentV1`; a word-only artifact cannot advance any timing-dependent stage; no guessed timing is emitted.

### W308-L3 — Hard-enforce gates and remove gate re-pin escapes

**Files:** `build/config/engine_gate.json`; `build/tools/lib/engine_gate.mjs`; `build/tools/stage_runner.mjs`; `build/tools/autopilot.mjs`; gate/security regression tests.

**Changes:** Set production gate mode to enforce in code and config. Remove `ENGINE_GATE_MODE`, observe/off success, malformed-config observe fallback, and AUTO-tier self-repin. Make invalid/missing gate state a typed hard stop. Require explicit release adoption for gate changes and preserve diagnostic behavior only in a non-production test harness.

**Tests:** Test config missing, malformed, observe, off, env override, hardcoded drift, auto drift, and successful enforce. Assert ordinary autopilot never changes gate identity. Run `node build/tools/audit_gate_security.mjs` and architecture regression tests.

**Acceptance:** Every production stage fails closed on a non-passing gate; no environment variable or ordinary supervisor invocation can downgrade or re-pin it.

### W308-L4 — Enforce Opus/Luna-only production routing and bounded effort

**Files:** `build/config/llm_routing.json`; `build/config/worker_orchestration.json`; `build/tools/auto_repair_runner.mjs`; `build/tools/lib/auto_repair_dispatch.mjs`; `build/tools/lib/automatic_repair.mjs`; `build/tools/lib/model_worker_pool.mjs`; `build/tools/autopilot.mjs`; `build/tools/lib/autopilot_supervisor.mjs`; routing tests.

**Changes:** Replace xhigh/8000 repair routing with approved high effort and the declared RunConfig ceiling. Require explicit effort and max tokens; no fallback defaults. Remove dynamic OpenCode catalog models and `dynamic-catalog-specialist` from production episode tasks. Keep OpenCode only for an explicitly marked engineering diagnostic with isolated worktree, no episode artifact writes, and no gate authority. Keep Gemini observer-only and persist Opus outage as a checkpoint pause.

**Tests:** Enumerate every supervisor route and assert production adapters are only `claude-local/claude-opus-5-5`, Codex A/B Luna, or Agent.Space Luna overflow. Assert Astra/Sol/OpenCode are rejected for episode work, Gemini `mayAccept` is false, xhigh is rejected, and Opus outage pauses without substitution. Run `node build/tools/test_production_model_routes.mjs` plus automatic repair tests.

**Acceptance:** No production task can select Astra, Sol, OpenCode, or xhigh; Codex quota exhaustion goes B then Agent.Space Luna; Opus unavailability parks the exact checkpoint.

### W308-L5 — Qualify the treatment registry and unlock Titanic Works signatures

**Files:** `build/config/treatment_registry.json`; `plan/orders/W283/qualification_index.json`; `plan/orders/W283/receipts/*.json`; `build/tools/render_treatment_fixture.mjs`; qualification and treatment tests; approved Titanic Works capability/profile snapshot.

**Changes:** Run the registered qualification path for all 62 treatments with HyperFrames `--gpu`, output probes, and an independent visual review. Publish hash-bound PASS receipts and registry qualification refs for treatments that pass; preserve typed BLOCKED receipts for failures. Do not mark a treatment qualified from a fixture-only or metadata-only result. Complete at least `object-3d`, one map treatment, `chart`, `count-up`, `tracked-annotation`, and `comparison` before the Hoover canary.

**Tests:** Run the full qualification suite, registry hash/index consistency, capability snapshot validation, and P03→P10 signature coverage fixture. Assert every required signature has a qualified treatment option and that blocked treatments remain rejected.

**Acceptance:** All 62 have current dispositions; the six Titanic Works essentials named above have current qualified receipts and are reachable from P03 opportunities through P10 RenderGraphV2. If any remains blocked, the production gate stays blocked with a typed reason.

### W308-L6 — Wire schema, manifest, checkpoint, and typed recovery contracts at every P boundary

**Files:** P00-P13 producers; `build/tools/lib/artifact_manifest.mjs`; `build/tools/lib/checkpoint_store.mjs`; `build/tools/lib/artifact_journal.mjs`; stage schemas; P-stage integration tests.

**Changes:** At each P boundary validate the declared input and output schema, verify current input hashes, write an artifact manifest and journal entry, checkpoint each idempotent work unit, and classify errors into the configured typed recovery action. Reject unknown IDs, stale ledgers, absent rights, missing treatment receipts, missing budgets, and guessed defaults. A completed work unit must be reused only when its input identity matches.

**Tests:** Corrupt each boundary artifact, alter one input hash, replay a completed work unit, inject a provider defer, and simulate an Opus outage. Assert only the affected frontier reopens and no stage can advance on a legacy projection.

**Acceptance:** A P00-P13 run has a hash-bound manifest/checkpoint/journal record for every boundary; all schema and recovery failures are visible and fail closed.

### W308-L7 — Bind the Titanic Works profile and prove the Hoover post-voice-over canary

**Files:** the approved channel project/profile under `../channels/<titanic-works-slug>` when supplied; engine-side P00-P03 canary fixtures; `build/config/channel_profiles.json` only through the canonical profile writer; P-stage integration tests.

**Changes:** Bind the active channel/profile hash, narration policy, capability snapshot, provider contracts, delivery profile, and retained Hoover S01-S08 evidence by actual hashes. Resolve the episode from the active job. Run P00-P03 from the retained post-voice-over boundary, reusing valid script/audio/transcript artifacts and performing only missing phoneme alignment work. Keep media bytes transient and retain only approved metadata/evidence.

**Tests:** Execute the canary with valid retained artifacts, then separately mutate the audio, script, transcript, profile, and capability hashes. Each mutation must stop at the first dependent P boundary. Resume after an injected interruption and prove checkpoint idempotency.

**Acceptance:** Hoover reaches P04 only after a clean P00-P03 gate with current profile, phoneme alignment, and capability evidence; invalid retained evidence pauses at the exact boundary; no episode ID is hard-coded and no durable media library receives episode bytes.

W308-READY-TO-SHIP: no
