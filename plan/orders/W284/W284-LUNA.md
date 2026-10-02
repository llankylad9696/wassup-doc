Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W284/W284-DESIGN.astra.md

Implement exactly the Astra decision spec plan/orders/W284/W284-DESIGN.astra.md (same path in this worktree). Luna makes no design decisions: if the
spec is ambiguous or contradicted by the code, stop and report the contradiction. The original order follows for context.

Title: Build ChannelProfileProposalV1 and evidence package

**Goal:** Produce a channel-level profile proposal from competitor/outlier observations without importing competitor media.

**Files/modules to touch:**
- channel builder modules
- `build/schemas/ChannelProfileProposalV1.schema.json`
- `build/schemas/ChannelEvidenceV1.schema.json`
- `build/config/treatment_registry.json`

**Schemas/fields:** Essential/optional/forbidden rules, triggers, treatment families, spacing, cooldowns, required data kinds, fallback IDs, evidence references.

**Acceptance tests:** Direct `build/test/channel_profile_proposal.test.mjs`; unsupported-evidence rejection test.

**Integration-time suites:** Competitor evidence collector and profile proposal review.

**Dependencies:** W276.  
**Out of scope:** Activating a profile; selecting episode assets; production Opus routing.  
**Report:** `W284-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
