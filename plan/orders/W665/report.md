# W665 implementation report

Implemented design steps one through five at starting HEAD `6eca3139d3e22819777b9c3a3788212fe69b90fb`. No live provider probe was run.

## Steps

1. Added `planQualificationRefresh` and its CLI. It selects enabled media providers on qualified routes with a passing W287 receipt at or beyond the validate-once ceiling, supports `--within-hours`, and runs planned probes with concurrency capped at four and a 300-second timeout. Dry-run prints the plan without probing. Registered the tool and test in the AUTO gate tier.
2. Added the non-genesis refresh hook immediately before qualification export in `ship_release.sh`.
3. Extended qualification reason mapping to preserve existing qualified-but-unusable reasons and explain every non-qualified row using its status and reason.
4. Added no-network temp-root coverage for expiry, within-hours, missing receipts, ineligible routes, shared tier-set use, ship hook order, and preflight reasons. Updated `affected_tests.json` for the adapter, release mapper, ship script, and test.
5. Added `qualification-expiry-auto-refresh` immediately after `validate-once-identity-bound-reuse` in the rule registry.

## Acceptance

- `node --check build/tools/refresh_provider_qualifications.mjs` — PASS (exit 0).
- `node --check build/tools/lib/p_media_adapters.mjs` — PASS (exit 0).
- `node --check build/tools/lib/provider_qualification_release.mjs` — PASS (exit 0).
- `node --check build/tools/test_qualification_refresh.mjs` — PASS (exit 0).
- `bash -n plan/tools/ship_release.sh` — PASS (exit 0).
- `node build/tools/refresh_provider_qualifications.mjs --root . --dry-run` — PASS (exit 0; dry-run only).

```text
QUAL_REFRESH_PLAN brandfetch observedAt=2026-10-09T18:52:44.188Z
QUAL_REFRESH_PLAN europeana observedAt=2026-10-11T20:38:37.636Z
QUAL_REFRESH_PLAN internet-archive observedAt=2026-10-11T20:38:39.075Z
QUAL_REFRESH_PLAN nasa-3d observedAt=2026-10-09T18:53:00.390Z
QUAL_REFRESH_PLAN pixabay observedAt=2026-10-11T20:38:42.631Z
QUAL_REFRESH_PLAN polyhaven observedAt=2026-10-09T18:53:10.455Z
QUAL_REFRESH_PLAN smithsonian observedAt=2026-10-11T20:38:45.642Z
QUAL_REFRESH_PLAN youtube observedAt=2026-10-11T20:38:50.601Z
QUAL_REFRESH_SKIP freesound reason=route-not-qualified
QUAL_REFRESH_SKIP klipy reason=route-not-qualified
QUAL_REFRESH_SKIP loc reason=route-not-qualified
QUAL_REFRESH_SKIP logo-dev reason=route-not-qualified
QUAL_REFRESH_SKIP noaa-photo reason=route-not-qualified
QUAL_REFRESH_SKIP usgs reason=route-not-qualified
```

- `node build/tools/test_qualification_refresh.mjs` — PASS (four tests).
- `node build/tools/test_provider_revalidation.mjs` — PASS (three tests).
- `node build/tools/test_validate_once_lineage.mjs` — PASS (nine tests).
- `node build/tools/test_provider_qualification_genesis.mjs` — PASS (seven tests).
- `node plan/tools/test_ship_validate_once.mjs` — PASS (three tests).
- `node build/tools/test_rule_registry.mjs` — PASS (305 rules; all config files tiered).
- `node build/tools/test_architecture_regressions.mjs` — PASS. The first run caught a duplicate AUTO registration; it was removed and the command passed on rerun.
- `git diff --check` — PASS (clean).
- `git diff --stat` — PASS; tracked changes are only ordered files. The two new `.mjs` files are untracked and also appear in `git status --short`; both are listed in the order.

## Changed paths

`build/tools/refresh_provider_qualifications.mjs`, `build/tools/lib/p_media_adapters.mjs`, `build/tools/lib/provider_qualification_release.mjs`, `plan/tools/ship_release.sh`, `build/tools/test_qualification_refresh.mjs`, `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, `build/config/rule_registry.json`, and this report.
