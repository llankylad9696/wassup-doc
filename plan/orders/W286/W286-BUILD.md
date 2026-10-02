Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W286.astra.md

Implement order W286 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W286.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W286/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W286-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Expand provider contracts to authoritative CandidateV2 and QueryVariantV1

**Goal:** Make provider contracts executable and remove undocumented query/technical assumptions.

**Files/modules to touch:**
- `build/config/provider_contracts.json`
- `build/tools/lib/provider_clients.mjs`
- `build/tools/lib/providers/archival_sources.mjs`
- provider normalizer modules
- `build/schemas/CandidateV2.schema.json`
- `build/schemas/QueryVariantV1.schema.json`

**Schemas/fields:** Request/response paths, query limits, filters, pagination, rights, MIME, codec, dimensions, duration, direct URL, error classes.

**Acceptance tests:** Direct `build/test/provider_contract_schema.test.mjs`; fixture-local contract tests.

**Integration-time suites:** Full provider adapter contract suite run by Director.

**Dependencies:** W273.  
**Out of scope:** Live probes; provider routing policy; accepting unknown rights.  
**Report:** `W286-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W265 exist in .worktrees/W265 (if present); read them critically and reuse only what is correct.
