# W156 Resume Anytime

`npm.cmd run resume:audit -- --episode EPxxx` reads channel evidence without running
providers, changing cursors, acquiring spend locks, or writing journal events.
`--json` returns schema version one. Text output has one row per recovery stage:

`S08 COMPLETED_STALE class=a cause=provider-preflight-refresh AUTO_REFRESH ...`

Gate rows name their stage, status, decision, and the exact missing scope or budget.
The process exits one when human-input stops exist or the audit cannot evaluate
required evidence. Conditional generation requirements are marked in JSON. Unknown
AI33 credits are explicitly reported: this engine has no persisted balance contract,
and an offline audit cannot promise future provider capacity or pricing.

The watcher records the same report in `build/runtime/resume_audit.json` at startup
and adoption. The ship script prints it after adoption without blocking release.
Validated adoption writes `build/runtime/engine_release_adoption.json`; a watcher
observes it within a quarter second and schedules the normal leased claim path
immediately. That notification does not grant repair authority. Release validation,
repair fingerprints, and one permitted post-release retry remain enforced.

## Time-Bound Inputs

`build/config/staleness_reconciliation.json` exposes the audited inventory in
`timeBoundInputs`, also included in audit JSON.

| Cause | Class | Behavior |
| --- | --- | --- |
| Provider preflight | a | S08 refreshes its four-hour stamp with a zero-cost health probe. |
| Capability leases | a | Startup rechecks dependency leases after expiry. |
| Provider health and documentation | a | Maintenance refreshes observations without invalidating completed content. |
| Provider quota windows | a | Re-evaluate recorded reset eligibility; no paid work during the check. |
| Image-route health | a | The thirty-minute failed-route window expires automatically. |
| LLM response cache | b | A new authorized call may cost money; completed artifacts do not expire. |
| Review-route qualification | b | New dispatch requires current qualification and existing provider authority. |
| Provider search cache | a | New acquisitions refresh metadata; existing batches retain their identity. |
| Acquisition proof | a | Reissue only from validated scope and inputs; expired grants are never reused. |
| Rights freshness | a | Recheck metadata; actual license expiry remains a policy stop. |
| Registry maintenance | a | Refresh observational evidence; treatment adoption remains governed. |
| Dispatch reservations | a | Owner reconciliation and fresh scoped dispatch; completed output remains valid. |

Only S08 currently checks wall-clock expiry in the completed-stage resolver.
S03 validates chronology and bindings, not elapsed age. Other entries belong to
startup or dispatch, so elapsed time does not retire their completed stage evidence.
Delegation expiry is an authorization boundary and cannot be renewed by the engine.

An upstream-only cascade is `upstream-pending`. Refreshing the first stale stage
re-resolves downstream evidence without rebuilding it. Attempts are keyed by current
artifact hashes, recorded bindings, and the validator fingerprint containing the
stamp expiry. Polling cannot create a new attempt; a renewed stamp can. Attempt
markers are durable before execution and survive overwritten latest-status rows.

Validation uses temporary fixture roots. No channel state, gate pins, or legacy
candidate identity contracts are changed by this work order.
