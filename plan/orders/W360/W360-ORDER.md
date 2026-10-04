Kind: design
Worker: gpt-6-astra
Title: Schematic to make real media providers qualify for P04 (EP001 sourcing blocker) + three suite failures

Write only plan/orders/W270/SCHEMATICS/W360A.astra.md (and W360B.astra.md if a second disjoint lane is needed) and your report.
Format rules (enforced by plan/tools/lane_build.sh): "Files:" then one path per line ending at a blank line (every file
the change touches); "Acceptance:" then only `node --test <file>` lines that exist or that Luna creates. Exact changes,
no design latitude for Luna. Luna lanes run with network so they can read provider docs and run live probes.

Director facts (2026-10-04, verified on main):
- P04 sources ZERO external media. build/tools/lib/p_media_adapters.mjs qualifyProviderRoutes/adaptS12ProviderFrontier
  require per provider: contract.routeState QUALIFIED, costPolicy {billingClass:"free",incrementalCostUsd:0,evidenceRef},
  provider_docs_audit.json status healthy + docsUrls, and plan/orders/W287/receipts/<id>.live.receipt.json with
  probeType live, request/response hashes and NON-EMPTY rightsEvidencePaths and technicalEvidencePaths.
- build/config/provider_contracts.json: all 25 real providers are INELIGIBLE ("provider documentation does not declare a
  maximum query character count"), costPolicy billingClass "unknown". validateProviderContract (provider_contracts.mjs ~88)
  forbids QUALIFIED without a documented query limit unless providerId is fixture-local.
- I ran `node build/tools/provider_probe.mjs --live` (receipts committed): PASS brandfetch europeana freesound klipy
  logo-dev nara nasa nasa-svs openverse pexels smithsonian unsplash; PROVIDER_SHAPE_ERROR commons-agency dpla
  internet-archive loc noaa-photo pixabay polyhaven; CAPABILITY_UNAVAILABLE ("contract does not define a safe live probe
  request") wikimedia youtube nasa-3d usgs-3dep; usgs DEFERRED AUTH_UNAVAILABLE. Every PASS receipt has EMPTY
  rightsEvidencePaths/technicalEvidencePaths, so even PASS providers cannot qualify.
- EP001 is Hoover Dam (1930s US federal project): wikimedia, loc, internet-archive, nara, usgs are the most valuable.

Design decisions you must make explicitly (you decide, Luna implements):
1. Query-limit rule when official docs declare no maximum: the qualification rule and evidence fields (e.g. a
   docs-reviewed "no documented limit" evidence URL with engineSafetyCap as the effective limit). Never weaken spend,
   rights or safety: costPolicy must stay free + evidenced, rights evidence must stay mandatory.
2. How provider_probe.mjs derives rightsEvidencePaths/technicalEvidencePaths from the observed response paths and the
   contract's rights/technical sections, so a PASS receipt carries the evidence the qualifier needs.
3. Per-provider data Luna fills from official docs (costPolicy evidenceRef = official pricing/terms/API page,
   documented limits where stated), and adapter/contract shape fixes for the seven PROVIDER_SHAPE_ERROR providers and
   safe probe requests for wikimedia, youtube, nasa-3d, usgs-3dep (fix providers, never remove; no paid tier ever).
4. Acceptance includes a test that runs qualifyProviderRoutes on the committed config + receipts and asserts the
   PASS providers above (plus any fixed ones) are eligible; Luna re-runs `node build/tools/provider_probe.mjs --live`
   and commits the receipts.
Also fix these suite failures exactly (same lane or a second lane):
- engine/tests/provider_adapters_w253a.test.mjs: "provider nasa/commons-agency is ineligible" since W358B made search
  require QUALIFIED; decide whether the test uses a qualified fixture contract or real qualified config.
- build/tools/test_channel_profile_cli.mjs: "currently qualified essential treatment is not held for qualification"
  (W358A capability/treatment changes; see channel_profile.mjs, treatment_registry.mjs, capability_registry.mjs).
- engine/tests/youtube_excerpt_pool_pipeline.test.mjs: isolated temp copy fails ERR_MODULE_NOT_FOUND 'undici' from
  build/tools/lib/http.mjs (undici is not a declared dependency in package.json; it was only transitively present).
Production rules: zero paid spend, gates never weakened, Opus 5.5 + Luna only in production routes, no local media library.
End the report with `W360-SCHEMATICS-COMPLETE: yes`.
