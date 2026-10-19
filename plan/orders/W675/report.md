# W675 report

## Design steps

1. **Done.** Updated the measured archival provider limits and documented quotas for Europeana, Smithsonian, Wikimedia, Commons Agency, DPLA, and NARA while preserving each row's other fields.
2. **Done.** Added shared account bucket routing for Wikimedia and Commons Agency in both reservation and rate-limit drain paths; malformed `sharedBucket` values now fail closed.
3. **Done.** Extended `test_w537_media_pacing.mjs` to assert configured windows, common bucket identity, shared reservation behavior, and malformed bucket rejection.
4. **Done.** Added the `archival-provider-measured-limits` enforced rule with the limiter validator and regression-test assertion.

## Acceptance

- PASS `node --check build/tools/lib/provider_frontier.mjs`
- PASS `node --check build/tools/lib/provider_rate_limits.mjs`
- PASS `node --check build/tools/test_w537_media_pacing.mjs`
- PASS `node -e "JSON.parse(require('fs').readFileSync('build/config/provider_rate_limits.json','utf8'))"`
- PASS `node build/tools/test_w537_media_pacing.mjs`
- PASS `node build/tools/test_provider_rate_limits.mjs`
- PASS `node build/tools/test_p04_frontier.mjs`
- PASS `node build/tools/test_rule_registry.mjs`
- PASS `node build/tools/test_architecture_regressions.mjs`
- PASS `git diff --check`
- PASS `git diff --stat` lists only W675 implementation files; no out-of-scope paths changed.
