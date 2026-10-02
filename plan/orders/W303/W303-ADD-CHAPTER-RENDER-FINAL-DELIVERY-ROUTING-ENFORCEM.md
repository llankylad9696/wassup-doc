Kind: integration  
Worker: gpt-6-astra  
Title: Add chapter render, final delivery, routing enforcement, and acceptance gates

**Goal:** Complete P11–P13 and enforce the approved production model policy.

**Files/modules to touch:**
- `build/tools/p11_render_chapters.mjs`
- `build/tools/p12_delivery.mjs`
- `build/tools/p13_finalize.mjs`
- `build/config/llm_routing.json`
- `build/config/worker_orchestration.json`
- `build/test/production_routing.test.mjs`
- `build/test/acceptance_matrix.test.mjs`

**Schemas/fields:** Chapter manifests, QA verdicts, final QA, delivery verification, retention receipt, typed outage paths, model provenance.

**Routing requirements:**
- Remove all current `gpt-6-astra` entries from production routing/orchestration.
- No production route may name `gpt-6-astra` or Sol.
- Opus 5.5 handles creative/editorial decisions and pauses on outage.
- Luna handles bounded extraction/scoring/query expansion only: Codex A, then B, then Agent.Space overflow.
- Gemini/Gemma remains observer-only with `mayAccept: false`.

**Acceptance tests:** Direct `build/test/production_routing.test.mjs`; `build/test/final_delivery_verification.test.mjs`; direct no-substitution/outage tests.

**Integration-time suites:** Director runs:
- chapter render/QA;
- concat and post-concat watch-through;
- full crash-resume matrix;
- synthetic pipeline;
- provider, rights, tracking, no-fabricated-ID, and 3D reachability suites;
- Hoover chapter canary and full restart metrics.

**Dependencies:** W302, W283, W285, W300.  
**Out of scope:** Restarting Hoover automatically; accepting failed mandatory treatments; substituting Luna for Opus.  
**Report:** `W303-READY-TO-SHIP: yes|no`

#

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W266 exist in .worktrees/W266 (if present); read them critically and reuse only what is correct.
