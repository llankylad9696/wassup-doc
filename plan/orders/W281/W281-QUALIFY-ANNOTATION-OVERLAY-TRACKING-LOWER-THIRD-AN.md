Kind: implementation  
Worker: gpt-6-astra  
Title: Qualify annotation, overlay, tracking, lower-third, and title family

**Goal:** Qualify all annotations/overlays/lower thirds, with tracking as a hard precondition.

**Files/modules to touch:**
- `tracked-annotation`, lower-third, `stat-callout`, labels, arrows, titles
- tracking worker and transform mapping modules
- `build/schemas/TrackingResultV1.schema.json`
- `plan/orders/W281/`

**Schemas/fields:** `sourceMediaHash`, tracker version, confidence/coverage threshold, transform mapping, entity ID, readability duration.

**Acceptance tests:** Direct `build/test/tracking_result.test.mjs`; direct overlay density/readability tests.

**Integration-time suites:** Render-after-crop/speed-change tracking suite and visual review.

**Dependencies:** W277.  
**Out of scope:** Applying tags to untracked footage; semantic acceptance by Gemini.  
**Report:** `W281-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
