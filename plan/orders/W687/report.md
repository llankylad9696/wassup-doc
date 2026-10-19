# W687 implementation report

## Steps

1. NARA records with exact `Unrestricted` use restriction now emit `no-known-restrictions`, `KNOWN` rights status, a statement retaining the raw rights text, the catalog record URL as evidence, and creator/source attribution. Other restriction statuses remain excluded.
2. USGS records without rights, license, usage, or copyright metadata emit a review-required rights record with the statement `USGS item has no rights field`; the prior public-domain default is removed. Explicit proprietary restrictions in a credits field remain excluded.
3. `normalizeLicense` checks NonCommercial and NoDerivatives markers before CC-BY branches.
4. P12 now maps every currently supported license plus `owned` and `generated-user-authorized`; the new test asserts the exported supported-license list is covered.
5. Video creator credits prefer `credit.text`. P12 supplies audio, data, and map/geodata credits to YouTube metadata, where attribution-required lines are prioritized and cannot overflow out of the description.
6. Added `test_w687_rights_credits.mjs`, registered it in gate file tiers, and added the single W687 rule registry row.

## Acceptance

| Command | Result |
| --- | --- |
| `node --check build/tools/lib/providers/archival_sources.mjs` | PASS |
| `node --check build/tools/lib/review.mjs` | PASS |
| `node --check build/tools/lib/p12_delivery_supplier.mjs` | PASS |
| `node --check build/tools/lib/clip_credits.mjs` | PASS |
| `node --check build/tools/lib/youtube_packaging.mjs` | PASS |
| `node --check build/tools/test_w687_rights_credits.mjs` | PASS |
| `node --check build/tools/test_clip_credits.mjs` | PASS |
| `node --check build/tools/test_youtube_packaging.mjs` | PASS |
| `node --check build/tools/test_p12_supplier_contract.mjs` | PASS |
| `node --check build/tools/test_archival_sources.mjs` | PASS |
| `node --check build/tools/lib/gate_file_tiers.mjs` | PASS |
| `node build/tools/test_w687_rights_credits.mjs` | `test_w687_rights_credits: PASS` |
| `node build/tools/test_clip_credits.mjs` | `clip credits, bounded metadata, and delivery document fixture tests passed` |
| `node build/tools/test_youtube_packaging.mjs` | `test_youtube_packaging: PASS` |
| `node build/tools/test_p12_supplier_contract.mjs` | PASS: 8 tests, 0 failures |
| `node build/tools/test_archival_sources.mjs` | `test_archival_sources: PASS` |
| `node build/tools/test_rule_registry.mjs` | `test_rule_registry: PASS (315 rules)` |
| `node build/tools/test_architecture_regressions.mjs` | `TQP ARCHITECTURE REGRESSION PASS` |
| `npm.cmd run test:affected -- --base 54b8d00fb4728d527d4096b78f496bfe7d1f1795` | PASS: `AFFECTED_TESTS_SUMMARY passed=363 failed=0` |
| `git diff --stat` | PASS: tracked changes are within the order's file list; new test and report appear in `git status` |
| `git diff --check` | PASS |

The first affected-test run reported `AFFECTED_TESTS_SUMMARY passed=362 failed=1`; the failing `test_w461_licensing_easing.mjs` fixture contained an explicit third-party copyright restriction in USGS credits. The original rejection was preserved, and the final run passed all 363 tests. The final pool recovered three load-sensitive failures on isolated reruns: `test_operator_ui_snapshot.mjs`, `test_pool_slice_stream.mjs`, and `test_title_safe_containment.mjs`.

`npm` in PowerShell was blocked by its script execution policy; the equivalent `npm.cmd` command completed successfully.

## Changed paths

- `build/tools/lib/providers/archival_sources.mjs`
- `build/tools/lib/review.mjs`
- `build/tools/lib/p12_delivery_supplier.mjs`
- `build/tools/lib/clip_credits.mjs`
- `build/tools/lib/youtube_packaging.mjs`
- `build/tools/test_w687_rights_credits.mjs`
- `build/tools/test_clip_credits.mjs`
- `build/tools/test_youtube_packaging.mjs`
- `build/tools/test_archival_sources.mjs`
- `build/tools/lib/gate_file_tiers.mjs`
- `build/config/rule_registry.json`
- `plan/orders/W687/report.md`

Evidence SHA256: `build/tools/test_w687_rights_credits.mjs` - `C494750B72923FCDACF60951A693696398DCBF592411480A59A6EDC789CA2730`.

## Scope

No commit was created and no network access was used. Changes are limited to the W687 file list and this report.
