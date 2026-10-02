Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W283.astra.md

Implement order W283 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W283.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W283/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W283-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Qualify remaining 62-treatment inventory and publish coverage receipt

**Goal:** Qualify every remaining treatment in the registry, not merely the Monday critical-path set.

**Files/modules to touch:**
- `build/config/treatment_registry.json`
- all treatment modules not covered by W278–W282
- `plan/orders/W283/`
- `build/schemas/TreatmentQualificationIndexV1.schema.json`

**Schemas/fields:** One `TreatmentQualificationV1` per treatment; family, verdict, limitations, fixture hash, renderer/tool hashes.

**Acceptance tests:** Direct `build/test/all_treatments_qualified.test.mjs`; registry-to-receipt completeness test.

**Integration-time suites:** Full 62-treatment GPU qualification matrix and Gemini contact-sheet review.

**Dependencies:** W278–W282.  
**Out of scope:** Marking a treatment qualified from registry `enabled: true`; changing user-approved profile rules.  
**Report:** `W283-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
