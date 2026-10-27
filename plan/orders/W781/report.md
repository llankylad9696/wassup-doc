# W781 implementation report

## Result

Removed Agent.Space and Twelve Labs from active engine routes, provider policy, code paths, fixtures, and route tests. The only enabled generated-image route is the Codex subscription route. No `production/` file changed. The tracked diff contains eighty paths, all under `build/`; no commit was created.

The exact requested search still finds references in immutable historical records as well as historical schema enums. Those records are enumerated below. They were left byte-for-byte intact because release tracesets are content-addressed evidence and the audit snapshots bind recorded source revisions and hashes. Thus the active implementation is clear of these providers, but the literal requirement of zero matches outside schemas is not met while those immutable records remain.

## Remaining routes

| Route group | Order and models |
| --- | --- |
| Generated images | `codex-in-house` only: `codex-subscription` / `gpt-image-2`. `ai33-api` and `pollinations-api` remain disabled and are not in `routeOrder`. |
| Production Luna tasks | Account order `codex-a`, `codex-b`, `codex-c`; provider `codex-subscription`, model `gpt-6-luna`. Exhaustion pauses at a checkpoint. |
| Editorial model options | One model, `claude-opus-5-5`, for `p03-visual-plan`, `p07-base-allocation`, `p07-overlay-resolution`, `p08-gap-resolution`, and `p09-audio-selection`. |
| Bounded workers | `codex-a`, then `codex-b`; both use `codex-subscription` / `gpt-6-luna`. |
| Supervisor | `codex-subscription` / `gpt-6-luna`. |

The other configured LLM tasks continue to use their existing Claude-local or Gemini routes; five editorial tasks are selected through the editorial option group above. Agent.Space is absent from active provider registrations, route configuration, capability policy, and fallback order.

## File inventory

Every changed path is listed below. Paths sharing a row received the described related change.

| Files | Change |
| --- | --- |
| `build/config/provider_registry.json`; `build/config/provider_capabilities.json`; `build/config/provider_rate_limits.json`; `build/config/provider_docs_audit.json` | Removed Agent.Space and Twelve Labs provider registrations, model/capability rows, rate-limit policy, and documentation/canary contracts. |
| `build/config/provider_specs/twelve-labs.json` | Deleted the Twelve Labs provider specification. |
| `build/config/generated_image_profile.json` | Removed the Agent.Space image route and made Codex the sole enabled route. |
| `build/config/llm_routing.json` | Removed Agent.Space model discovery, production overflow account, and obsolete enablement flags; retained only configured Codex accounts for Luna routing. |
| `build/config/worker_orchestration.json` | Removed the Agent.Space worker/provider route; retained the configured Luna worker routes. |
| `build/config/failure_policy.json`; `build/config/channel_doctor_checks.json` | Removed provider-specific failure and doctor checks for the deleted services. |
| `build/config/affected_tests.json` | Removed entries for deleted provider tests and image generator; retained the generic provider test mapping. |
| `build/gen.mjs` | Removed generation support for the deleted provider-specific artifact. |
| `build/schemas/BeatAllocationV1.schema.json`; `build/schemas/GapResolutionV1.schema.json`; `build/schemas/OverlayResolutionV1.schema.json`; `build/schemas/PAudioSelectionV1.schema.json`; `build/schemas/PIndependentReviewSetV1.schema.json`; `build/schemas/PIndependentReviewV1.schema.json`; `build/schemas/PLunaRouteEvidenceV1.schema.json`; `build/schemas/PipelineArtifactSetV1.schema.json`; `build/schemas/TerminalGapLedgerV1.schema.json` | Marked the retained Agent.Space enum values as historical/read-only compatibility values; active route policy no longer emits them. |
| `build/schemas/PipelinePolicyV1.schema.json` | Removed the obsolete `agentSpaceEnabled` policy field. |
| `build/tools/audit_all.mjs`; `build/tools/audit_layout.mjs`; `build/tools/audit_render_signature.mjs` | Removed provider-specific audit/route assumptions. |
| `build/tools/auto_repair_runner.mjs`; `build/tools/autopilot.mjs`; `build/tools/lib/auto_repair_dispatch.mjs`; `build/tools/lib/automatic_repair.mjs` | Removed Agent.Space dispatch, fallback, and repair branches while preserving the remaining configured route handling. |
| `build/tools/lib/agent_space_client.mjs` | Deleted the Agent.Space client. |
| `build/tools/generate_image_agentspace.mjs` | Deleted the Agent.Space image-generation entry point. |
| `build/tools/lib/delivery_integrity.mjs`; `build/tools/lib/p_route_clients.mjs`; `build/tools/lib/p_editorial_options.mjs`; `build/tools/lib/p_luna_routes.mjs` | Removed deleted-provider route and evidence handling; kept the Codex and configured editorial paths. |
| `build/tools/lib/generated_image_route_policy.mjs`; `build/tools/package_thumbnails.mjs`; `build/tools/prepare_gpt_image_prompt.mjs`; `build/tools/run_generated_residuals.mjs` | Removed Agent.Space image selection and caller support; image generation now resolves through the Codex route. |
| `build/tools/lib/llm_client.mjs`; `build/tools/lib/llm_limits.mjs`; `build/tools/lib/http.mjs` | Removed Agent.Space transport, limits, and provider-specific HTTP handling. |
| `build/tools/lib/maintenance_catalogs.mjs`; `build/tools/lib/maintenance_routes.mjs`; `build/tools/refresh_capabilities.mjs` | Removed deleted-provider maintenance catalog, route, and capability-refresh entries. |
| `build/tools/lib/provider_contract_watch.mjs` | Removed both provider contracts and canaries; changed Pollinations’ disabled-image explanation to the route-neutral `image-generation-route-not-registered`. |
| `build/tools/lib/gate_file_tiers.mjs` | Removed tier rows for deleted provider-only files. `build/config/rule_registry.json` had no deleted-file enforcement row and was not changed. |
| `build/tools/resume_audit.mjs`; `build/tools/run_preflight.mjs` | Removed stale Agent.Space route wording and provider checks. |
| `build/tools/fixtures/adopted_provider_channel.mjs`; `build/tools/fixtures/w358_real/production/jobs/titanic-works-v1/job.json` | Removed provider-specific fixture configuration and capability data. |
| `build/tools/legacy/test_autopilot_supervisor_s_stage.mjs`; `build/tools/legacy/test_channel_doctor.mjs`; `build/tools/legacy/test_maintenance_daily.mjs`; `build/tools/legacy/test_shared_rename_retry.mjs` | Updated retained legacy tests to use provider-neutral route expectations and remove deleted-provider fixture cases. |
| `build/tools/test_agent_space_route.mjs` | Deleted the Agent.Space route test. |
| `build/tools/test_architecture_regressions.mjs`; `build/tools/test_auto_repair_runner.mjs`; `build/tools/test_build_delegation.mjs`; `build/tools/test_channel_init_portability.mjs`; `build/tools/test_codex_image_route.mjs`; `build/tools/test_hardening_harness.mjs` | Updated architecture, repair, delegation, initialization, image-route, and hardening assertions for the remaining routes. |
| `build/tools/test_p_editorial_options.mjs`; `build/tools/test_p_editorial_provenance.mjs`; `build/tools/test_p_luna_routes.mjs`; `build/tools/test_p_supervisor.mjs` | Updated editorial, provenance, Luna, and supervisor route tests to exclude Agent.Space and exercise the configured Codex/Opus routes. |
| `build/tools/test_production_model_routes.mjs`; `build/tools/test_production_readiness_registry.mjs`; `build/tools/test_production_routing.mjs`; `build/tools/test_provider_contracts.mjs`; `build/tools/test_provider_qualification_release.mjs` | Updated route, readiness, contract, and qualification tests for the removed providers and remaining provider registry. |
| `build/tools/test_resume_anytime.mjs`; `build/tools/test_retention_thumbnail.mjs`; `build/tools/test_validate_architecture_image_route.mjs` | Updated resume, thumbnail, and architecture-image checks for the Codex-only active image route. |
| `build/tools/test_w22c_providers.mjs`; `build/tools/test_w23_i_integration.mjs`; `build/tools/test_w358_p04_p06_real.mjs`; `build/tools/test_w545_engine_rules.mjs`; `build/tools/test_w698c_run_preflight.mjs`; `build/tools/test_worker_orchestration.mjs` | Removed provider-specific expectations while retaining generic provider, Claude bridge, integration, engine-rule, preflight, and worker-orchestration coverage. |

## Search result and retained historical references

After the active-source changes, the requested command

```text
git grep -n -i -e agent-space -e agentspace -e agent_space -e twelve-labs -e twelvelabs -- build production
```

returns **2,035 lines across 1,965 files**:

- **1,953** immutable `build/releases/tracesets/*.json` release tracesets. They preserve their historical provider records and their content-addressed identities.
- **3** `build/audit/*.json` historical snapshots: `global_inventory.json`, `global_inventory_corrected_002.json`, and `provider_qualification_release.json`. Their recorded source revisions, artifact hashes, or qualification evidence describe the older provider state.
- **9** historical compatibility schemas listed above. The retained enum values are documented as read-only and are not emitted by current routes.
- **0** other files. In particular, there are no remaining active references in source modules, current configuration, or `production/`.

The historical tracesets and audits are the remaining conflict with the order’s literal zero-reference condition. Rewriting or deleting them would alter retained historical evidence, so they were preserved and reported rather than silently invalidated.

## Verification

The eight required focused tests passed:

- `node build/tools/test_production_model_routes.mjs`
- `node build/tools/test_production_routing.mjs`
- `node build/tools/test_provider_contracts.mjs`
- `node build/tools/test_provider_contract_watch.mjs`
- `node build/tools/test_codex_image_route.mjs`
- `node build/tools/test_p_luna_routes.mjs`
- `node build/tools/test_rule_registry.mjs`
- `node build/tools/test_architecture_regressions.mjs`

`npm.cmd run test:affected -- --base HEAD` completed with **392 passed / 13 failed** (exit 1), so the full affected suite did not pass. The command output identified a pool flake in `test_pool_slice_stream` (it passed when run alone), `CACHE_TRACE_INCOMPLETE` warnings in temporary/media/shell fixtures, and visible failures in `test_w358_p00_p03_real` (`CAPABILITY_UNAVAILABLE`), `test_w593_lineage_incremental.mjs` (`ETIMEDOUT`), `test_w751a_catalog_index.mjs` (derived-data-slot assertion), and `test_w769_remotion_catalog.mjs` (`ETIMEDOUT`). The initial output was truncated before all thirteen failure names were recoverable.

A separate diagnostic rerun of the 23 cache-planned tests, with cache and ledger writes disabled, ran under heavy pool load and reported 8 passed / 15 failed. The failures were `test_affected_tests_pool.mjs`, `test_data_source_router.mjs`, `test_p_data_values.mjs`, `test_p_supervisor.mjs`, `test_p12_gemini_integration.mjs`, `test_provider_profiles.mjs`, `test_retention_thumbnail.mjs`, `test_treatment_ranking.mjs`, `test_undefined_identifiers.mjs`, `test_w358_p00_p03_real.mjs`, `test_w593_lineage_incremental.mjs`, `test_w751a_catalog_index.mjs`, `test_w769_remotion_catalog.mjs`, `test_w771_catalog_harness.mjs`, and `test_w777_chapter_motion_intent.mjs`. This diagnostic run is not the acceptance run and its additional failures are not attributed to W781 without isolated evidence. The capability-unavailable result in `test_w358_p00_p03_real.mjs` is the identified pending capability qualification/requalification blocker.

`git diff --check` passed. All tracked diff paths are under `build/` (80 files; 218 insertions, 823 deletions); no tracked `production/` path changed. A pre-existing untracked `build/.tmp-p04-scale-large-limited-7uz0NH/` directory was left untouched.

## Execution metadata

- Work order: W781
- Completion: active provider removal and route/test updates are complete; immutable historical records remain as described above.
- Requested model/effort: `gpt-6-luna`, xhigh. Returned model/effort: exact runtime model telemetry unavailable for this local code-edit session.
- Protocol/authority mode: Codex worktree execution host following the Opus-dispatched Luna order; no authority transfer occurred.
- Request/response identifiers: unavailable. Exact token usage: unavailable.
- Changed paths: `build/` only; 80 tracked paths.
- Evidence SHA-256: build diff `bd125222bb06b69d0a8a7b75e3a7fea693f30e327e63cecc14cfc74eb00c61e6`; `generated_image_profile.json` `f21415f19123b5e0863637dcf490b9f99d98b665023186304d458b6ba5c6861e`; `llm_routing.json` `0c20d68946f9153395d9706f92f5dff133a21964ef9db309d025d1d5702fc679`.
- Commit: none, as instructed.
- Next permitted action: director review of this report and the diff; no production run, release adoption, push, or publication was performed.
