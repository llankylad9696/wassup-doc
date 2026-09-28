Implemented both root-cause fixes: S09 pacing now uses planned visual allocations while selection-based shares remain for later phases; evidence sources now resolve from beat claim IDs and the episode research ledger.

The full Video 1 fixture chain passes: **470 rungs, 235 allocations, 1,241.772 seconds, and no missing evidence sources**.

`node --check`, the focused S09 and related regression tests, `engine/tests/test_w07_c_media_planning.mjs`, and `npm.cmd run test:affected -- --base HEAD` all passed. No commit was made, and the control packet was left untouched. The ignored fixture remains under `.tmp\s09-video1`; workspace policy rejected its cleanup command.