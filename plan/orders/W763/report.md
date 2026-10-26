# W763 implementation report

## Completion

Implemented `EditRhythmPlanV1` derivation and validation in P07, binding it into allocation and overlay selection, mix repair, and P10 density checks. P12 now adds a section pacing rubric and sends a pacing defect to the existing targeted repair route. Missing rhythm plans fail with `SCHEMA_MISMATCH`.

The new policy and schemas cover measured cut and shot pacing, strategy hero bounds and spacing, audience reading speed, graphics budgets, rest windows, text density, safe areas, repeated lower thirds, and treatment spacing. The Opus rhythm decision carries its route evidence and budget reservation identity. P10 verifies the channel-standard/profile hashes and the strategy/policy against P00's adopted engine tree.

## Validation

- `node build/tools/test_w763_edit_rhythm.mjs` — PASS.
- `node --check` on all changed JavaScript modules — PASS.
- `git diff --check` — PASS.
- `npm.cmd run test:affected -- --base HEAD` — 245 passed, 10 failed out of 255. `test_p_supervisor.mjs` first failed in the pool and passed on its isolated retry.

Failures from the new mandatory-plan contract are `test_p07_base_allocation.mjs`, `test_storyboard_variety.mjs`, `test_w473_unit_reuse.mjs`, `test_w511_media_memory.mjs`, `test_w517_media_fingerprints.mjs`, and `test_w583_p07_p08_unit_errors.mjs`. These call P07 allocation helpers without a plan and now receive the intended typed `SCHEMA_MISMATCH`; the order's file list does not authorize changing these existing tests.

Other affected-suite failures were `test_w358_p00_p03_real.mjs` and `test_w698b_benchmark_binding.mjs` (`CAPABILITY_UNAVAILABLE`: required profile treatments have no qualified entries), `test_w755a_fill_ladder.mjs` (wiring census reports `build/tools/hyperframes_render_cli.mjs` missing from `wiring_census_allowlist.json`), and `test_qualification_identity.mjs` (expected stale treatment qualification identity). The identity test reported actual input hash `2dcbeaa3efdf5532abc5748d4225685f465ab56eaf1e53e3c887e4923c53c02e`, expected `6ede7ccf5546fb2ee64a8b8e92bfd91e85d858e74690ba00444a712a34a43438`. `test_treatment_ladder_identity.mjs` passed when run separately.

## Changed paths

- `build/config/edit_rhythm_policy.json`
- `build/schemas/EditRhythmPlanV1.schema.json`
- `build/schemas/TimelineDensityReportV1.schema.json`
- `build/tools/lib/edit_rhythm.mjs`
- `build/tools/p07_allocate.mjs`
- `build/tools/p07_base_allocation.mjs`
- `build/tools/p07_overlay_resolution.mjs`
- `build/tools/lib/p07_mix_repair.mjs`
- `build/tools/p10_lock_compile.mjs`
- `build/tools/lib/p12_critic_defect.mjs`
- `build/tools/test_w763_edit_rhythm.mjs`
- `plan/orders/W763/report.md`

## Shared registry rows for collection

The order forbids editing these shared files. Add the following when the director collects W763:

- `gate_file_tiers.mjs` (`GATE_FILES_AUTO`): `build/config/edit_rhythm_policy.json`, both new schemas, `build/tools/lib/edit_rhythm.mjs`, and `build/tools/test_w763_edit_rhythm.mjs`.
- `affected_tests.json`: map the policy, schemas, helper, and new test to `build/tools/test_w763_edit_rhythm.mjs`; add that test to the existing mappings for `p07_allocate.mjs`, `p07_base_allocation.mjs`, `p07_overlay_resolution.mjs`, `p07_mix_repair.mjs`, `p10_lock_compile.mjs`, and `p12_critic_defect.mjs`.
- `rule_registry.json`: add an enforced `p07-p10-edit-rhythm-density-and-p12-pacing` row sourced from `plan/orders/W763/W763.opus.md` decisions one through four. Register `createRhythmPlan` and `validateAllocationFitsRhythm` in `p07_allocate.mjs`/`edit_rhythm.mjs`, `produceP10` in `p10_lock_compile.mjs`, the pacing defect contract in `p12_critic_defect.mjs`, and the assertions in `test_w763_edit_rhythm.mjs`.
- The six listed legacy tests need a follow-up fixture update or explicit typed-error assertions. That change is outside this order's file list.

## Execution evidence

- Requested lane model/effort: `gpt-6-luna`, `xhigh` (W763 order). Returned model/effort and exact token usage are unavailable in this execution interface.
- Protocol/authority: Codex execution in the W763 worktree under the delegated W763 order and standing user authorization. No provider completion was called by the implementation session; request/response IDs are unavailable.
- Starting/live HEAD: `325c7889747ce964a715d488d89f8f46a5b0832e`.
- Evidence SHA-256: `build/tools/lib/edit_rhythm.mjs` `9c6f365e14184a0658c8a68bea1ae8682b33aac3adcaca19052fa948627c034b`; `build/schemas/EditRhythmPlanV1.schema.json` `41ee12d1221caef8c9555b1eb8a7037a98d66a4e116aa3e035a88f59a1d622eb`; `build/tools/test_w763_edit_rhythm.mjs` `51670b7376b3e957aa1404180afe25c814a1d3e4ec9399ddc67f8b1b812c2d51`.
- No commit was created.

## Next permitted action

Director collection of W763 and registry integration. No release or channel adoption was run.
