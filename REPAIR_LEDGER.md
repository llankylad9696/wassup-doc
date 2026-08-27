# Repair ledger

## Accepted repair

| incident | stage | root cause | repair | tests | commit | progress |
| --- | --- | --- | --- | --- | --- | --- |
| S15 continuation projection integrity | S15 | mutable continuation/projection could lose sealed parent state | deterministic sealed-input reprojection with canonical exclusion and exact provider-bound projection | focused PASS; critical 33/33; all 125/125; stress 60/60 | `1000d335056ca92b9726b47f2339b92b698f271f` | dead 1024px edge excluded; no egress; residual unchanged |

## Current external blocker

| fingerprint | stage | attempt | result | anti-loop action |
| --- | --- | --- | --- | --- |
| `S15|image-semantic|omniroute|gemini/gemini-2.5-flash-lite|s15-image-semantic-v1|fixture-qualification` | S15 | one bounded 20-case fixture qualification | OmniRoute omitted resolved provider/model telemetry, then all image probes returned `429 model_cooldown` | lane remains unqualified/circuit-open; do not replay identical route |

Record: `build/runtime/maintenance/s15_image_lane_qualification_blocker.20260827.json`.

## Retired strategies

- broad ledger reconciliation against the restored parent;
- replay of exhausted historical continuations;
- reconstruction from prompt/executable identity alone;
- rescue of stale `fa44...` evidence without an equivalence proof;
- broad residual review or generic provider sweeps;
- replay of the exact image model/contract after its two-strike circuit.

History is preserved in the existing runtime ledgers and recovery artifacts. No candidate is
globally banned; only the exact inadmissible edge or exact failed strategy lane is excluded.
