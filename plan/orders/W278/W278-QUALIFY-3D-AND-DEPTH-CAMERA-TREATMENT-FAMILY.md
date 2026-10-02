Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify 3D and depth/camera treatment family

**Goal:** Qualify the 3D/camera family, including executable real-model and fallback paths.

**Files/modules to touch:**
- `build/config/treatment_registry.json`
- `build/tools/render_treatment_fixture.mjs`
- treatment implementations for `object-3d`, `camera-rig-depth-stack`, `parallax-zoom`, `parallax-unzoom`, `push-in`, `pull-back-reveal`, `rack-focus`, `camera-dolly-zoom`
- `plan/orders/W278/`

**Schemas/fields:** Real Poly Haven/NASA model input, procedural fallback, camera parameters, disclosure policy, renderer dependency.

**Acceptance tests:** Direct `build/test/treatment_3d_schema.test.mjs`; direct camera parameter tests.

**Integration-time suites:** GPU renders and Gemini contact-sheet review; Director owns child-process suites.

**Dependencies:** W277.  
**Out of scope:** Provider discovery; allocation decisions; claiming `object-3d` qualified without visual evidence.  
**Report:** `W278-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Baseline evidence: plan/orders/W271/BASELINE_FINDINGS.md and baseline_summary.json.
