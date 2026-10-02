Kind: implementation  
Worker: gpt-6-astra  
Title: Split audio discovery from final music/SFX cue placement

**Goal:** Keep P04 audio discovery parallel while placing final cues after allocation.

**Files/modules to touch:**
- `build/tools/p09_audio_plan.mjs`
- `build/schemas/MusicPlanV2.schema.json`
- `build/schemas/SfxPlanV2.schema.json`
- `build/schemas/AudioCuePlanV1.schema.json`

**Schemas/fields:** Audio candidate IDs, rights receipts, word-timed cue ranges, fades, levels, silence policy, provenance.

**Acceptance tests:** Direct `build/test/audio_plan.test.mjs`; rights/timing mismatch tests.

**Integration-time suites:** Audio discovery and final cue-placement integration suite.

**Dependencies:** W294, W297, W298.  
**Out of scope:** AI33 or unqualified generated audio; phoneme timing; creative routing to Luna.  
**Report:** `W301-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
