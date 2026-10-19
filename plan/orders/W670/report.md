# W670 implementation report

## Steps

1. **Shared short-shape admission — DONE.** Added `planShortShapeSources(requirement)` for `VisualPlanV1` literal/location sources. The query builder and adapter admission now use the same source rule; entity/place prefix checks and exclusion/mode rules remain in place.
2. **Narrow variant failures — DONE.** Invalid variants are skipped into `skippedVariants` with provider, requirement, code, and query. Other variants remain on the provider. The structured-context catch continues to handle other errors. Results expose `skippedVariants`, and the frontier service receives it alongside `skippedProviders`.
3. **Persist planning skips — DONE.** Added optional `planningSkips` to `ProviderPreflightV1`. Provider and variant skips are mapped into that field, including when a frontier service returns its own preflight object.
4. **Archive footage queries — DONE.** The adapter reads the channel moving-footage target once per call. When the target is positive, an untyped requirement can receive one validated video variant from providers whose contracts accept video and another media kind and support `mediaType`. A request that does not resolve to video is skipped with `FOOTAGE_FILTER_UNRESOLVED`. The model-three-dimensional path is unchanged.
5. **Regression test — DONE.** Added `test_p04_variant_admission.mjs` covering archive query admission (including the Las Vegas short shape), video request resolution, adapter skip/persistence wiring, and the injected frontier callback. `test_w495_p04_sourcing.mjs` did not pin the old throw text and was left unchanged.
6. **Rule registry — DONE.** Added the enforced `p04-variant-fail-narrow-and-footage-queries` rule with validator and regression-test entries.
7. **Wiring — DONE.** Registered the test in `GATE_FILES_AUTO` immediately after the Gemini pacing test and added its affected-test mappings for the adapter, shared query builder, schema, and test itself.

## Preflight consumer inspection

Checked `build/tools/lib/p_stage_gates/P04.mjs`, `build/tools/lib/p_retained_adapters.mjs`, `build/tools/p10_lock_compile.mjs`, `build/tools/lib/census_integrity.mjs`, `build/tools/lib/recovery_resolver.mjs`, and `build/tools/lib/provider_preflight_scope.mjs`. None contains an exact-key allow-list, `Object.keys` length check, or deep-equality check for the `ProviderPreflightV1` object. P04 reads `current` and `providers`; the other hits concern separate records, artifact identity, or retained adapters.

## Acceptance

- PASS — `node --check build/tools/lib/p_media_adapters.mjs`
- PASS — `node --check build/tools/lib/query_builders/shared.mjs`
- PASS — `node --check build/tools/test_p04_variant_admission.mjs`
- PASS — `node build/tools/test_p04_variant_admission.mjs`
- PASS — `node build/tools/test_w495_p04_sourcing.mjs`
- PASS — `node build/tools/test_w535_provider_query_profiles.mjs`
- PASS — `node build/tools/test_p04_discovery_routing.mjs`
- PASS — `node build/tools/test_p04_protected_kinds.mjs`
- PASS — `node build/tools/test_p04_model3d_routing.mjs`
- PASS — `node build/tools/test_p04_sourcing_order.mjs`
- PASS — `node build/tools/test_rule_registry.mjs`
- PASS — `node build/tools/test_architecture_regressions.mjs`
- PASS — `git diff --check` clean.
- PASS — `git diff --stat` contains only listed tracked files; the new test and report are also within the listed file set.

No network calls were made. No files outside W670 were changed.
