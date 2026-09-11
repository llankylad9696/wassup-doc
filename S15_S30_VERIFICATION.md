# S15-S30 verification

> **Historical snapshot — 2026-08-27.** This report is intentionally retained as audit evidence for
> the branch and commit named below; it is not the current Build-1 status or an authorization to
> replay its provider decisions. Current Build-1 authority is Agent.Space Astra (`gpt-6-astra`),
> and current gate/runtime evidence in `build/gate_manifest.json` and `build/runtime/` outranks this
> snapshot. Native/local Sol and legacy Sol routes are not current authority.

This report is bound to branch `codex/overnight-p1-repairs` at commit
`1000d335056ca92b9726b47f2339b92b698f271f`. Repository fixtures and live EP002 evidence are
kept separate.

## Repository evidence

The clean detached-checkout qualification passed on 2026-08-27:

- `node build/tools/qualify_s15_s30_release_candidate.mjs`
- 16 contiguous stages (S15 through S30)
- 31 deduplicated fixture tests
- provider calls allowed: false
- network requests allowed: false
- source mutation observed: false
- report: `build/runtime/acceptance/s15_s30_repository_qualification.json`
- report SHA-256: `D68C8DE8BD538516E8D78725DB971D53D504314F5914876129478244D2B57535`

Every stage result in the report is `passed: true`. This is repository qualification, not a real
EP002 completion claim.

Protected validation for the same commit is recorded in
`build/runtime/protected_validation_evidence.json`:

| suite | result | elapsed |
| --- | --- | ---: |
| critical | 33/33 | 29.39 s |
| all | 125/125 | 124.75 s |
| stress | 60/60 | 52.33 s |

The protected baseline was re-pinned at `2026-08-27T13:23:30.249Z` with delegated build ID
`build-50a7ba9c-f08d-48d3-beef-09d0b0bc6769`; the gate record is in `build/gate_manifest.json`.

## Live EP002 S15 evidence

The canonical supervisor resumed the exact continuation without egress:

- status: `s15-source-deficiency-restored-residual-review-pending`;
- continuation: `S15R-EP002-f0bf554b343fd123ea8812e7fc5eb5eb`;
- plan identity: `5116ddea39eef054e1519db483897e3604a0137eb6954b91bf3e9b445e37dcfb`;
- exact plan: 15 units (13 image, 2 temporal);
- worker calls: 0; provider calls: 0; network requests: 0;
- continuation status: `consumed`; restart idempotent: `true`.

The deterministic sealed-input projection has:

- 3 unique provider-bound units before the image-lane circuit;
- 3 image units and 0 temporal units in that projection;
- 0 units with admissible evidence newly admitted by this run;
- transmission closed;
- adaptive widening disabled and broad replay forbidden.

The canonical exclusion removes the dead 1024px edge:

`item06_thomas_shot011_stock / openverse:195fe3f2-a2f5-4066-b9b6-c579b6585ed8 / 853d8c1b...`

because its width is below the 1200px minimum. The exact assertion proves it is absent from
provider-bound routing. The next minimum image unit is
`item10_wonder_bread_shot016_stock / wikimedia:41911578`; it is deferred because the only
qualified image lane is circuit-open after two inadmissible outputs.

The current provider-free measurement remains:

`164 resolved / 30 unresolved / 164 provisional / 0 final`, solver `INCOMPLETE`, with zero new
admitted edges. Evidence is in
`build/runtime/maintenance/s15_restored_residual_measurement.after-image-circuit.json`.

The current exact capability decision is sealed to one allocation:
`item10_wonder_bread_shot016_stock / wikimedia:41911578 / 6081aae...`. It is classified first as
`ALTERNATE_REVIEW_CAPABILITY_REQUIRED`; the one bounded BluesMinds vision qualification then
failed closed on strict output, multi-image support, provenance, and benchmark quality. The
typed resolution is `TERMINAL_EXTERNAL_BLOCKER` and is recorded in
`build/runtime/maintenance/s15_capability_recovery_decision_resolution.S15R-EP002-f0bf554b343fd123ea8812e7fc5eb5eb.item10.json`.
No EP002 provider/network call was opened by this decision or qualification.

## S16-S30 boundary

S16 through S30 are covered and passing in the repository qualification only. They have not been
executed for the real EP002 job because S15 has not produced a complete current attestation.
S16 must reject the current incomplete state; no downstream live stage has been claimed.

## External blocker and anti-loop state

The original bounded fixture-only qualification attempt targeted
`omniroute / gemini/gemini-2.5-flash-lite / s15-image-semantic-v1`. The text probe failed closed
because resolved provider/model telemetry was missing. Image probes then received an explicit
`429 model_cooldown`. No EP002 media was transmitted. The typed record is
`build/runtime/maintenance/s15_image_lane_qualification_blocker.20260827.json`.

The only authorized materially different qualification attempted
`bluesminds / meta/llama-3.2-11b-vision-instruct` and also remained unqualified. A legacy direct
Sol engineering route was attempted once for that historical bounded decision and recorded as
unavailable at
`build/runtime/maintenance/sol_review_unavailable.EP002-S15-capability-blocker-20260827.json`.
That event does not authorize Sol for the current Build-1 build.

The exact model/contract lane is circuit-open. Do not replay it without a distinct
provenance-complete qualified route. The deterministic projection strategy received GO and was
not replaced by a versioned supersession projection; no projection NO-GO occurred.

## Completion boundary

The repository is qualified for controlled workstation acceptance, but EP002 is not S15 PASS and
there is no S28, S29 or S30 live evidence. Continue only after a provenance-complete qualified
image route or another contract-valid provider-free edge becomes available, then
`admit -> planner -> solve -> verify` before any additional external unit. Do not retry the
circuit-open or failed qualification strategies.
