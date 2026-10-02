Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W296.astra.md

Implement order W296 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W296.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W296/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W296-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
Tests must use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id.

## Original order (context)
Title: Add P03 contextual requirements and TreatmentOpportunityV2 derivation

**Goal:** Derive semantic requirements and treatment opportunities from script fields and word spans, not keywords.

**Files/modules to touch:**
- `build/tools/p03_requirements.mjs`
- `build/schemas/VisualRequirementV1.schema.json`
- `build/schemas/VisualRequirementSetV1.schema.json`
- `build/schemas/TreatmentOpportunityV2.schema.json`

**Schemas/fields:** Claim/source span, word IDs, entity, era, place, actions, negative context, protected query context, candidate/fallback treatment IDs, word timing.

**Acceptance tests:** Direct `build/test/p03_requirements.test.mjs`; Hoover “workers” disambiguation test.

**Integration-time suites:** P01→P03 synthetic contextual derivation suite.

**Dependencies:** W285, W293, W294, W295.  
**Out of scope:** Asset lookup; visual fact inference; treatment acceptance.  
**Report:** `W296-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
- Prior unreviewed drafts from W261 exist in .worktrees/W261 (if present); read them critically and reuse only what is correct.
