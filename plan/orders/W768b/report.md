# W768b report

## Changes

- **D1:** `p_production_media_services.mjs` stores non-derivative media once in the episode CAS and links run paths to that verified object. Link refusal falls back to a verified copy and records `probe.storage.linkFallback`; existing materialization identity fields remain unchanged. `episode_media_cas.mjs` now finds verified hash objects across extensions and safely creates run hard links.
- **D2:** The stale-state sweep calls superseded-run cleanup before P05. Cleanup scans episode records and the current run, deletes only unreferenced files, and preserves references and the delivered/current media.
- **D3:** P13 includes unreferenced episode CAS objects and associated source, preview, and moment metadata in its receipt-bound purge. It checks real paths, reparse points, tracked files, and references before unlinking; the delivered final video remains outside the purge scope.
- **D4:** `lane.sh` creates worktrees with `--no-checkout`, excludes root-level `build/releases/*.json` during sparse checkout, checks the result, and honors `LANE_FULL_CHECKOUT=1`.
- Added `dedupe_episode_media.mjs`: default dry run; explicit `--apply` verifies byte identity, links duplicate files to CAS where possible, records copy fallback and reclaimed bytes in a receipt, and rejects reparse points and paths outside the run.
- Added `test_w768b_storage.mjs` for hard-link reuse, fallback, stable identities, pre-P05 cleanup, P13 GC, dedupe dry-run/apply/idempotence, and reparse refusal.

## Validation

- `node build/tools/test_w768b_storage.mjs` — **PASS**, six tests.
- Live channel dry run, `titanic-works`, EP001 run `run-v1-090ef25f989dbb5dcbe94c8b2386a40a13cacf87b8b879fc30d506db89c2fccd` — **PASS, read-only**: 1,880 groups, 6,501 group files, 23,401,193,459 bytes estimated reclaimable. No `--apply` was used.
- `bash -n plan/tools/lane.sh` — **PASS**.
- `npm run test:affected -- --base HEAD` — **FAIL**, 249 passed / 253 selected. Failures:
  - `test_title_safe_containment.mjs`: temp-directory cleanup returned Windows `EPERM`; reproduced when run alone.
  - `test_w358_p00_p03_real.mjs`: no qualified profile treatment for a primary beat; the catalog index is absent in this checkout.
  - `test_w698b_benchmark_binding.mjs`: no qualified treatment for an essential rule; its fixture reports the catalog qualifier implementation absent.
  - `test_w755a_fill_ladder.mjs`: wiring census reports both `build/tools/dedupe_episode_media.mjs` and the pre-existing `build/tools/hyperframes_render_cli.mjs` missing from `wiring_census_allowlist.json`. That file is outside this order's listed write set, so it was not changed.
- `test_w358_p00_p03_real.mjs` and `test_w698b_benchmark_binding.mjs` were rerun individually and reproduced their fixture qualification failures.
- The new lane worktree was not created: Git worktree registration writes into the shared `.git` directory outside this checkout, which this work order forbids writing. The sparse-checkout setup therefore was syntax-reviewed but not exercised end-to-end here.

## Shared files

| File | Report row |
| --- | --- |
| `build/tools/lib/gate_file_tiers.mjs` | No change; no tier row added. |
| `build/config/affected_tests.json` | No change. |
| `build/config/rule_registry.json` | No change; no new policy row was introduced by this order. |

## Scope and status

No commit was made. The allowed implementation files and this report are the only intentional W768b edits. An unrelated untracked `System.Management.Automation.Internal.Host.InternalHost/` directory was already present in the checkout at initial status and was left untouched.

The affected suite is not green. Passing it requires resolving the two fixture qualification failures and cleanup `EPERM`, plus wiring-census entries for the new standalone tool and the pre-existing render CLI. The latter gate file was outside the ordered write set.
