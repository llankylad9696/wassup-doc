Kind: architecture  
Worker: gpt-6-astra  
Title: Add word-alignment gate and execution ordering

**Goal:** Make P01→P02→P03 ordering executable, with word alignment required before timing-dependent work.

**Files/modules to touch:**
- `build/tools/execution_map.mjs`
- `build/tools/lib/stage_gates.mjs`
- `build/schemas/RequirementDerivationReceiptV1.schema.json`
- `worker_orchestration.json` if applicable

**Schemas/fields:** Alignment hash, word frontier, stage prerequisites, `MISSING_FIELD`, `STALE_CHECKPOINT`.

**Acceptance tests:** Direct `build/test/alignment_gate.test.mjs`; timing-stage rejection without valid words.

**Integration-time suites:** Full execution-DAG gate suite.

**Dependencies:** W293–W294.  
**Out of scope:** Any phoneme artifact or phoneme route.  
**Report:** `W295-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
