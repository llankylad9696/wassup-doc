# Luna implementation waves

The director dispatches each order through `plan/tools/lane.sh` into its isolated worktree. At most six Luna/Codex B lanes run at once. A lane may start only after every dependency in the table is merged and its direct tests pass. Merge order is wave order, then numeric order within a wave; integration suites run at each boundary.

| Wave | Concurrent orders | Merge gate and integration suite |
|---:|---|---|
| 0 | W272 | Freeze/retention direct tests; retained-artifact hash and availability check |
| 1 | W273, W276, W293, W294 | schema walk; capability snapshot; ScriptPackageV2 fixture; retained word-alignment fixture |
| 2 | W274, W277, W284, W286, W295 | append-only supervisor journal; qualification harness; proposal evidence; provider contract schema; alignment DAG gate |
| 2b | W299 | shared Gemini admission/routing/qualification direct suites; merge before any P05 observer dispatch |
| 3 | W275, W278, W279, W280, W281, W282 | checkpoint/idempotency direct tests; treatment-family direct schema tests |
| 4 | W283, W287, W288, W290 | all-62 registry coverage; fixture/live probe receipt validation; query limits/protected context; CandidateV2 malformed-field quarantine |
| 5 | W285, W289, W291 | approved profile validation; S12 frontier resume; P05 check workers |
| 6 | W292, W296 | P06 coverage gate; P03 contextual derivation |
| 7 | W297 | P04 multimodal discovery and provider cooldown integration |
| 8 | W298 | P07a Opus compact-option allocation, no-fabricated-ID and signature coverage suite |
| 9 | W301, W304 | audio cue placement; P07b overlay/tracking/density/readability suite |
| 10 | W300 | targeted P08 widening, no-repeat-query, quota-exhaustion, and Opus-outage pause suite |
| 11 | W302 | full P07-P10 foreign-key/render-graph compile suite |
| 12 | W303 | routing scan, chapter render/QA, delivery/finalization acceptance matrix |

W299 is a cross-cutting build lane. Its one lane runs after W286 is merged and before any P05 observer dispatch; run its process, streaming, temporal, Live, and Opus-checkpoint suites at the Director boundary before W291/W297 integration. W299 must not block fixture-only lanes, but no production review route may consume Gemini until its shared admission authority is present.

Director-only integration order after Wave 11:

1. Synthetic P00-P10 pipeline with current hashes.
2. Provider pagination crash/resume and rate-limit deferral.
3. Malformed rights/MIME/direct-URL and unknown-field quarantine.
4. No-fabricated-ID, failed-tracker, transformed-coordinate, and 3D reachability tests.
5. All sixty-two treatment qualification receipts and visual review; every mandatory treatment must be `qualified`.
6. Hoover chapter canary from the retained post-voice boundary.
7. Full Hoover restart only when the canary and every mandatory gate pass; otherwise retain the typed `BLOCKED`, `CAPABILITY_UNAVAILABLE`, or `NO_COVERAGE` result.
