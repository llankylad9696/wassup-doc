# W753e implementation report

## Result

Applied the W753a P04, P08, P10 and P11 hooks; enabled and registered the W753d GeoNames and Sketchfab adapters; and added the shared gate-tier and affected-test rows. Added `test_w753e_collection.mjs` with injected catalog, look, work-order and router fixtures.

The implementation is in place, but the requested acceptance set is not green. Four existing tests encode assumptions that conflict with this collection or do not include the new provider contract in their fixture. They are outside the ordered file list, so they were left unchanged. Details and a scope question are below.

## Execution

- Order: W753e; base HEAD `730baf6dc4c9866a179ac185462c878b074ed974`.
- Requested route: `gpt-6-luna`, xhigh. Returned model/effort and usage were unavailable in this execution context; execution host: Codex.
- No paid provider calls or live probes were intentionally initiated by this order.
- No commit was made.

## Changes

- P04 merges injected spatial catalog candidates after the shot-bank merge and before current-rights projection.
- P10 applies the look layer after the final enhancement rebind. P11 adds the validated grade only to visual media styling.
- P08 synchronizes transparent-image work orders after final resolution and before output publication; missing generated-residual bindings fail closed.
- Enabled the registry's qualified `keyed-free` cost class and `api-key`/`username` auth classes. Added the qualified GeoNames and Sketchfab rows and provider contracts from W753d. The router registers both adapters and passes the current requirement profile to GeoNames.
- Added AUTO-tier coverage for the W753a, W753b and W753d modules/tests. Added affected-test mappings for the three reports and the W753e collection test.

W753b's completion report did not contain the shared gate-tier rows required by its order. The narrow coverage used here maps each of its eight adapters and its shared offline test to `test_w753b_data_adapters.mjs`, and adds that test to the provider-contract mapping.

## Validation

| Command | Result |
| --- | --- |
| `node build/tools/test_w753e_collection.mjs` | PASS, four fixture cases |
| `node build/tools/test_w753a_wiring.mjs` | FAIL: its old P08 assertion requires that no transparent-image hook exists |
| `node build/tools/test_w753b_data_adapters.mjs` | PASS, ten cases |
| `node build/tools/test_w753d_keyed_adapters.mjs` | PASS |
| `node build/tools/test_data_source_router.mjs` | FAIL: four assertions assume GeoNames remains disabled or that only free unauthenticated routes are enabled |
| `node build/tools/test_p_data_values.mjs` | FAIL: its model3d fixture expects `NO_ENABLED_SOURCE`, while Sketchfab is now enabled and returns `NOT_RESOLVED` |
| `node build/tools/test_architecture_regressions.mjs` | PASS |
| `npm.cmd run test:affected -- --base HEAD` | FAIL, 244 passed / 4 failed |

The four affected-suite failures were `test_data_source_router.mjs`, `test_p_data_values.mjs`, `test_p_recovery_memo_closed.mjs`, and `test_w753a_wiring.mjs`. The recovery-memo fixture reports that its copied provider-contract document lacks `geodataProviders.geonames`. The other failures are the stale expectations described above.

The P04, P08, P10 and P11 focused fixtures also passed: `test_p03_p06_pipeline.mjs`, `test_p04_discovery_routing.mjs`, `test_p04_model3d_routing.mjs`, `test_p08_gap_resolution.mjs`, `test_render_graph_compile.mjs`, `test_p11_render_route.mjs`, and `test_p07_p11_pipeline.mjs`. `test_rule_registry.mjs` passed with 408 rules.

**Transport caveat:** the existing `test_p_data_values.mjs` model3d case does not inject a recorded transport. With Sketchfab enabled, that case can reach the adapter's default HTTP path if credentials are available. The direct acceptance command and affected-suite runs executed this test four times. No provider request receipt is emitted by that fixture, and the provider rate-limit state contains no retained request record, so I cannot establish from its evidence whether those invocations made external requests. I stopped repeating tests after identifying this. The collection test itself uses injected transports only.

## Scope question

Should a follow-up order include updates to `test_w753a_wiring.mjs`, `test_data_source_router.mjs`, `test_p_data_values.mjs`, and the `test_p_recovery_memo_closed.mjs` fixture so their assertions and copied contracts match the newly enabled routes? A recorded transport should also be injected into the P data-values model3d case to keep it offline. Those files are outside W753e's allowed list, while the acceptance criteria require their commands to pass.

## Evidence

- `git diff --check` was run after implementation and passed.
- `test_w753e_collection.mjs` exercises a spatial catalog loader fixture, a deterministic media-only look fixture, an isolated P08 work-order store, and an injected GeoNames adapter at the router seam.
- SHA-256 `build/tools/test_w753e_collection.mjs`: `60e79b6e1817c3a7c1daef69d0f2841d284450f039e515e670f820d49999e1c9`.
- `git status --short` contained only the ordered implementation/config files, the new collection test, and this report. No credentials were copied to files or output.
