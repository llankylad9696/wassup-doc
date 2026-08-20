# Full-project hardening — handover readiness audit

This record summarizes the repository-side audit performed before workstation integration. It is
observational; executable gates, `production/EXECUTION_MAP.json`, live runtime state and the exact
GitHub Actions result remain authoritative.

## Executable contract

- `production/EXECUTION_MAP.json` remains the S01-S30 machine authority.
- `build/tools/test_production_readiness_registry.mjs` proves the map is a contiguous unique S01-S30
  sequence and that every package route named by the map exists in `package.json`.
- `PRODUCTION_EXECUTION_BLUEPRINT.md` is tested as a human projection of that machine map.
- Normal production entry remains `npm.cmd run autopilot -- --watch`; per-stage commands remain
  diagnostics, recovery or internal supervisor routes.
- The readiness registry deliberately keeps the complete real-episode state
  `NOT_YET_PROVEN`; hosted/offline tests are not relabeled as real S01-S30 completion.

## Compatibility/dead-tooling audit

No compatibility alias was removed merely because its filename is historical. EP002 has durable
lineage that still names the Grocery compatibility entrypoints documented in
`PORTABILITY_BOUNDARY.md`; their explicit death condition is closure of the active episode lineage.
Until that condition is true, deleting or renaming them would be a recovery/state migration, not
cleanup.

The execution-map reachability regression is the deletion boundary for mapped package routes: a
mapped route cannot silently disappear. Conversely, manual aliases that remain documented as
engineering/recovery diagnostics are not treated as dead only because normal production does not
invoke them directly.

Repository code search on the reviewed branch returned no `TODO` or `FIXME` hits. Historical prose,
migration notes and compatibility comments are not executable authorization. Where old sections of
`PRODUCTION_MASTER.md` remain for provenance, its explicit current override plus the execution map
and executable gates supersede those sections; do not revive old per-episode approval, sourcing or
mandatory-revision behavior from historical text.

## External review gateways

The release now contains:

- trusted fixed credential destinations for BluesMinds, AgentRouter and OrcaRouter;
- secret-safe OpenAI-compatible catalog/chat/image transport;
- explicit requested/actual model identity;
- bounded inline media;
- typed auth/credit/cooldown/provider/transport failure classes;
- a canonical live benchmark producer that binds manifest, adjudication, media, policy, production
  review-contract and qualification-harness hashes;
- deterministic threshold scoring and actual-model stability checks;
- regression coverage in both the full Node 22 suite and Node 24 critical suite.

This does **not** make the provider routes production-authoritative. All three remain
`UNQUALIFIED` in the readiness registry until real key-bound workstation evidence passes, and the
current release intentionally does not wire an otherwise unwired maintenance adapter into S15/S27.
See `build/audit/REVIEW_GATEWAY_QUALIFICATION.md`.

## Documentation reconciliation

The handover authority order is consistent across `AGENTS.md`, `CLAUDE.md`,
`CROSS_AGENT_HANDOFF.md`, `CODEX_MAIN_INTEGRATION.md`, the execution blueprint, portability boundary
and readiness registry: executable gate/schema + live machine state > execution map > current master
override > human blueprint/channel prose/history.

`build/audit/FIXTURE_EPISODE_STATUS.md` correctly describes fixture/CI evidence as contract proof,
not real provider/episode proof. `PORTABILITY_BOUNDARY.md` correctly keeps Grocery filenames as
active-episode compatibility aliases rather than universal semantics.

## Remaining workstation/live-only requirements

Repository handover is ready only after the exact final branch head has a successful `Full project
hardening` workflow. Workstation integration then still must perform the steps in
`CODEX_MAIN_INTEGRATION.md`: clean coherent merge, local locked install/audit/full+stress+critical and
architecture/gate/blueprint checks, one canonical protected-baseline re-pin under valid delegated
build authority when required, delegation revocation, push verification, then canonical resume from
live state.

Optional external-gateway qualification is separate maintenance work and must use real adjudicated
current-project evidence. Full engine promotion to `PRODUCTION_PROVEN` is later still: the readiness
registry requires three complete real episodes across two contexts with zero manual state edits,
normal source edits, unbounded retries or false completion.
