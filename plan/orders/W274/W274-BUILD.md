Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W274.astra.md

Implement order W274 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W274.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W274/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W274-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Convert supervisor persistence to append-only artifact references

**Goal:** Replace large mutable stage payloads with indexed artifact references and journal entries.

**Files/modules to touch:**
- `build/tools/lib/autopilot_supervisor.mjs`
- `build/tools/lib/artifact_journal.mjs`
- `build/tools/lib/work_unit_key.mjs`
- `build/schemas/ArtifactJournalEntryV1.schema.json`

**Schemas/fields:** `journalEntryId`, `workUnitId`, `inputHashes`, `outputManifestHash`, `status`, `attempt`, `recoveryAction`, timestamps.

**Acceptance tests:** Direct `build/test/artifact_journal.test.mjs`; `build/test/supervisor_state_reference.test.mjs`.

**Integration-time suites:** Supervisor crash/restart and multi-worker persistence suites.

**Dependencies:** W273.  
**Out of scope:** Provider pagination; render retry policy; production model routing.  
**Report:** `W274-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W262 exist in .worktrees/W262 (if present); read them critically and reuse only what is correct.
