# W648 implementation report

Implementation work stopped at an out-of-scope regression identified by the required affected suite.

## Acceptance

- `node build/tools/test_gemini_actual_media_observer.mjs` — PASS (injected confirmation, mismatch/escalation, audio majority, no-majority rejection, image tie-break, and initial FAIL escalation).
- `node build/tools/test_gemini_actual_media_qualification.mjs` — PASS.
- `node build/tools/test_rule_registry.mjs` — PASS (301 rules).
- `node build/tools/test_architecture_regressions.mjs` — PASS.
- `npm.cmd run test:affected` — FAIL: 184 passed, 4 failed. The run also reported `build/tools/test_board.mjs` as `FLAKY_UNDER_LOAD` (it passed in isolation). The identified W648 compatibility failure is `build/tools/test_w466_p11_p12_contracts.mjs:159`.
- `node build/tools/test_w466_p11_p12_contracts.mjs` — FAIL: qualification is no longer qualified after it uses the production observer. Its mock transport only recognizes the unsuffixed request ID; W648 correctly requests a separate `-confirm` call.

## Blocker

The design requires qualification cases to exercise `observe()`, including the separate confirmation request. The affected W466 test expects one provider call per case and its fake transport cannot resolve `-confirm`. `build/tools/test_w466_p11_p12_contracts.mjs` is outside W648's exact write list, so I stopped without changing it. The affected suite reported three additional failures, but its captured output did not expose their names.

The affected suite also left the generated untracked directory `build/.tmp-p04-replay-zi1bML/`. Cleanup was rejected by the command safety policy; no retry was attempted.

## Diff stat

```text
 build/config/llm_routing.json                      | 11 +++++
 build/config/rule_registry.json                    |  3 +-
 build/tools/lib/gemini_actual_media_observer.mjs   | 48 ++++++++++++++++------
 .../lib/gemini_actual_media_qualification.mjs      | 13 +++---
 build/tools/test_gemini_actual_media_observer.mjs  | 28 +++++++++++++
 .../test_gemini_actual_media_qualification.mjs     |  7 +++-
 6 files changed, 88 insertions(+), 22 deletions(-)
```

## Director review (Opus, 2026-10-18)
- Lane stop was correct (W466 mock transport did not know the `-confirm` request id). Director fixes:
  - qualification scored the observer's validated observation by re-binding it as a wire response
    (`bindGeminiActualMediaResponse` requires the 3-key wire object) - live qualification would have failed every case; it now
    scores `reviewed.observation` directly (transport evidence stays `evidence.transport`).
  - W466 mock strips the -confirm/-third/-image-tie suffix; call count is 2 per case (PASS confirmed, FAIL escalated).
  - observer test fixture writes the qualification file it fingerprints in qualification mode.
