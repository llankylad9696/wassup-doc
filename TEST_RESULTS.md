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

The repository qualification report is synthetic/provider-free. It does not prove real EP002 S15,
S30, or final media delivery.
