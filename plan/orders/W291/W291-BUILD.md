Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W291.astra.md

Implement order W291 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W291.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W291/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W291-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Add P05 rights, technical, relevance, and capability workers

**Goal:** Validate candidates independently and fail closed on rights, technical, relevance, or treatment capability.

**Files/modules to touch:**
- `build/tools/lib/candidate_checks.mjs`
- existing S15 review/policy logic
- `build/tools/lib/media_probe.mjs`
- `build/schemas/RejectionLedgerV2.schema.json`
- `build/schemas/UncertaintyLedgerV1.schema.json`

**Schemas/fields:** Check type/status, evidence refs, Gemini observation, Luna score/extraction fields, Opus adjudication receipt, treatment compatibility.

**Acceptance tests:** Direct `build/test/candidate_checks.test.mjs`; unknown-rights and thumbnail-only rejection tests.

**Integration-time suites:** Full P05 worker suite; Gemini observation runs by Director.

**Dependencies:** W290, W276, W287.  
**Out of scope:** Gemini acceptance; invented candidate fields; allocation.  
**Report:** `W291-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W264 exist in .worktrees/W264 (if present); read them critically and reuse only what is correct.
