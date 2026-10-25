# W754 implementation report

**Status:** Complete. **Base HEAD:** `7ff5728d6c1ffcd5cf1bf1bb22cca417f2f6adfe`. No commit, release, or production run was performed.

## Execution record

- **Requested route:** `gpt-6-luna`, xhigh, per W754.
- **Returned model and effort:** Not attested by this session. Execution host: Codex; exact model and effort telemetry unavailable.
- **Protocol:** Work-order execution in `.worktrees/W754`. Lane request/response identifiers and route usage telemetry were unavailable.
- **Authority:** Opus director design frozen in `plan/orders/W754/W754.opus.md`; no additional design decisions made.
- **Usage:** Unavailable from the execution host.
- **Blockers:** None.

## Changes

- `build/tools/p05_checks.mjs`: overlap one next-beat pool placement and replenish pass with the active wave; exclude active-wave beats; wait before the next selection; preserve search errors for that boundary; prioritize never-checked media beats; record prefilter rejects through the existing no-content path without fabricating a media-pair hash; stop search on a measured plateau or the configured loop-time cap.
- `build/tools/lib/p05_replenish.mjs`: order zero-judgement media beats before reject-only beats, then preserve existing ordering; exclude designed data/map requirements from starvation counts; apply starvation ordering to selected wave pairs while retaining the existing claim-level priority within each starvation rank.
- `build/tools/lib/p05_candidate_prefilter.mjs`: reject configured page-chrome URL patterns, sub-threshold declared/probed dimensions, and marked decorative header/footer/navigation backgrounds before transfer and judging. Page/record URLs do not cause a false match when the asset URL itself is usable.
- `build/config/p05_demand.json`: add only `searchAhead`, `prefilter`, and `stop` keys. Plateau defaults are three new met beats over three replenish rounds, with a seventy-five minute loop cap.
- `build/tools/test_w754_p05_search_ahead.mjs`: cover overlap under the latency ceiling, unique dispatch, deferred errors, never-reviewed priority, page-chrome rejection without a judge callback or transferred-content hash, plateau and time stops, and the first-window rerun case with a reused met baseline.
- `plan/orders/W754/report.md`: this report.

## Tests

The acceptance test passed:

`node build/tools/test_w754_p05_search_ahead.mjs`

All sixteen existing tests importing `p05_checks.mjs` or `p05_replenish.mjs` passed:

`test_fair_use_fallback.mjs`, `test_p03_p06_pipeline.mjs`, `test_p05_batch_relevance.mjs`, `test_p05_claude_judge.mjs`, `test_p05_demand.mjs`, `test_p05_ladder_retry.mjs`, `test_p05_pair_checkpoint.mjs`, `test_perf_invariants.mjs`, `test_production_routing.mjs`, `test_p_stage_reuse_ledger.mjs`, `test_stage_retry_store.mjs`, `test_w497_p05_visual_judge.mjs`, `test_w510_p05_moment_index.mjs`, `test_w581_p05_pair_content_error.mjs`, `test_w582_p05_sheet_content_error.mjs`, and `test_w725_p05_unjudged_pairs.mjs`.

`git diff --check` passed. The tracked diff contains only the authorized existing files; the two new code/test files and this report are untracked additions. `git status --short --untracked-files=all` lists only the five implementation/config/test paths and this report. Shared files were not edited.

## SHA-256 evidence

| Path | SHA-256 |
| --- | --- |
| `build/tools/p05_checks.mjs` | `4AE8632CC9621183FE14312DB460198E4885C197371FAA90972071C0DCDDABC5` |
| `build/tools/lib/p05_replenish.mjs` | `2360A6BC67C22B44873464655B07E2EA28CFEB0526829A0EB65B4C6FBDB23CE5` |
| `build/tools/lib/p05_candidate_prefilter.mjs` | `D01DFFE57175B6C9F50CE873C8EFB1EDE3F25FD10A705A5BCB52299553632601` |
| `build/config/p05_demand.json` | `B9027EAFF3CA3141C702B75D6DF830C8042B949F168061394436D6A3132033F9` |
| `build/tools/test_w754_p05_search_ahead.mjs` | `F87677F28CE156ED8096D3D088A4BFF7ECAE974ED7D9460983B1A144A374F95D` |

## Shared-file rows for director integration

These shared files were not edited, per order.

| Shared file | Row/follow-up to carry into the authorized integration change |
| --- | --- |
| `build/tools/lib/gate_file_tiers.mjs` | Add `build/tools/lib/p05_candidate_prefilter.mjs` and `build/tools/test_w754_p05_search_ahead.mjs` to `GATE_FILES_AUTO` beside the P05 implementation/tests. `build/config/p05_demand.json` is already in the hardcoded tier; it does not need a new tier row. |
| `build/config/affected_tests.json` | Preserve the existing `p05_checks.mjs` and `p05_demand.json` mappings and add `test_w754_p05_search_ahead.mjs` to each. Add rows mapping `build/tools/lib/p05_replenish.mjs` to `test_p05_sourcing_loop.mjs` and the W754 test; mapping `build/tools/lib/p05_candidate_prefilter.mjs` to the W754 test; and mapping the W754 test path to itself. |
| `build/config/rule_registry.json` | Add a W754 enforcement row for search-ahead overlap/error propagation, never-reviewed ordering, pre-transfer page-chrome rejection, and plateau/time stops. Guards: `createP05SearchAhead`, `createP05StopTracker`, `buildP05PrefilterUnit`, `orderP05StarvedRequirements`, `orderP05WavePairs`, and `p05PageChromeRejection`; regression test: `test_w754_p05_search_ahead.mjs` (`PREFILTER_PAGE_CHROME`, `closedBeforeContent`, plateau, and time-cap assertions). |
| `package.json` | No script row is needed; acceptance invokes the test directly with `node build/tools/test_w754_p05_search_ahead.mjs`. |

**Next permitted action:** Director review and integration. Engine release/adoption remains separately authorized.
