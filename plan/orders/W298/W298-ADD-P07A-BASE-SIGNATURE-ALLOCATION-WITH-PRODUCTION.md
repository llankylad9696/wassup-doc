Kind: implementation  
Worker: gpt-6-astra  
Title: Add P07a base/signature allocation with production Opus routing

**Goal:** Allocate only validated IDs and qualified treatments; use Opus 5.5 in production, Astra only for build-time lane work.

**Files/modules to touch:**
- `build/tools/p07_base_allocation.mjs`
- `build/schemas/StoryboardAllocationV1.schema.json`
- `build/schemas/BeatAllocationV1.schema.json`
- `build/config/llm_routing.json`

**Schemas/fields:** `beatId`, word-based start/end, candidate/treatment IDs, opportunity IDs, rationale, fallback chain, parameter options, Opus budget receipt.

**Acceptance tests:** Direct `build/test/p07_base_allocation.test.mjs`; no-fabricated-ID and mandatory-signature tests.

**Integration-time suites:** Opus compact-option allocation suite; production routing suite.

**Dependencies:** W292, W296, W297.  
**Out of scope:** Phoneme timing; overlay tracking; Luna editorial decisions.  
**Report:** `W298-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
