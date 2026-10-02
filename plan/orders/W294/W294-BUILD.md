Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W294.astra.md

Implement order W294 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W294.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W294/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W294-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Add NarrationAlignmentV1 retained-artifact adapter

**Goal:** Validate and retain word-level alignment as the sole pacing source of truth.

**Files/modules to touch:**
- `build/tools/lib/narration_alignment.mjs`
- `build/schemas/NarrationAlignmentV1.schema.json`
- retained S05 transcript/audio adapters
- `build/tools/lib/stage_input_fingerprint.mjs`

**Schemas/fields:** Audio hash, duration, sample rate, ordered word records with `wordId`, text, start/end, confidence, chapter boundaries, provenance.

**Acceptance tests:** Direct `build/test/narration_alignment.test.mjs`; retained S05 word-timing validation.

**Integration-time suites:** S05 retained-artifact validation and alignment gate suite.

**Dependencies:** W273, W272.  
**Out of scope:** Phoneme records, phoneme aligner, phoneme gate, retranscription.  
**Report:** `W294-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
