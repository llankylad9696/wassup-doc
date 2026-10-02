Kind: implementation  
Worker: gpt-6-astra  
Title: Add P08 bounded widening and gap-resolution receipts

**Goal:** Resolve only affected gaps using code widening and constrained Opus choices.

**Files/modules to touch:**
- `build/tools/p08_gap_resolution.mjs`
- `build/schemas/GapResolutionV1.schema.json`
- `build/schemas/TerminalGapLedgerV1.schema.json`
- `build/config/llm_routing.json`

**Schemas/fields:** Original requirement, completed variants, providers tried, rejection reasons, protected context, allowable widening, Opus decision receipt, terminal code.

**Acceptance tests:** Direct `build/test/p08_gap_resolution.test.mjs`; no-repeat-query and quota-exhaustion tests.

**Integration-time suites:** Targeted gap recovery and Opus outage pause suite.

**Dependencies:** W288, W292, W298, W304.  
**Out of scope:** Silent generation of evidence/action; model substitution when Opus is unavailable.  
**Report:** `W300-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
