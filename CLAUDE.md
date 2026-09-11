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

## Gate and delegated-build authority

Never impersonate the user. Normal production verifies the approved protected baseline; it does not reapprove itself.

During an explicitly user-authorized development build only, the canonical durable delegation may permit `PRODUCTION_AGENT=agent` to re-pin genuinely changed committed protected bytes with `authority=delegated-by-user` and a real delegation ID. This is change control, not production approval. The delegation must be revoked before normal/final production and final preflight/S30 must fail if it improperly remains active.

## Provider/cost behavior

Deterministic/local work first, then the cheapest qualified capable worker. Agent.Space Astra (`gpt-6-astra`) is the active Build-1 architecture authority under the user's explicit takeover delegation; it is not a routine production/review/monitoring worker. Native/local Sol and legacy Sol authority are forbidden. Additional gateways (BluesMinds, AgentRouter, OrcaRouter) are not authoritative for Build-1 unless explicitly re-authorized by the user and requalified.

Astra's Agent.Space response ID, live route telemetry, exact input/repository hashes, active user-delegation ID and expiry must bind each non-deterministic Build-1 work order. Claude Opus/Sonnet and other Agent.Space models are bounded secondary advice only when Astra names the purpose; they cannot become an implicit authority. Build-1 execution remains Luna/Luna-xhigh-only under a current state-bound Astra work order. A route defer pauses only dependent work and never the independent queue.

A provider cooldown blocks only dependent work; continue unrelated ready work. Do not add arbitrary global sleeps or unchanged retries.

## Continuity and anti-fake-completion

- `PIPELINE_STATE.md`, stage journal/status, cursor, manifests, hashes, review attestations and run/delivery evidence are the cross-agent memory.
- Never hand-edit runtime evidence to make the cursor move.
- Never mark a stage done from prose/chat alone.
- Fix the producer/source when a gate fails; do not weaken the gate.
- A green fixture/CI run is not a full real-episode production proof. Use `build/audit/production_readiness_registry.json` for the production-proven boundary.
