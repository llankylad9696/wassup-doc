# Repair ledger

## Accepted repair

| incident | stage | root cause | repair | tests | commit | progress |
| --- | --- | --- | --- | --- | --- | --- |
| W149 director tooling scope | engine tests/gates | critical adoption tests and gate hashes required director-only `plan/tools/` files in channels | shared channel detector and engine-only test wrapper; channel-aware gate targets and a source-scope guard | focused; no-plan channel fixture; `test:affected` (10 tests): PASS | — | offline; no production state touched |
| S15 continuation projection integrity | S15 | mutable continuation/projection could lose sealed parent state | deterministic sealed-input reprojection with canonical exclusion and exact provider-bound projection | focused PASS; critical 33/33; all 125/125; stress 60/60 | `1000d335056ca92b9726b47f2339b92b698f271f` | dead 1024px edge excluded; no egress; residual unchanged |

## Current external blocker

| fingerprint | stage | attempt | result | anti-loop action |
| --- | --- | --- | --- | --- |
| `S15|image-semantic|omniroute|gemini/gemini-2.5-flash-lite|s15-image-semantic-v1|fixture-qualification` | S15 | one bounded 20-case fixture qualification | OmniRoute omitted resolved provider/model telemetry, then all image probes returned `429 model_cooldown` | lane remains unqualified/circuit-open; do not replay identical route |
| `W186|competitor-video-understanding|gemini|public-youtube-url` | W186 research | one static inspection of the configured Gemini client | blocked before provider dispatch: the existing adapter serializes only inline media bytes; the order disallows downloading media | do not retry through another provider/client or download; resume only when an authorized URL-capable existing-client route is available |
| `W186|youtube-source-variety|runtime-policy|per-source-cap` | W186 sourcing policy | inspected all current `maximumEpisodeRuntimeShare` and per-source formula consumers | per-source variety values can be recorded in policy, but current shared runtime validators do not consume per-video caps or source-diversity floors | keep policy values explicit; do not claim enforcement until a separately authorized validator change and focused tests land |

Record: `build/runtime/maintenance/s15_image_lane_qualification_blocker.20260827.json`.

## Current exact capability decision

The smallest critical image unit was classified from the sealed solver graph as
`ALTERNATE_REVIEW_CAPABILITY_REQUIRED`:

`item10_wonder_bread_shot016_stock / wikimedia:41911578 / 6081aae...`

The single bounded materially different qualification of
`bluesminds / meta/llama-3.2-11b-vision-instruct` failed closed. It returned prose instead of
the strict review object on benchmark cases, rejected multi-image input, omitted provider and
project/key-bucket provenance, and scored `0.1` weighted/panel/subject accuracy. The exact
terminal resolution is recorded in
`build/runtime/maintenance/s15_capability_recovery_decision_resolution.S15R-EP002-f0bf554b343fd123ea8812e7fc5eb5eb.item10.json`.

Sol’s one text-only architecture attempt through `bluesminds/gpt-5.6-sol` timed out after 60
seconds and is recorded as `SOL_REVIEW_UNAVAILABLE`; no unverified Sol identity was substituted.

The exact frontier remains frozen, temporal work remains closed, and no EP002 provider/network
call was opened. This is a terminal external capability blocker for the sealed unit, not a new
control-plane defect.

## Retired strategies

- broad ledger reconciliation against the restored parent;
- replay of exhausted historical continuations;
- reconstruction from prompt/executable identity alone;
- rescue of stale `fa44...` evidence without an equivalence proof;
- broad residual review or generic provider sweeps;
- replay of the exact image model/contract after its two-strike circuit.

History is preserved in the existing runtime ledgers and recovery artifacts. No candidate is
globally banned; only the exact inadmissible edge or exact failed strategy lane is excluded.
