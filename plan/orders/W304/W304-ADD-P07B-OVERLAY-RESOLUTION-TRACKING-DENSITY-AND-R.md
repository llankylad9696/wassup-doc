Kind: implementation  
Worker: gpt-6-astra  
Title: Add P07b overlay resolution, tracking, density, and readability validation

**Goal:** Resolve overlays only after base media is fixed and require valid tracking evidence.

**Files/modules to touch:**
- `build/tools/p07_overlay_resolution.mjs`
- `build/tools/tracking_worker.mjs`
- `build/schemas/OverlayResolutionV1.schema.json`
- `build/schemas/TrackingResultV1.schema.json`

**Schemas/fields:** Candidate/media hash, tracker version, confidence/coverage, transform mapping, overlay density, word-timed readability, cooldown groups.

**Acceptance tests:** Direct `build/test/p07_overlay.test.mjs`; failed-tracker and transformed-coordinate tests.

**Integration-time suites:** Opus overlay pass with compact options; render-space tracking suite.

**Dependencies:** W298, W281.  
**Out of scope:** Tags without tracking; Gemini acceptance; arbitrary overlay data.  
**Report:** `W304-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
