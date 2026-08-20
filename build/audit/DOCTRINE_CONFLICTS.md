# Doctrine conflicts — current resolution register

This file records the **current** resolution of doctrine/code conflicts. Historical investigation detail belongs in Git history and dated audit/lesson records. It is not an alternate execution plan.

Authority order:

1. executable gates/schemas and live machine state;
2. `production/EXECUTION_MAP.json`;
3. current Phase 3.4/schema-v3 overrides in `AGENTS.md` / `PRODUCTION_MASTER.md`;
4. `PRODUCTION_EXECUTION_BLUEPRINT.md`;
5. channel/profile prose.

If prose disagrees with current executable authority, the disagreement is a defect to correct. Never pick the easier version at runtime.

## A. Media-review scoring — resolved

Authoritative owner: `build/tools/lib/review.mjs` plus the current media-review policy/gates.

Current invariant:

- there is no universal hard `action` floor;
- there is no universal hard `audienceFit` floor;
- action remains a scored dimension when relevant to video;
- semantic/weighted floors, `mustShow`/`mustAvoid`, rights, evidence and current artifact identity remain enforced by current code;
- tolerant review may not be used as permission to approve irrelevant or unsafe evidence.

Old prose that asserted `action >= 8` or a separate `audienceFit` floor is historical and must not be restored without changing the actual policy and its regression evidence.

## B. Human / agent boundary — Phase 3.4 current contract

The old fixed-count "two/three/four user stops per episode" model is retired for **normal delivery**.

Normal production uses the persistent supervisor and may proceed from intake through S30 without routine per-stage user prompts when the approved engine, credentials/capabilities and episode inputs are valid.

### Normal autonomous work

These are not user approval stops:

- configured production-mode establishment by the persistent supervisor;
- normal preflight;
- owned-library review;
- media review and bounded recovery;
- storyboard author/reviewer cycles;
- music/SFX author/reviewer cycles;
- guarded S25 assembly;
- S27 semantic/visual review;
- S28-S30 delivery verification/finalization/non-destructive close;
- deterministic/review recovery allowed by the current execution map.

### Conditional user-only boundaries

These exist only when their condition occurs; they are not a routine per-episode count:

| Boundary | Current classification |
| --- | --- |
| Protected engine/policy baseline genuinely changed | **Change-control boundary.** Normal user reapproval or the narrowly scoped active delegated-build route may re-pin according to gate policy. An agent never impersonates user. |
| Missing/expired credential, unavailable required provider with no qualified route, OS/account permission, destructive external operation, or another genuine external dependency | **External blocker.** Persist the typed block; do not manufacture progress. |
| Product/creative/business decision for which the approved policies have no deterministic safe answer | **User/product decision**, rare and explicit. |
| Optional destructive final acceptance/reset | **User-only maintenance.** Separate from normal S28-S30 delivery completion and never inferred/combined by an agent. |
| Build delegation activation | Requires the user's explicit development-build authorization; once active, actions remain attributed to `agent`, `authority=delegated-by-user`, never to `user`. |

The old `claude-only` image-prompt handoff is not the current automatic S17 production contract. S17 follows the execution map's registered residual-generation route and independent review. No ad hoc image provider becomes a user stop merely because older prose mentioned it.

## C. Persistent supervisor / assembly ownership — resolved

Normal S25 guarded assembly is owned by the outer/persistent supervisor through the canonical `run:episode` capability. Bare render/concat entry points remain guarded diagnostics.

Any document saying "assembly is always user-owned" is stale. Optional local diagnostic execution is not the normal production owner.

## D. Storyboard convergence — resolved

S21 is bounded convergence, not a ritual three-pass requirement.

Current machine rule:

- at least one authored revision + independent review;
- lock after the first clean independent review;
- a failed review requires a changed finding-resolving revision;
- maximum three reviewed revisions.

S22 owns the deterministic aggregate bridge after S21; `build/data.mjs` is a compatibility artifact produced by that bridge, not a creative source-of-truth.

## E. Portability / domain semantics — resolved for V1 architecture

Universal behavior resolves from approved runtime profile/context and `build/config/domain_strategies.json`.

- `generic` is channel-neutral.
- `grocery-label-investigation` contains the current Grocery Verdict compatibility behavior.
- Historical Grocery filenames in active EP002 lineage may remain as compatibility identifiers, but specialized provider/source semantics are behind the strategy implementation boundary.
- An explicit unknown domain strategy fails closed.
- A new episode/topic/channel/niche/language/format should not require editing universal engine code.

Cross-context portability is currently **TESTED**, not yet **PRODUCTION_PROVEN**; the readiness registry owns that distinction.

## F. Tool/adoption status — truthful lifecycle required

Installed, declared, implemented, wired, tested and production-proven are different states.

Use `build/audit/production_readiness_registry.json` and `CAPABILITIES.md` rather than old "adopted" prose.

The following are deliberately adoption/hardware/measured-canary gated, not missing V1 work:

- local FAISS/vector catalog and local multimodal embed/rerank stack;
- local VLM reviewer;
- CLAP/local semantic audio search;
- GPU face/depth zone stack;
- second orchestration/database layers;
- a parallel semantic-QA authority;
- the post-V1 adaptive creative director.

S27 semantic QA itself is already implemented/tested; only an alternate local implementation remains adoption-gated.

## G. Production proof — current truth

A green fixture/CI run proves contracts, not a complete real episode.

The universal S01-S30 engine is currently `TESTED`; full real-episode production state remains `NOT_YET_PROVEN` until the conditions in `build/audit/production_readiness_registry.json` are satisfied.

That means:

- integrate the reviewed release on the real workstation;
- resume EP002 from canonical local state and finish it truthfully through S30;
- complete the configured repeatability proof across multiple episodes/contexts without manual state surgery, normal source edits, unbounded retries or false completion;
- only then promote the engine to `PRODUCTION_PROVEN`.

## H. Documentation maintenance rule

Operational documents should point to machine authority rather than copy long command/stage lists that drift. Historical incident notes may remain only when clearly marked as history and not discoverable as the current next action.

A document that live tooling reads is not safe to delete merely because some prose is stale; update it or replace it with a concise compatibility pointer instead.
