Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W293/W293-DESIGN.astra.md

Implement exactly the Astra decision spec plan/orders/W293/W293-DESIGN.astra.md (same path in this worktree). Luna makes no design decisions: if the
spec is ambiguous or contradicted by the code, stop and report the contradiction. The original order follows for context.

Title: Convert S06 to ScriptPackageV2 and add contextual fields

**Goal:** Preserve retained prose while adding claims, entities, aliases, era, place, action, sources, and negative context.

**Files/modules to touch:**
- `scripts/EP001/script.md`
- S06 conversion modules
- `build/schemas/ScriptPackageV2.schema.json`
- `build/tools/lib/script_package.mjs`

**Schemas/fields:** Ordered chapters/beats, claims, entities, aliases, dates, places, actions, source refs, pronunciations, negative context, standards status.

**Acceptance tests:** Direct `build/test/script_package.test.mjs`; no-keyword-only requirement fixture.

**Integration-time suites:** Retained S06 conversion and evidence validation.

**Dependencies:** W273, W272.  
**Out of scope:** Rewriting retained script prose; candidate selection; phoneme alignment.  
**Report:** `W293-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
