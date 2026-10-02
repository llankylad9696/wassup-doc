I’ll pin this to the existing adapter and contract interfaces, inspect W265’s draft for reusable pieces, and then return only the six requested sections. The key boundary is contract/normalizer work: no routing-policy, live-probe execution, treatment, or Astra/Sol production changes.I’m checking the repository’s current exports and test conventions so the spec names implementable symbols rather than inventing a parallel provider layer.## 1. Decisions: every design choice made, one line each, with reason.

- Make `build/config/provider_contracts.json` authoritative for request, response, query, pagination, rights, media, technical, and error behavior; the inventory currently leaves codec, size, and query limits unknown.
- Preserve W265’s existing endpoint, authentication, response, pagination, and adapter mappings; extend them because W265 is only a starting migration, not a complete `CandidateV2`/`QueryVariantV1` contract.
- Use one canonical normalizer path for every adapter and quarantine malformed records as `PROVIDER_SHAPE_ERROR`; `provider_clients.mjs:343,1330` currently permits provider-specific empty-result behavior.
- Represent field certainty with `fieldStates[field]` values `ABSENT`, `UNKNOWN`, `NOT_APPLICABLE`, `INVALID`, or `VALUE`; never convert `UNKNOWN` into a publishable value.
- Keep `CandidateV2` values flat for adapter compatibility and require `fieldStates` to explain every optional rights, URL, MIME, and technical field.
- Treat `UNKNOWN` or `INVALID` rights, MIME, direct URL, dimensions, duration, codec, or bytes as unusable for production inventory.
- Define `effectiveMaxQueryChars` as `min(documentedMaxQueryChars, engineSafetyCap)` and reject contracts without `documentedMaxQueryChars`.
- Use the approved engine caps: archival/institutional `96`, contemporary stock/audio/video `80`, Poly Haven `48`, NASA 3D `64`, and logo domains `253`.
- Preserve protected entity, essential place, evidence-required era, and all negative-context exclusions in every query variant and widening operation.
- Mark `trove`, `gpt-image-2-codex`, `ai33`, `deepseek`, and `alibaba` explicitly `INELIGIBLE` or `DISABLED`; retain their registry entries without dispatching them.
- Keep `fixture-local` enabled only for reserved synthetic fixtures and set its rights value to `synthetic-fixture-no-rights`; such candidates must fail publishability.
- Make error classes exactly `SCHEMA_MISMATCH`, `MISSING_FIELD`, `AUTH_UNAVAILABLE`, `RATE_LIMIT`, `TRANSPORT_FAILURE`, `PROVIDER_SHAPE_ERROR`, `UNKNOWN_RIGHTS`, `TECHNICAL_REJECT`, `RELEVANCE_REJECT`, `NO_COVERAGE`, `CAPABILITY_UNAVAILABLE`, `QUOTA_EXHAUSTED`, `RENDER_FAILURE`, `QA_FAILURE`, and `STALE_CHECKPOINT`.
- Do not modify provider routing, model routing, treatment policy, or live-probe execution; production remains Opus 5.5 and Luna only, with no Astra or Sol route.
- Do not add `xhigh` or `max` effort settings; this order has no model call.
- Treat the direct schema test and fixture-local tests as lane tests; run the complete adapter and live-probe suites only at Director integration because provider-key and child-process access are unavailable in lanes.

## 2. Files: each file to create/modify (real repo paths; tests are build/tools/test_*.mjs direct node files), and for each the exact functions/exports/config keys to add or change, with signatures and JSON schema fields.

- `build/config/provider_contracts.json`: extend every existing provider entry with `contractVersion: "ProviderContractV2"`, `routeState`, `request`, `query`, `response`, `pagination`, `rights`, `media`, `technical`, `normalization`, and `errors`; add top-level `engineSafetyCaps` and `errorClasses`; retain W265 endpoint/auth/response mappings; require `documentedMaxQueryChars`, `supportedFilters`, `acceptedMediaKinds`, `querySerialization`, `itemsPath`, `recordIdPath`, `sourcePageUrlPath`, `directMediaUrlPaths`, `rightsPaths`, `mimePaths`, `codecPaths`, `dimensionPaths`, `durationPaths`, and `pagination` for every dispatched provider.
- `build/tools/lib/provider_contracts.mjs`: create exports `loadProviderContracts(filePath = "build/config/provider_contracts.json") -> ProviderContractRegistryV2`, `getProviderContract(registry, providerId) -> ProviderContractV2`, `validateProviderContract(contract) -> { ok: boolean, errors: string[] }`, `computeEffectiveMaxQueryChars(contract) -> number`, and `buildQuery(contract, requirement, providerCapability, wideningLevel, pageCursor) -> QueryVariantV1`; reject missing documented limits, unsupported filters, missing response paths, and unknown route states.
- `build/tools/lib/provider_clients.mjs`: change adapter dispatch to call `buildQuery(...)` and `normalizeCandidate(...)`; export `buildQuery`, `normalizeCandidate(providerId, rawRecord, context) -> CandidateV2 | ProviderShapeError`, `normalizeProviderResponse(providerId, rawResponse, context) -> { candidates: CandidateV2[], pagination: PaginationState, errors: ContractError[] }`, and `classifyProviderError(error, contract) -> ContractError`; emit a typed error when normalization produces zero candidates from a nonempty provider response.
- `build/tools/lib/providers/archival_sources.mjs`: update Wikimedia, Commons agency, LOC, Internet Archive, DPLA, NARA, NOAA, USGS, and USGS 3DEP adapters to pass contract paths and field-state metadata into the canonical normalizer; preserve source page, direct media, rights evidence, provider record ID, and raw response hash.
- `build/tools/lib/provider_normalizer.mjs`: create the shared normalizer export `normalizeField(rawValue, descriptor) -> { state: FieldState, value?: unknown }`, `normalizeCandidateRecord(providerId, rawRecord, contract, context) -> CandidateV2 | ProviderShapeError`, and `quarantineMalformedRecord(providerId, rawRecord, code, details) -> ContractError`; enforce `ABSENT`, `UNKNOWN`, `NOT_APPLICABLE`, `INVALID`, and `VALUE`.
- `build/schemas/CandidateV2.schema.json`: add JSON Schema draft 2020-12 with required fields `candidateId`, `contentHash`, `providerId`, `providerRecordId`, `requirementIds`, `kind`, `sourcePageUrl`, `directMediaUrl`, `mediaType`, `mime`, `bytes`, `width`, `height`, `durationMs`, `frameRate`, `codec`, `colorSpace`, `audioChannels`, `license`, `rightsUri`, `rightsEvidence`, `creator`, `credit`, `retrievedAt`, `queryVariantId`, `rawResponseHash`, `normalizedFromSchemaVersion`, and `fieldStates`; use `null` for non-`VALUE` fields, require `fieldStates` keys for every nullable field, allow kinds `video`, `still`, `document`, `archival`, `map`, `model3d`, `chart-data`, `music`, `sfx`, `hyperframes-option`, `owned-asset`, and `generated-capability-cache`, and forbid additional properties.
- `build/schemas/QueryVariantV1.schema.json`: add required fields `providerId`, `requirementId`, `variantId`, `queryKey`, `endpoint`, `params`, `queryText`, `providerFilters`, `mediaKinds`, `rightsFilters`, `eraPlaceDateFilters`, `pageSize`, `cursor`, `paginationStyle`, `effectiveMaxQueryChars`, `wideningLevel`, `protectedContext`, and `contractHash`; require `queryText.length <= effectiveMaxQueryChars`, `pageSize >= 1`, and `paginationStyle` to be `page`, `offset`, `cursor`, `link`, or `none`; forbid additional properties.
- `build/tools/test_provider_contract_schema.mjs`: create direct-node assertions for registry shape, all required contract keys, effective query limits, complete CandidateV2 and QueryVariantV1 validation, field-state invariants, and rejection of undocumented provider fields.
- `build/tools/test_provider_contract_fixtures.mjs`: create direct-node fixture tests for `fixture-local`, malformed response records, missing rights, missing MIME, invalid direct URLs, invalid technical values, empty normalized responses, pagination, and disabled-provider dispatch.
- `build/test/provider_contract_schema.test.mjs`: create a direct compatibility entry point that imports and runs `build/tools/test_provider_contract_schema.mjs`, satisfying the order’s named acceptance path without spawning a child process.
- `build/tools/test_provider_contracts.mjs`: retain and extend the existing adapter contract suite with CandidateV2, QueryVariantV1, rights, MIME, codec, dimensions, duration, direct URL, pagination, and typed-error assertions; this suite is Director integration-only.

## 3. Steps: ordered, mechanical implementation steps.

1. Copy the existing provider registry and W265 contract fields without changing provider enablement, endpoints, authentication labels, or route policy.
2. Add the top-level error enum and engine safety caps to `provider_contracts.json`.
3. Add the required contract sections and exact response/path descriptors to every existing provider entry, using adapter behavior in `provider_clients.mjs` and `archival_sources.mjs` as the migration source.
4. Set `routeState` to `QUALIFIED` only for currently enabled providers with complete contracts; set disabled or unqualified routes to their explicit `DISABLED` or `INELIGIBLE` state.
5. Implement `provider_normalizer.mjs` and make every adapter return either a complete `CandidateV2` or a typed quarantine error.
6. Add `fieldStates` to every normalized candidate and preserve `null` values for all non-`VALUE` fields.
7. Reject unknown rights, MIME, direct URLs, and technical fields from publishable candidate output while retaining the candidate and rejection reason.
8. Implement `computeEffectiveMaxQueryChars` and reject any contract without a documented provider limit.
9. Implement `buildQuery` with provider-specific serialization, structured filters, pagination, protected context, canonical `queryKey`, and the approved safety cap.
10. Update `provider_clients.mjs` and `archival_sources.mjs` to use contract paths for item extraction, direct URLs, rights, MIME, codec, dimensions, duration, and pagination.
11. Ensure empty normalization from a nonempty response emits `PROVIDER_SHAPE_ERROR`; an actual empty provider page emits the contract’s typed no-result/error classification.
12. Add the schema and fixture tests, then run them directly with Node.
13. Extend the existing adapter contract suite; leave live probes and all child-process suites for Director integration.
14. Verify the diff contains no changes to `build/config/llm_routing.json`, provider routing policy, treatment registry, Astra/Sol production routes, or effort settings.

## 4. Tests: each test file, its cases and the exact assertions; which suites the director runs at integration (child-process suites fail with spawn EPERM inside lanes).

- `build/tools/test_provider_contract_schema.mjs`: assert every registry provider has the required contract sections; assert every dispatched provider has `documentedMaxQueryChars`, `supportedFilters`, `acceptedMediaKinds`, response paths, rights paths, technical paths, pagination, and error mappings; assert `effectiveMaxQueryChars === Math.min(documentedMaxQueryChars, engineSafetyCap)`; assert a query exceeding the effective limit fails; assert a query missing protected context fails; assert valid CandidateV2 and QueryVariantV1 objects pass; assert missing required fields, extra fields, unknown route states, unknown rights values, and invalid pagination fail.
- `build/tools/test_provider_contract_fixtures.mjs`: assert a valid `fixture-local` record normalizes with `fieldStates.rightsEvidence === "VALUE"` and `license === "synthetic-fixture-no-rights"`; assert fixture candidates are rejected as publishable; assert missing rights becomes `UNKNOWN_RIGHTS`; assert missing MIME, direct URL, dimensions, duration, or codec becomes the corresponding non-`VALUE` state and is unusable; assert malformed records produce `PROVIDER_SHAPE_ERROR`; assert empty normalization from a nonempty fixture response produces a typed error; assert completed cursors are preserved; assert `trove`, generated-image, AI33, DeepSeek, and Alibaba routes are not dispatched.
- `build/test/provider_contract_schema.test.mjs`: assert the imported canonical schema test returns exit-equivalent success without spawning a process.
- `build/tools/test_provider_contracts.mjs`: assert each enabled adapter maps its declared item path, record ID, source page, direct URL, rights, MIME, dimensions, duration, codec, and pagination into CandidateV2; assert raw response hashes and query variant IDs are present; assert malformed and unsupported records are quarantined; assert `fixture-local` rights never pass production eligibility.
- Director integration must run `node build/tools/test_provider_contracts.mjs`, one-request live probes for every enabled provider, and the full provider pagination/download/normalization suite with provider keys supplied only to the Director.
- Director integration must also run any child-process suites such as `build/tools/test_architecture_regressions.mjs` and `build/tools/test_execution_blueprint.mjs`; lanes must not be judged on those suites because their `spawn` calls fail with `EPERM`.

## 5. Acceptance: the commands that must pass and the report line `WNNN-READY-TO-SHIP: yes|no`.

Required lane commands:

```sh
node --check build/tools/lib/provider_contracts.mjs
node --check build/tools/lib/provider_normalizer.mjs
node --check build/tools/lib/provider_clients.mjs
node --check build/tools/lib/providers/archival_sources.mjs
node build/tools/test_provider_contract_schema.mjs
node build/tools/test_provider_contract_fixtures.mjs
node build/test/provider_contract_schema.test.mjs
```

The lane is ready only when all commands pass, all existing provider contract JSON parses, every dispatched provider has a complete contract, no unknown rights/MIME/direct URL/technical value is publishable, and the diff contains no routing or model-policy changes.

Director integration additionally must pass:

```sh
node build/tools/test_provider_contracts.mjs
```

followed by the provider live-probe and full child-process suites listed in Section 4.

`W286-READY-TO-SHIP: yes|no`

## 6. Out of scope.

- Live probe implementation or execution inside the Luna lane; the Director supplies keys and runs probes at integration.
- Provider routing policy, query-provider priority, fallback policy, or production model routing.
- Any Astra, Sol, Gemini, Opus, Luna, or effort configuration change.
- Candidate relevance scoring, inventory gates, storyboard allocation, treatment qualification, 3D reachability, rendering, audio planning, or delivery verification.
- Unknown-rights acceptance or conversion of thumbnails/previews into final media.
- Rewriting provider adapters beyond contract-path extraction, normalization, pagination, and typed error handling.
- Changes to `build/config/llm_routing.json`, `build/config/treatment_registry.json`, `build/config/provider_registry.json`, or production execution maps.
