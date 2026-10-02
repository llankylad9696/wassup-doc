Kind: implementation  
Worker: gpt-6-astra  
Title: Add P06 real inventory summary, signature coverage, and gate

**Goal:** Summarize only validated inventory and expose base/signature/overlay/data/treatment coverage separately.

**Files/modules to touch:**
- `build/tools/lib/inventory_summary.mjs`
- `build/schemas/InventorySummaryV1.schema.json`
- `build/schemas/CoverageMatrixV1.schema.json`
- `build/schemas/InventoryGateV1.schema.json`

**Schemas/fields:** Usable IDs by kind, provenance, rights/technical/relevance state, duration, treatment options, signature coverage, terminal gaps.

**Acceptance tests:** Direct `build/test/inventory_summary.test.mjs`; pending/rejected/proxy-only exclusion tests.

**Integration-time suites:** P04→P06 synthetic pipeline and stale-candidate invalidation.

**Dependencies:** W291.  
**Out of scope:** Beat allocation; widening; accepting unqualified treatments.  
**Report:** `W292-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
