Kind: mechanical  
Worker: gpt-6-luna  
Title: Implement provider-specific query builders and protected-context widening

**Goal:** Enforce provider query limits and preserve protected entity/context during widening.

**Files/modules to touch:**
- `build/tools/lib/query_builder.mjs`
- provider-specific query builder modules
- `build/config/provider_contracts.json`
- `build/schemas/QueryVariantV1.schema.json`

**Schemas/fields:** Provider ID, requirement ID, variant ID, structured params, protected context, effective max chars, contract hash, cursor.

**Acceptance tests:** Direct `build/test/query_builder_limits.test.mjs`; canonical-key and protected-context tests.

**Integration-time suites:** Full retained-provider query matrix and widening suite.

**Dependencies:** W286; P03 requirement schema may be consumed but not required.  
**Out of scope:** Batch orchestration; editorial query choice; Opus calls.  
**Report:** `W288-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W268 exist in .worktrees/W268 (if present); read them critically and reuse only what is correct.
