Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W297.astra.md

Implement order W297 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W297.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W297/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W297-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
Tests must use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id.

## Original order (context)
Title: Add P04 multimodal discovery and MotionOptionLedgerV1

**Goal:** Discover archival, contemporary, map, data, 3D, audio, HyperFrames, and eligible generated options in parallel.

**Files/modules to touch:**
- `build/tools/p04_discovery.mjs`
- `build/schemas/MotionOptionLedgerV1.schema.json`
- `build/schemas/DataSourceLedgerV1.schema.json`
- provider routing configuration

**Schemas/fields:** Requirement/provider/query/page keys, candidate IDs, executable treatment IDs, data-source hashes, audio options, generation eligibility.

**Acceptance tests:** Direct `build/test/p04_discovery_routing.test.mjs`; Hoover 3D/map/audio query tests.

**Integration-time suites:** P04 frontier execution and provider cooldown handling.

**Dependencies:** W287–W289, W296.  
**Out of scope:** Editorial allocation; generation execution; accepting unqualified options.  
**Report:** `W297-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
