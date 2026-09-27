# Test results

All results below are tied to commit `1000d335056ca92b9726b47f2339b92b698f271f` unless stated
otherwise. Runtime evidence is not source input and is intentionally not staged with the repair.

| command | result | evidence |
| --- | --- | --- |
| `node build/tools/test_s15_source_solver_residual_handoff.mjs` | PASS | bounded residual handoff, image/temporal partition, zero egress, restart idempotency |
| `node build/tools/qualify_s15_s30_release_candidate.mjs` (clean detached checkout) | PASS | 16 stages, 31 fixtures, zero provider/network, report SHA `D68C8DE8BD538516E8D78725DB971D53D504314F5914876129478244D2B57535` |
| protected `critical` suite | PASS 33/33 | `build/runtime/protected_validation_evidence.json` |
| protected `all` suite | PASS 125/125 | `build/runtime/protected_validation_evidence.json` |
| protected `stress` suite | PASS 60/60 | `build/runtime/protected_validation_evidence.json` |
| `node build/tools/autopilot_s15_resume.mjs --once` | PASS / no egress | exact continuation consumed, idempotent, 15-unit plan |
| zero-egress frontier assertion | PASS | dead 1024px edge excluded; 3 projected units; transmission closed |
| `omniroute.cmd health --output json` | HEALTHY | OmniRoute 3.8.49; health is not qualification |
| bounded image-lane qualification | BLOCKED / fail closed | missing provenance telemetry followed by model cooldown; no EP002 media |

## Current capability decision

| command | result | evidence |
| --- | --- | --- |
| `node build/tools/qualify_review_gateways.mjs --live --gateway bluesminds --model meta/llama-3.2-11b-vision-instruct --image assets/fixtures/corpus/shelf-wide.jpg --image assets/fixtures/corpus/a-shopper-reaching-for.jpg --benchmark-manifest build/runtime/maintenance/omniroute_image_qualification_manifest.20260827.json` | UNQUALIFIED / fail closed | 20 fixture cases; model identity stable, but strict schema false, multi-image contract rejected, provider/project-key provenance absent, weighted/panel/subject accuracy `0.1`; no EP002 media |
| text-only `bluesminds/gpt-5.6-sol` incident review | SOL_REVIEW_UNAVAILABLE | 60-second transport abort; no response or source mutation |

The exact capability packet and terminal resolution are persisted at
`build/runtime/maintenance/s15_capability_recovery_decision_packet.S15R-EP002-f0bf554b343fd123ea8812e7fc5eb5eb.item10.json`
and
`build/runtime/maintenance/s15_capability_recovery_decision_resolution.S15R-EP002-f0bf554b343fd123ea8812e7fc5eb5eb.item10.json`.

The repository qualification report is synthetic/provider-free. It does not prove real EP002 S15,
S30, or final media delivery.
