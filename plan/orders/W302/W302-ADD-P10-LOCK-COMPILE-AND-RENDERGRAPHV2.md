Kind: implementation  
Worker: gpt-6-astra  
Title: Add P10 lock/compile and RenderGraphV2

**Goal:** Compile validated allocation, treatment, asset, geometry, data, and audio references into a closed render graph.

**Files/modules to touch:**
- `build/tools/p10_lock_compile.mjs`
- `build/tools/lib/render_graph.mjs`
- `build/schemas/StoryboardLockV2.schema.json`
- `build/schemas/RenderGraphV2.schema.json`
- `build/schemas/AssetClosureV1.schema.json`

**Schemas/fields:** Foreign keys, word-based timing, source hashes, treatment parameters, capability snapshot, rights receipts, renderer dependencies.

**Acceptance tests:** Direct `build/test/render_graph_compile.test.mjs`; missing-ID, stale-capability, and invalid-parameter tests.

**Integration-time suites:** Full P07–P10 compile suite.

**Dependencies:** W298–W301.  
**Out of scope:** Rendering; hand edits to compiled data; production editorial decisions.  
**Report:** `W302-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W266 exist in .worktrees/W266 (if present); read them critically and reuse only what is correct.
