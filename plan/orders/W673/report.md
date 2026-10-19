# W673 lane report

## Completion

Implemented frozen design steps one through four. The ship hook checks P09/P12 route qualification state after profile binding and before packet sync / HEAD capture. Stale qualifications are refreshed with zero USD caps for Gemini, route records that changed are committed before release captures HEAD, and genesis ships skip the hook. The dry-run only inspects qualification state.

The Luna watch-through qualification runs concurrently with the sequential Gemini qualification commands. Each child has a twenty-five-minute timeout. Readiness remains authoritative when a qualification command fails or times out.

Ship callers found under `plan/`: `plan/tools/boot_resume.sh:33-35`, `plan/tools/bootstrap_qualification_lineage.sh:61,105`, and `plan/orders/W449/ship_and_watch.sh:7`. These callers were not changed. Other mentions are comments, tests, or usage text.

## Steps

1. Added `build/tools/refresh_route_qualifications.mjs` with the three frozen route definitions, pure route planner, local status checks, dry-run output, timed child execution, post-run rechecks, record-change reporting, and zero-cost Gemini caps.
2. Added the non-genesis route-refresh and changed-record commit block in `plan/tools/ship_release.sh` immediately after `SHIP_PROFILE_BINDING current` and before packet sync / HEAD capture.
3. Added `build/tools/test_route_requalification.mjs`; registered its tests for the refresh tool and ship script; added the refresh tool to `GATE_FILES_AUTO` after `test_w606_model_route_contract_check.mjs`.
4. Added the enforced `route-qualification-auto-refresh` row to `build/config/rule_registry.json`.

## Acceptance

- `node --check build/tools/refresh_route_qualifications.mjs` — **PASS** (exit 0).
- `node --check build/tools/test_route_requalification.mjs` — **PASS** (exit 0).
- `bash -n plan/tools/ship_release.sh` — **PASS** (exit 0).
- `node build/tools/test_route_requalification.mjs` — **PASS** (`PASS route requalification plan, frozen routes, guarded ship hook, and offline dry-run`).
- `node build/tools/refresh_route_qualifications.mjs --root "$(pwd)" --dry-run` — **PASS** (exit 0; one JSON plan line for each of the three routes; no network calls).
- `node build/tools/test_qualification_refresh.mjs` — **PASS** (four tests passed, zero failed).
- `node build/tools/test_rule_registry.mjs` — **PASS** (`310 rules; 15 AGENTS HARD RULE declarations; all config files tiered`).
- `node build/tools/test_architecture_regressions.mjs` — **PASS** (P00-P13 map/package/gate checks passed).
- `node build/tools/test_director_tooling_scope.mjs` — **PASS** (`574 test sources scanned`).
- `git diff --check` — **PASS** (clean).
- `git diff --stat` — **PASS** (tracked diff contains only listed W673 files; new W673 files are also listed by `git status`).

No `--live` qualifier was run and no network was used.

## Handoff

- Requested route: `gpt-6-luna`; returned model and reasoning effort: unavailable from the lane host.
- Protocol / authority: W673 lane work order, dispatched under director Opus authority and the stated standing approval.
- Provider request / response identifiers and usage: unavailable; no external model or provider call was made for implementation validation.
- Changed paths: `build/tools/refresh_route_qualifications.mjs`, `build/tools/test_route_requalification.mjs`, `plan/tools/ship_release.sh`, `build/tools/lib/gate_file_tiers.mjs`, `build/config/affected_tests.json`, `build/config/rule_registry.json`, `plan/orders/W673/report.md`.
- SHA-256 evidence: `refresh_route_qualifications.mjs` `8e97d30d77e1280c51fabe700e0789f74bf5c87cc98a4999ff2019df5a9ab975`; `test_route_requalification.mjs` `01bab812b3dacd028c6da31879b33fb40e8057c0a99658c8b3d0ff1922d62ec0`; `ship_release.sh` `a94ac421a9928047804517b9e90dbb4ec6f80b72e3b13999fea271b1a2eee537`; `gate_file_tiers.mjs` `d55828b47f2278b709ecc0bd54a4d8c5ab5760d614b85bbe50feeca00c8ac141`; `affected_tests.json` `e26badad1840fb4d2de11c4e761325efc4bb60135a2e5023b8247bd99675f71d`; `rule_registry.json` `f0c2a970213497302545069f0c20204460ba5ffd146f339b4a053a23f3533d2b`.
- Blockers: none.
- Next permitted action: director review and collection of W673. No commit was made.
