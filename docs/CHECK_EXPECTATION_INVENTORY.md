# Gate expectation inventory

W199 records the source used by each lifecycle boundary and the existing producer/consumer contract test. The executable stage graph is `production/EXECUTION_MAP.json`; package script child arguments are read from `package.json`. A gate may block only on its current structured input contract. It may not keep a competing copy of a policy value.

## S01–S30

| Stage | Boundary and principal check | Expectation source | Duplicate-risk status / contract test |
| --- | --- | --- | --- |
| S01 | Resume and cursor reconciliation | Current artifact identity, stage journal, and execution map | Resolver-owned; `test_pipeline_e2e_fixture.mjs` starts from S01. |
| S02 | Production mode establishment | `build/production_mode.json` schema and active episode resolver | Config/state with identity provenance; S01–S30 fixture. |
| S03 | Host and project preflight | Preflight policy, required project files, and capability probes | Config/schema; S01–S30 fixture. |
| S04 | Intake binding | Intake manifest contract and current job revision identity | Schema and hash-bound inputs; S01–S30 fixture. |
| S05 | Transcript production/validation | Transcript schema, language profile, and current audio binding | Contract/config provenance; S01–S30 fixture. |
| S06 | Script/evidence authoring and deterministic package validation | S06 package schema, evidence resolver, and adaptive contract values/provenance | Resolver-owned. `test_pipeline_e2e_fixture.mjs`, `test_adaptive_contract.mjs`, and script-package tests. |
| S07 | Creative briefing lock | `creativeIdentityProjection` over creative-owned fields and adaptive projection | W197 narrow identity helper; sourcing-only fields excluded. `test_creative_director.mjs` mutates the domain sourcing band and checks lock reuse. |
| S08 | Media provider preflight | Provider scope parser plus `EXECUTION_MAP` workflow args and `package.json` child args | Was duplicated in a parser test; now test argv is assembled from both executable sources and parsed by the real parser. |
| S09 | Media plan production and validation | Adaptive contract resolver, media review policy, current S08 stamp, and plan schema | Resolver/config provenance. S08–S30 fixture feeds S09 producer output onward. |
| S10 | Owned-library metadata inventory | User-declared owned roots, metadata-only library contract, and rights policy | Config/schema; S01–S30 fixture. |
| S11 | Owned-library independent review | Review floor and rights decision contract | Config/provenance; S01–S30 fixture. |
| S12 | Candidate acquisition | Provider registry/contracts, domain sourcing policy, and stage workflow args | Config/resolver; package boundary; S01–S30 fixture. |
| S13 | Media shortlist | Current plan, candidate batch identity, source role and review eligibility | Resolver/hash-bound artifacts; S01–S30 fixture. |
| S14 | Review artifact materialization | Current shortlist identity and review-artifact schema | Resolver/hash-bound artifacts; S01–S30 fixture. |
| S15 | Media review, bounded recovery, and terminal verification | Acceptance floors, sourcing policy, current assignment identity, and shared `treatment_ladder_identity` projection | Previously duplicated producer/verifier identity was unified in W174–W179. S01–S30 fixture plus terminal assignment, treatment-ladder, and review-resume regressions. |
| S16 | Apply final selections | Current final assignment and shared candidate/assignment identity | Resolver/hash-bound S15 output; S01–S30 fixture. |
| S17 | Generated residual register and independent review | Current terminal miss, generated-media authorization, review policy, and registered treatment schema | Config plus current S15 proof; S01–S30 fixture. |
| S18 | Visual fill and sourcing census | `resolveVisualMixTargets` from `media_review_policy.json`; `resolveDomainStrategy` sourcing bands with provenance | Duplicate fallbacks removed; missing resolver inputs fail closed. S01–S30 fixture and `test_visual_fill_priority.mjs`. |
| S19 | Music planning/review/apply | Music policy, current census, and configured reviewer floors | Config/current artifact; S01–S30 fixture. |
| S20 | SFX planning/review | SFX policy, current music/census, and registered cue contract | Config/current artifact; S01–S30 fixture. |
| S21 | Storyboard authoring and independent review | Creative lock identity, current media census, storyboard schema, and review policy | Resolver/config and hash-bound revision; S01–S30 fixture. |
| S22 | Lock, compile, geometry measurement, render-input serialization | Current storyboard lock and render-input/geometry contracts | Deterministic bridge output; S01–S30 fixture. |
| S23 | Composition generation | Serialized S22 render input and execution map | Producer-consumer contract; S01–S30 fixture. |
| S24 | Slice and audit | Current composition, declared chapter geometry, and audit contract | Producer-consumer contract; S01–S30 fixture includes both passing output and an intentional gap refusal. |
| S25 | Guarded assembly and render | Supervisor-owned assembly capability, current audit, and GPU render wrapper contract | Current job evidence and wrapper; S01–S30 fixture. |
| S26 | Run-summary routing | Execution-map routes and current semantic/final-verification result | Resolver-owned routes; S01–S30 fixture checks both route transitions. |
| S27 | Independent semantic/visual QA | Current render identity, review policy, and complete-coverage contract | Config and hash-bound output; S01–S30 fixture. |
| S28 | Delivery verification | Delivery-integrity, final-media, audio, metadata, and current-run identity contracts | Shared delivery validator; S01–S30 fixture. |
| S29 | Delivery finalization | Current passing S28 verification artifact | Hash-bound consumer contract; S01–S30 fixture. |
| S30 | Non-destructive close and retention | Close contract, retention policy, and retained-evidence hashes | Config/hash-bound evidence; S01–S30 fixture. |

`engine/tests/test_pipeline_e2e_fixture.mjs` invokes real deterministic stage producers, passes each returned artifact to the next real stage function, and validates the current S08–S30 list against `EXECUTION_MAP`. Provider/reviewer calls are offline fixture doubles; the HyperFrames render uses the local GPU wrapper. The blueprint test now runs `build/tools/test_expectation_provenance.mjs`, which checks resolver provenance, parser argv from the map/package script, policy-literal regressions, domain-strategy resolution, and creative lock scope.

## Live-blocker recurrence ranking

Ranked by repeated live refusals and repair-ledger recurrence recorded in `docs/DEFECT_LEDGER.md`, not by advisory warning volume:

1. **S15 producer/verifier and recovery contract (W172–W179).** Repeated `history:review` exit-one refusals, provisional assignment/checkpoint drift, 204 allocation identity mismatches, rung/status mismatch, and recovery retries stranding a job. Several separate ledger rows document the same repeatedly blocking boundary. Producer and verifier now share identity, role, rung, and terminal status contracts; real copied-state sequential checks are documented through W179.
2. **S08 command/parser boundary (W194).** Two consecutive live stops: the package script's `--qualify-gemini-live` option, then the supervisor-appended episode token. The parser test now reads package and map args and calls the real parser.
3. **S09 creative lock/release control flow (W195–W196).** Adopted workflows reported success without executing the stage and sourcing-only domain changes invalidated creative identity. W197's projection is reused and the regression now perturbs a resolved sourcing band.
4. **S18 mix warning contract (W191).** The active domain's designed-share ceiling was above the generic fallback. This generated a misleading warning rather than a hard job stop. The S18 consumer now resolves the active domain and media-review policy once and retains provenance.

## Known policy-source classifications

- Adaptive contract values are resolved through `resolveAdaptiveContract`; values carry per-field provenance. Creative identity uses its narrow projection and excludes sourcing-only fields.
- Domain sourcing bands are selected through `resolveDomainStrategy`; S18 records selected strategy plus config/profile provenance. The generic media-review target is used only when the selected strategy has no optional sourcing band.
- Stage command arguments are the composition of `EXECUTION_MAP` workflow args and the actual `package.json` script child args. S08 regression input is built from these live values.
- Media review mix targets come from `resolveVisualMixTargets`; each target includes the winning config path and source. The evidence-card share has one owner at `visualFillPriority.maxEvidenceCardShare`.
- Local numeric literals still allowed in this inventory are fixture dimensions or schema guards. The only media target exception in the static test is a deliberately injected zero target in `test_treatment_ladder_identity.mjs`, documented in that test's allow-list reason; the independent five-percent evidence-card guard protects the current maximum and does not provide an expected-output fallback.
