# W767b implementation report

## Work identity

- Order: W767b; checkout: `.worktrees/W767b`.
- Requested route: `gpt-6-luna`, xhigh. Returned model/effort, route protocol, authority mode, request/response IDs, and exact usage: unavailable in this session.
- Startup identity: HEAD `269d9af2570658c642ed37bfdd9d0481b78a8eb4`; clean worktree before edits. The cursor is idle and `contextFiles.requiredNow` is empty. Per this order, the packet runtime HEAD mismatch is expected and is not a blocker. No resume or production action was run.

## Profile consumer census

P00 exports `resolveApprovedProfile` and `loadBoundP00Context`; later P stages receive the frozen profile through `context.profile`, bound by `runConfig.profileHash` and the selected profile hash. The initial handoff search found the rule-field consumers below; a subsequent full-tree check found the P03 verifier at the end of this list before that consumer was edited:

- `build/tools/p03_requirements.mjs:581-582` — P03 translates essential/optional rules into treatment requirements.
- `build/tools/p03_requirements.mjs:682,692` — P03 reads root `globalLimits` for per-shot treatment capacity.
- `build/tools/p03_requirements.mjs:697` — P03 reads per-rule preferred IDs when balancing treatment floors.
- `build/tools/lib/p_readiness.mjs:184` — essential-rule treatment qualification surfaced for P03/P10/P11.
- `build/tools/lib/treatment_ranking.mjs:129` — V2 forbidden-rule treatments; P07 fit filtering.
- `build/tools/lib/treatment_ranking.mjs:147` — per-rule `preferredTreatmentIds` affects P07 fit.
- `build/tools/lib/treatment_ranking.mjs:165` — essential-rule qualification validation.
- `build/tools/lib/treatment_ranking.mjs:252` — P07 rule lookup built from essential/optional rules.
- `build/tools/lib/treatment_ranking.mjs:253` — P07 already reads V3 treatment-family weights.
- `build/tools/lib/p_stage_gates/P03.mjs:11` — P03 shot-plan verification reads the profile's `globalLimits` to replay the frozen shot cap; changed to V3 `guardrails.globalLimits` with the V2 path retained.

These are the runtime field consumers found through the P00 context handoff. V2-specific schema/build/validation code and tests are migration/compatibility paths, not frozen P-stage consumers.

## Implementation

- P00 now resolves approved ChannelProfileV3 with `validateChannelProfile` against the current freshness policy; V2 keeps the existing schema and approval checks. P00 revalidates V3 against the live capability snapshot and writes the selected `profileHash` into the frozen run identity.
- P03 validates V3 against the current policy and frozen registry snapshot, derives no V2 essential/optional-rule mandates, and reads shot limits from `guardrails.globalLimits`. The P03 stage gate now uses that same V3 guardrail when replaying the frozen shot plan. V2 requirement and limit behavior is unchanged.
- P07 consumes V3 treatment-family weights and `guardrails.avoids`; its V2 rule-based preference, ban, and qualification logic remains available. Readiness projects V3 menu treatments as optional and does not treat V3 guardrails as requirements.
- `channel_profile.mjs migrate --channel <slug> --channel-root <dir>` is a dry run by default. `--apply` explicitly writes the selected V3 profile into the channel config via the tool's atomic writer. The tool checks channel/profile identity, current policy validity, and carries the existing `userApproval` statement, approval date, and content hash unchanged.
- The new lifecycle fixture exercises approved V2 and V3 P00, dry-run and apply migration against a temporary fixture, P03 requirements, P07 weighting and guardrail exclusion, and changed P00 identity after a V3 format-menu edit. It writes no channel-owned files.

## Validation and migration comparison

- PASS: `node build/tools/test_w767b_v3_lifecycle.mjs`.
- PASS: `node build/tools/test_w767_channel_freshness.mjs`.
- PASS: `node build/tools/test_channel_profile_validator.mjs`.
- PASS: `node build/tools/test_p03_requirements.mjs`.
- PASS: `node build/tools/test_treatment_ranking.mjs` (13 subtests).
- `npm.cmd run test:affected -- --base HEAD`: 250 passed, 2 failed out of 252 selected. The two failures match the W751d-owned catalog qualification/requalification boundary:
  - `build/tools/test_w358_p00_p03_real.mjs`: its P03 fixture had zero qualified candidates for the primary beat visual (`NOT_QUALIFIED: 62`), so the required base visual cannot be derived. This is a treatment-qualification availability failure; W751d owns the current qualification and requalification boundary, which fails closed when no valid qualification is selectable.
  - `build/tools/test_w698b_benchmark_binding.mjs`: the P00 fixture could not find a qualified treatment for `essential-4648bc29d2df`; its temporary project had no catalog qualifier implementation and no selectable qualified catalog item. This is the same W751d qualification dependency.
- The affected runner emitted trace-incomplete warnings for four harness tests (`test_p_stage_trace_paths_only`, `test_provider_qualification_genesis`, `test_resume_anytime`, and `test_title_safe_containment`); their final test outcomes were PASS. The runner also completed its prescribed trace-race reruns. No W767b test failed.
- Titanic Works live-channel dry run was read-only: the generated V3 profile hash is `671ff969f8a5a4ac7200bd7ea8d1ad513c68ada2ffa28179181505542900f98c`, matching the reviewed proposed profile. Deep comparison found zero differing paths; timestamp fields also matched. `applied:false`; no live channel file was changed.

## Changed paths and hashes

- `build/tools/channel_profile.mjs` — `EF8B5EAEC312902E16BBF316D443FFCCFCFE5BD4E103BEEEB40B4E39DE0FEE9A`
- `build/tools/lib/p00_context.mjs` — `D8F66687D1692D87C680E9B79D3931BB0BD0DD255675D5AD3140F90C427DBBE8`
- `build/tools/lib/p_readiness.mjs` — `6FB7EDB10DD638F2A41CC38CC119019CDEC499C0BEBE4E6F3D09DDB4E8C5AC34`
- `build/tools/lib/treatment_ranking.mjs` — `1E02ECB2088F3AED8B1DC540841EA17C0DB625C857A93BDB82C3D026257D1797`
- `build/tools/lib/p_stage_gates/P03.mjs` — `E8D7E5BA5B2C77DC6589A5106B9C817C4DA4FFF55308CC29BAB036A0569E9027`
- `build/tools/p00_bind_qualify.mjs` — `557B9339612E9BF46ED7468E5208A5BBBCD16E49FFE2355DD6003D6BE6A1EBD8`
- `build/tools/p03_requirements.mjs` — `7B99F46D08A44301887C64E5A5E985416A6D330BFECDC346D9CCA413B9A0006B`
- `build/tools/test_w767b_v3_lifecycle.mjs` — `1FB26AFB69947FED89F5EBC4F9A6BD2FC172470E16C2AC325D09CD5988205FA1`
- `plan/orders/W767b/report.md` — report artifact; hash omitted to avoid self-reference.

The tracked `git diff --stat` covers the seven modified engine source files above. The lifecycle test and this report are new, untracked work-order artifacts and are visible in `git status --short`.

## Shared-file rows

- `build/tools/lib/gate_file_tiers.mjs` (not edited): add the lifecycle test to the W767 profile/freshness tier and include its bound consumers: `channel_profile.mjs`, `p00_context.mjs`, `p00_bind_qualify.mjs`, `p03_requirements.mjs`, `lib/p_stage_gates/P03.mjs`, `lib/p_readiness.mjs`, and `lib/treatment_ranking.mjs`.
- `build/config/affected_tests.json` (not edited): map each of those changed implementation paths to `test_w767b_v3_lifecycle.mjs`; retain the relevant existing channel-profile, P00/P03, readiness, and treatment-ranking tests on their respective source rows. Keep `test_w767_channel_freshness.mjs` on the freshness policy/schema/validator rows.
- `build/config/rule_registry.json` (not edited): extend `channel-recognizable-never-templated` enforcement with `resolveApprovedProfile` in `p00_context.mjs`, `deriveVisualRequirementSet` in `p03_requirements.mjs`, `rankEpisodeTreatments` in `treatment_ranking.mjs`, and the lifecycle regression test covering V2 compatibility, V3 P00 binding, menu weighting, and guardrails.

## Blockers and next permitted action

- No implementation blocker. The only affected-suite failures are the W751d qualification-dependent fixture cases listed above.
- Titanic Works remains on V2 because the channel dry run was not applied. The next permitted action is a separate explicit `channel_profile.mjs migrate --apply` invocation when the operator chooses to adopt the reviewed migration; this work order does not apply it.
- No commit, production resume, release synchronization, publish, or write outside this worktree was performed. Requested/returned model metadata, route protocol, authority mode, request/response IDs, and exact model usage were unavailable from this session.


