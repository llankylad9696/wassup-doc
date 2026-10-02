Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W289.astra.md

Implement order W289 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W289.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W289/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W289-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Replace S12 batch orchestration with page/candidate frontiers

**Goal:** Implement P04 discovery as checkpointed, requirement-driven frontiers.

**Files/modules to touch:**
- `build/tools/lib/provider_frontier.mjs`
- `build/tools/lib/provider_clients.mjs`
- `build/tools/p04_discovery.mjs`
- `build/schemas/QueryLedgerV2.schema.json`
- `build/schemas/CandidateLedgerV2.schema.json`

**Schemas/fields:** Requirement/provider/query/page/candidate keys, cursors, raw response hashes, normalized candidate IDs, typed failures.

**Acceptance tests:** Direct `build/test/p04_frontier.test.mjs`; direct page-resume test.

**Integration-time suites:** S12 replacement, provider pagination crash-resume, and rate-limit deferral.

**Dependencies:** W275, W286–W288.  
**Out of scope:** Candidate acceptance; allocation; global retries.  
**Report:** `W289-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W255 exist in .worktrees/W255 (if present); read them critically and reuse only what is correct.
- W255 output is committed on branch  (.worktrees/W255): durable S12 search results; merge its reuse identity into the page/candidate frontiers.
