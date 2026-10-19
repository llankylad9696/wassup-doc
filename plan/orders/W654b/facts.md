# W654b facts

## 1. `firstReopened` computation and engine path mapping

`planPEngineRebind` computes the Git diff from the frozen engine commit to `HEAD`, keeps engine-owned paths, and sorts them (`build/tools/lib/p_engine_rebind.mjs:366-367`). It does not derive stage closure from tool imports or a stage dependency table: each stage's `PStageCodeIdentityV1` record stores traced `reads`/`probes`, `lists`, and `trees` (`build/tools/lib/p_engine_rebind.mjs:291-331`). A changed path affects a stage if the path is an exact recorded read/probe, its parent directory is recorded in `lists`, or it is equal to or below a recorded `trees` prefix; an unsafe identity affects the stage as well (`build/tools/lib/p_engine_rebind.mjs:105-124`).

For engine-code attribution, the planner removes `build/gate_manifest.json`, `build/config/llm_routing.json`, and changed paths already represented as semantic frozen-input differences, then scans completed stage receipts in P01-P13 order for the first invalid or affected code identity (`build/tools/lib/p_engine_rebind.mjs:417-430`). P01 is therefore selected when P01's identity is unsafe/missing/invalid or matches a remaining changed path by one of those read/list/tree rules; it is earliest in the stage scan (`build/tools/lib/p_engine_rebind.mjs:105-124, 419-430`). The final `firstReopened` is the lexically earliest among the first frozen-input consumer, first completed affected stage, and affected first incomplete stage; eligible stages are that stage and all later P stages (`build/tools/lib/p_engine_rebind.mjs:416-442`). The reason interpolates `changedPaths.length` and `firstReopened` (`build/tools/lib/p_engine_rebind.mjs:443-447`).

## 2. Recorded paths for the 33-path rebind

The channel run ledger does not record the 33 path strings. Its row records `changedPathCount: 33` and `changedPathsSha256: sha256:4ffdb3622ff22525108e63a1db3e6e9edf284004c46f88db12a941d7571755a0`, with `firstReopened: "P01"` and `reopenedStages: ["P01","P02","P03","P04","P05","P06"]` (`channels/titanic-works/build/runtime/pipeline/EP001/runs/run-v1-c24dca111a8d1e06f13065b07316e26e947feaac33a29ae542bd189858730ef7/engine_rebinds.jsonl`, keys `changedPathCount`, `changedPathsSha256`, `firstReopened`, `reopenedStages`). The canary `REBIND_DECISION` likewise logs the count and decision but no path array (`channels/titanic-works/build/runtime/autopilot_canary_p07_20261019.log:6-7`). Thus no individual path names, including paths attributable to P01, P02, or P03, can be quoted from these recorded rebind artifacts, and no specific path-to-stage edge for this run can be established from them. The applicable mapping rule is the traced read/list/tree rule in section 1 (`build/tools/lib/p_engine_rebind.mjs:115-124`).

## 3. Role of `differingComponents.consumingStage`

The decision does use the differing-component table: `firstFrozenStage` is computed from its `consumingStage` values (`build/tools/lib/p_engine_rebind.mjs:409-416`). Engine-path attribution is evaluated separately through `firstCompletedAffected` and `inProgressAffected` (`build/tools/lib/p_engine_rebind.mjs:417-438`). The final decision takes the earliest stage across both sources; it does not categorically override the table (`build/tools/lib/p_engine_rebind.mjs:439-447`). In this recorded case the component table lists P12 and P04, while the logged combined result is P01 (`channels/titanic-works/build/runtime/autopilot_canary_p07_20261019.log:6`, `differingComponents`, `firstReopened`; run ledger keys `differingComponents`, `firstReopened`).

## 4. Tests pinning reopen-stage selection

- A changed file read by P03 asserts `firstReopened === "P03"` and reopened stages P03-P05 (`build/tools/test_p_engine_rebind.mjs:182-190`).
- A new file in a directory listed by P03 asserts `firstReopened === "P03"` (`build/tools/test_p_engine_rebind.mjs:267-273`).
- Missing, foreign, unsafe, or commit-sensitive P01 identity cases assert `firstReopened === "P01"` (`build/tools/test_p_engine_rebind.mjs:276-286`).
- A P04 provider contract change asserts `firstReopened === "P04"` and that P00-P03 receipts remain (`build/tools/test_p_engine_rebind.mjs:383-393`).
- A P05 demand-input change asserts `firstReopened === "P05"` and only P05 is reopened (`build/tools/test_p_engine_rebind.mjs:396-403`).
- A gate-manifest-only attribution change asserts `firstReopened === null` and no reopened stages (`build/tools/test_p_engine_rebind.mjs:366-380`).
