# CLAUDE.md — Grocery Verdict project/channel delta

All universal rules in `AGENTS.md`, the current schema-v3 override in `PRODUCTION_MASTER.md`, `PRODUCTION_EXECUTION_BLUEPRINT.md`, and `production/EXECUTION_MAP.json` apply equally to Claude and Codex. This file contains only Grocery Verdict/editorial deltas and reminders that are still current.

## Normal production

Normal production is persistent and autonomous:

```powershell
npm.cmd run autopilot -- --watch
```

The persistent/outer supervisor owns normal intake/configured mode/preflight, bounded recovery, S25 guarded assembly, S26 routing, S27 review orchestration, S28-S30 delivery and non-destructive close. Manual mode/preflight/stage/assembly commands are diagnostics/maintenance, not the normal per-episode user workflow.

Read `CONTINUE_HERE.md` and the canonical machine state on every resume. Never infer production state from chat.

## Editorial ownership

Claude permanently owns the final script/evidence wording and YouTube metadata when those artifacts are required. Codex and Claude otherwise use the same engine, files, providers, gates and review contracts.

Write/revise scripts against `SCRIPT_RESEARCH_CONTRACT.md`. Unsupported health, legal, regulatory, recall, lawsuit, testing, ingredient, package, or product claims cannot enter narration.

Read `CAPABILITIES.md` plus `CAPABILITIES_FOR_CLAUDE.md` before editorial work; the latter is the current Grocery-specific capability delta, not a second universal engine map.

## Grocery Verdict evidence/media default

The channel is evidence-led. Exact product/package/label/regulatory claims require truthful supporting evidence/media; generic grocery footage cannot prove a product-specific claim.

The active domain strategy is resolved through `build/config/domain_strategies.json`. Grocery-specific USDA/openFDA behavior is isolated behind the `grocery-label-investigation` compatibility strategy. Historical `grocery` filenames in EP002 lineage are compatibility identifiers, not universal semantics.

### Treated-still/context rule

Do not force an irrelevant action clip onto a beat merely because video was originally requested. If the actual factual/evidence requirement can be represented truthfully by a reviewed still/document/context asset, recover through the typed media-plan/review path and lock the correct treatment. Do not change media class informally inside the renderer.

Beats with no truthful sourced evidence do not automatically become AI images. Designed scenes are valid only for representable explanatory/editorial functions; factual source evidence must remain factual.

### Generated media

Generated media is residual-only after explicit terminal eligibility. Current automatic S17 behavior follows the execution map/package routes and registration/independent-review contracts; no ad hoc image API becomes a fallback merely because a key exists.

Never generate counterfeit real brand packaging, labels, certifications, recall notices, legal/source documents, lab results, or other evidence artifacts. Required reconstruction disclosure is added/verified by project code, not trusted to model-rendered text.

## Independent review

Actual media must be visually/audibly inspected through current review artifacts; metadata similarity is not evidence.

The live candidate floor is owned by `build/tools/lib/review.mjs`. There is **no universal hard action floor and no audienceFit floor**. Do not reintroduce either from old prose. `mustShow`/`mustAvoid`, rights, semantic and current review-contract evidence still remain mandatory.

`PROVISIONAL_SELECTED` is not `FINAL_SELECTED`. S16 may apply only the current globally valid final assignment.

## S15 bounded recovery

Build/stabilization authority, terminal production recovery, provider qualification, and media
transmission are independent capabilities. A delegated gate re-pin may not reopen a terminal S15
frontier unless the commit-bound authority snapshot explicitly grants `production-recovery`; a
work order may describe required review without granting egress. Every multimodal adapter and
paid review lane must fail closed immediately before transport unless exact episode, purpose, and
provider transmission authority is active.


S15 must not become an unbounded engineering/review loop.

- Keep transport/cooldown, coverage, semantic, action-window, assignment, rights and ledger/cache causes typed separately.
- Prefer deterministic conflict-core/solver-only reassignment before buying new vision judgments.
- Review/materialize only the minimum exact current alternatives capable of relieving the proven deficit.
- Open sparse acquisition only when the current pools genuinely lack a required resource class.
- Action-required video remains a temporal/window problem.
- Consumed bounded recovery may not fall through to ordinary adaptive widening.
- No explicit next frontier means reconcile-or-stop.

## Storyboard and rendering

S21 is bounded convergence, not a mandatory three-pass ritual: lock after the first clean independent review; failed reviews require finding-resolving changed revisions; maximum three reviewed revisions.

S22 owns the deterministic lock/compile/geometry/render-input/compatibility-serialization bridge. Never hand-edit `build/data.mjs` and never make the bridge invent creative copy, evidence meaning or scene placement.

The renderer executes resolved decisions. It does not choose media, infer editorial strategy, invent treatment rules, or substitute assets because they are easier to render.

## Semantic QA and delivery

S25 guarded assembly is supervisor-owned. S26 routes the current run. S27 is a real autonomous independent multimodal review of current rendered frames against bound storyboard intent. FAILs are repaired at their producer/source and returned through S25 with valid unchanged work reused.

S28-S30 verify/finalize/close the real current delivery non-destructively. Optional destructive final-acceptance/reset maintenance remains separate and user-only; it is not required before a normal S30 delivery is complete.

## Build-1 C0 control-plane boundary

The C0 foundation is represented by the active schema-v2 authority record in
`build/runtime/build1_authority.json`. It is exact-head and branch bound, and
`build/tools/control_plane_writer.mjs` is the exclusive writer for the listed
control-plane paths. A pending or inconsistent C0 transaction is fail-closed;
no consumer may infer readiness from a partial write. The C0 capability is not
production recovery, provider egress, EP002 mutation, gate re-pin, cleanup, or
any other scope escalation.

## Gate and delegated-build authority

Never impersonate the user. Normal production verifies the approved protected baseline; it does not reapprove itself.

During an explicitly user-authorized development build only, the canonical durable delegation may permit `PRODUCTION_AGENT=agent` to re-pin genuinely changed committed protected bytes with `authority=delegated-by-user` and a real delegation ID. This is change control, not production approval. The delegation must be revoked before normal/final production and final preflight/S30 must fail if it improperly remains active.

## Provider/cost behavior

Deterministic/local work first, then the cheapest qualified capable worker. Sol is not a routine production/review/monitoring model. Additional gateways (BluesMinds, AgentRouter, OrcaRouter) are not authoritative until their explicit models pass live qualification/benchmark policy.

A provider cooldown blocks only dependent work; continue unrelated ready work. Do not add arbitrary global sleeps or unchanged retries.

## Continuity and anti-fake-completion

- `PIPELINE_STATE.md`, stage journal/status, cursor, manifests, hashes, review attestations and run/delivery evidence are the cross-agent memory.
- Never hand-edit runtime evidence to make the cursor move.
- Never mark a stage done from prose/chat alone.
- Fix the producer/source when a gate fails; do not weaken the gate.
- A green fixture/CI run is not a full real-episode production proof. Use `build/audit/production_readiness_registry.json` for the production-proven boundary.

## Build-1 Astra full-overhaul and output-ceiling contract

The user has explicitly authorized Astra to redesign or replace any architecture, gate, validator, document, agent instruction, folder, setup or mechanism required to finish the engine. Astra is the primary architecture/orchestration authority. If a typed Astra-unavailable record is active, authenticated Claude subscription Opus 5.5 may operate as the single fallback authority with the same Build-1 authority capabilities and bounded full-overhaul scope until Astra returns; Astra and Opus are never concurrent authorities. Luna-xhigh workers execute only the exact bounded order from the active authority and never self-expand scope.

Every Astra/Opus-authority/Luna request declares `max_output_tokens`, reserves at least 35% final-response headroom, and requires strict compact JSON with authority mode, protocol, effort/request/response/usage telemetry, exact changed paths/tests/evidence, blockers and next action. A token-count overage is inspected before classification: if the envelope terminates normally, contains complete non-empty text, passes strict JSON/schema validation, and includes the required telemetry/report fields, record `complete_with_usage_overage` with the requested and returned counts and obtain the active authority's disposition. Do not quarantine solely because usage is a few tokens over the logical request ceiling. Actual truncation/ceiling termination, incomplete/empty/no-text output, malformed/schema-invalid output, missing termination, payload-ceiling breach, or unverifiable evidence remains non-authoritative and is quarantined. The active authority should diagnose once project-wide, dispatch dependency-aware independent lanes in parallel, and receive one compact completion/blocker report rather than serial read-and-report chatter.
