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

## Dynamic project/channel contract

The final repository sweep closed an important "installed but not consumed" gap in the creative
control plane. S07's resolved creative contract now hash-binds and consumes:

- the active domain strategy and channel profile;
- one or more registered style profiles/aliases;
- the transition-family/ceiling/safety policy;
- the authored audio-event/foley/ducking policy;
- narrative hook/open-loop/payoff/audience/chapter/sensitive-content policy; and
- presenter mode.

This makes episode/niche/channel/format/pacing/transition/audio/presenter variation data-driven rather
than a reason to edit universal engine source. The default presenter path is the currently active
`faceless` mode. `ai_avatar` and `hybrid_avatar` remain explicit fail-closed `ADAPTER_REQUIRED`
modes until a real adapter and required project IDs exist; the engine may not invent or silently
substitute a presenter. Every shared policy is versioned and content-hash-bound into the creative
contract, so changed creative authority invalidates stale downstream assumptions instead of silently
reusing them.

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

Package-state cleanup is deliberately separate from capability installation. `d3`,
`@remotion/transitions`, `@remotion/three`, and `@types/d3` remain documented as staged/unconsumed;
they are not treated as production features. If workstation `npm why` plus repository import search
confirms they are unused after the coherent merge, remove them only through normal `npm uninstall`
so `package-lock.json` is regenerated and then rerun the complete hardening gate. Never hand-edit the
lockfile to manufacture a smaller dependency graph.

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

## Adoption-gated items are not unfinished V1 work

The final sweep also rechecked historical "install later" items. Local FAISS/vector residency,
local VLM/reranking, CLAP, GPU face/depth stacks, a second orchestration framework/database, a
parallel semantic-QA authority, and the later performance-learning adaptive director remain
adoption-gated or explicitly rejected for current V1. They require suitable hardware and/or a
measured real canary demonstrating a gap in the existing authority. Installing them preemptively
would add duplicate state/QA/orchestration or unusable local infrastructure, not complete the V1
engine. `MIGRATION_ROADMAP.md`, `TOOLING_DECISIONS.md`, and the readiness registry contain the exact
activation boundaries.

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
