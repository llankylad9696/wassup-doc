Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W290.astra.md

Implement order W290 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W290.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W290/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W290-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Convert adapters to CandidateV2 and quarantine unknown fields

**Goal:** Normalize every provider response without guessing absent, unknown, invalid, or inapplicable values.

**Files/modules to touch:**
- `build/tools/lib/provider_clients.mjs`
- `build/tools/lib/providers/archival_sources.mjs`
- all provider normalizers
- `build/tools/lib/candidate_normalizer.mjs`
- `build/schemas/CandidateCheckV1.schema.json`

**Schemas/fields:** Required CandidateV2 fields and four-state field values: `ABSENT`, `UNKNOWN`, `NOT_APPLICABLE`, `INVALID`, `VALUE`.

**Acceptance tests:** Direct `build/test/candidate_normalizer.test.mjs`; malformed MIME/direct-URL/rights tests.

**Integration-time suites:** All fixture-provider normalization suites.

**Dependencies:** W286.  
**Out of scope:** Relevance adjudication; final rights approval; provider probing.  
**Report:** `W290-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
