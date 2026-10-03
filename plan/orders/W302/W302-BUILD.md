Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W302.astra.md

Implement order W302 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W302.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W302/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W302-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
Tests must use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id.

## Original order (context)
Title: Add P10 lock/compile and RenderGraphV2

**Goal:** Compile validated allocation, treatment, asset, geometry, data, and audio references into a closed render graph.

**Files/modules to touch:**
- `build/tools/p10_lock_compile.mjs`
- `build/tools/lib/render_graph.mjs`
- `build/schemas/StoryboardLockV2.schema.json`
- `build/schemas/RenderGraphV2.schema.json`
- `build/schemas/AssetClosureV1.schema.json`

**Schemas/fields:** Foreign keys, word-based timing, source hashes, treatment parameters, capability snapshot, rights receipts, renderer dependencies.

**Acceptance tests:** Direct `build/test/render_graph_compile.test.mjs`; missing-ID, stale-capability, and invalid-parameter tests.

**Integration-time suites:** Full P07–P10 compile suite.

**Dependencies:** W298–W301.  
**Out of scope:** Rendering; hand edits to compiled data; production editorial decisions.  
**Report:** `W302-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W266 exist in .worktrees/W266 (if present); read them critically and reuse only what is correct.
