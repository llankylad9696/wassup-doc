# Current requirements ledger

This ledger reflects the current ten-phase supervision map and points to executable contracts. It replaces the dated prototype backlog; historic work-order status belongs in `archive/` and `plan/orders/`.

| ID | Current contract | Status | Evidence |
|---|---|---|---|
| R1 | P1-P10 operator lifecycle groups the 30 atomic S01-S30 engine steps | IMPLEMENTED | `production/EXECUTION_MAP.json`, `PRODUCTION_EXECUTION_BLUEPRINT.md` |
| R2 | Outer supervisor owns intake through non-destructive close | WIRED | `npm.cmd run autopilot -- --watch`, `build/tools/autopilot.mjs` |
| R3 | Direct `gpt-6-luna` subscription; Agent.Space only under configured quota fallback | WIRED | `build/tools/autopilot.mjs`, `build/config/worker_orchestration.json` |
| R4 | Deprecated dynamic catalog families are rejected before selection and dispatch | TESTED | `build/tools/lib/model_worker_pool.mjs`, `build/tools/lib/opencode_worker_executor.mjs` |
| R5 | Fixtures and CI do not prove a complete real P1-P10 job | NOT_YET_PROVEN | `build/audit/production_readiness_registry.json` |
