Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W279.astra.md

Implement order W279 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W279.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W279/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W279-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Qualify data and motion-graphics treatment family

**Goal:** Qualify all data/motion-graphics treatments, including mandatory count-up and animated chart.

**Files/modules to touch:**
- treatment implementations and schemas for `count-up`, `animated-bar-chart`, `mk-line-graph`, `chart`, `decline-chart`, `number-wheel`, `split-flap-board`, `stat-callout`
- `build/config/treatment_registry.json`
- `plan/orders/W279/`

**Schemas/fields:** Typed values, units, source/claim linkage, number formatting, duration, easing, locale, missing-data behavior.

**Acceptance tests:** Direct `build/test/data_treatment_schema.test.mjs`; direct numeric fidelity tests.

**Integration-time suites:** GPU fixture renders and contact-sheet review.

**Dependencies:** W277.  
**Out of scope:** Inventing data; selecting charts for beats; Opus calls.  
**Report:** `W279-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
