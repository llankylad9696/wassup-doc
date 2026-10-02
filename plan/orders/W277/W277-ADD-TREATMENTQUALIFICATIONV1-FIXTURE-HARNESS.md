Kind: implementation  
Worker: gpt-6-astra  
Title: Add TreatmentQualificationV1 fixture harness

**Goal:** Extend the existing GPU/contact-sheet harness into a repeatable treatment qualification pipeline.

**Files/modules to touch:**
- `build/tools/render_treatment_fixture.mjs`
- `build/tools/lib/treatment_qualification.mjs`
- `build/schemas/TreatmentQualificationV1.schema.json`
- `plan/orders/W271/`

**Schemas/fields:** `fixtureId`, `inputManifestHash`, `renderHash`, output probe, timing/data fidelity checks, Gemini observation receipt, performance metrics, verdict.

**Acceptance tests:** Direct `build/test/treatment_qualification.test.mjs`; direct fixture manifest validator.

**Integration-time suites:** GPU render plus Gemini contact-sheet review, executed by Director.

**Dependencies:** W276; W271 baseline.  
**Out of scope:** Treating Gemini as acceptance authority; qualifying only enabled treatments.  
**Report:** `W277-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Baseline evidence: plan/orders/W271/BASELINE_FINDINGS.md and baseline_summary.json.
