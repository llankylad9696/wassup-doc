# W791 implementation report

## Result

Implemented catalog qualification conformance and resumable qualification in the W791 file scope.

- Mount routing uses the declared registry type. Components are pasted through the shared production `registryComponentMarkup` path, and blocks use the composition source host path. The source probe remains a separately named check.
- Registry variable contracts are retained with their roles, defaults, options, and limits. Only `content` variables create content slots; controls bind from valid brand values or declared defaults.
- HyperFrames check results require valid JSON, exit zero, `ok: true`, `browserSkipped: false`, and zero errors. Failures carry typed causes.
- The WebGPU probe records the browser path, launch arguments, adapter, and device outcomes, and calls `requestDevice()` after `requestAdapter()`.
- Qualification records resume by item and implementation identity. Current PASS and item-defect FAIL records are reused; environment failures are retried. Auto-adoption qualifies in batches of at most twenty-five and reports batch counts.
- Added upstream citations and removed the touched integration files from the uncited baseline.

## Verification

Passed:

- `node build/tools/test_w791_catalog_conformance.mjs`
- `node build/tools/test_w771_catalog_harness.mjs`
- `node build/tools/test_hyperframes_catalog.mjs`
- `node build/tools/test_w751a_catalog_index.mjs`
- `node build/tools/test_w761_auto_adopt.mjs`
- `node build/tools/test_upstream_conformance.mjs`
- `node build/tools/test_w751a_catalog_qualification.mjs`

`npm.cmd run test:affected -- --base HEAD` completed with **277 passed, 7 failed**. The failing tests were:

- `test_qualification_identity.mjs`: committed treatment qualification hash does not match the current treatment QA inputs.
- `test_treatment_fixture_qa.mjs`: assertion that `render_treatment_fixture.mjs` claims its root before wiping it failed.
- `test_treatment_ranking.mjs`: the HyperFrames catalog index is absent; map and numeric treatment expectations and one essential-rule expectation fail against the engine-only catalog.
- `test_w358_p00_p03_real.mjs`: P03 has no qualified profile treatments (`NOT_QUALIFIED` for sixty-two treatments).
- `test_w751d_catalog_classes.mjs`: its fixture calls the catalog mount helper without a declared registry type; the new fail-closed type check rejects it.
- `test_w755a_fill_ladder.mjs`: wiring census reports `build/tools/lib/upstream_conformance.mjs` as unreached and absent from `wiring_census_allowlist.json`.
- `test_w769_remotion_catalog.mjs`: child Node process timed out (`ETIMEDOUT`).

The treatment ranking and P03 failures require current catalog qualification evidence. The W751d fixture and wiring-census allowlist are outside the authorized file list and were not changed.

## Scope notes

No package manifests or lockfiles were changed, so the HyperFrames update to `0.8.208` was not run in this lane. The thirteen retired upstream skills were not installed. No commit was created.
