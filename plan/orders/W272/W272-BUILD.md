Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W272.astra.md

Implement order W272 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W272.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W272/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W272-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Freeze W260 integration baseline and retained Hoover evidence

**Goal:** Establish the migration base from HEAD and preserve retained S01–S08/S05 evidence.

**Files/modules to touch:**
- `plan/orders/W260/W260.report.md`
- `scripts/EP001/`
- retained S01–S08 manifests and hashes
- `build/config/`
- `build/tools/lib/stage_input_fingerprint.mjs`

**Schemas/fields:** Record `engineCommit`, artifact hashes, script hash, narration hash, transcript hash, and baseline report hash.

**Acceptance tests:** Direct `build/test/stage_input_fingerprint.test.mjs`; direct retained-artifact hash test created in `build/test/hoover_retained_hashes.test.mjs`.

**Integration-time suites:** Full W260 integration suite; child-process orchestration and `node --test` aggregators run by Director.

**Dependencies:** None.  
**Out of scope:** Re-running S01–S08; alignment changes; provider calls.  
**Report:** `W272-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
