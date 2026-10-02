Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W273.astra.md

Implement order W273 exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W273.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W273/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W273-READY-TO-SHIP: yes|no`.

## Original order (context)
Title: Add RunConfigV1, artifact manifests, work-unit keys, and common errors

**Goal:** Implement content-addressed run identity and typed failure boundaries.

**Files/modules to touch:**
- `build/tools/lib/stage_input_fingerprint.mjs`
- `build/tools/lib/artifact_manifest.mjs`
- `build/tools/lib/work_unit_key.mjs`
- `build/schemas/RunConfigV1.schema.json`
- `build/schemas/ArtifactManifestV1.schema.json`
- `build/schemas/CommonErrorV1.schema.json`

**Schemas/fields:** `runId`, `episodeId`, `channelId`, profile/policy hashes, provider contract hashes, input hashes; errors use the approved vocabulary and `retryClass`.

**Acceptance tests:** Direct `build/test/run_config.test.mjs`; `build/test/work_unit_key.test.mjs`; `build/test/common_error.test.mjs`.

**Integration-time suites:** Schema registry and full artifact-DAG validation.

**Dependencies:** W272.  
**Out of scope:** Supervisor migration; provider contracts; model routing.  
**Report:** `W273-READY-TO-SHIP: yes|no`

## Director notes (apply to every order)
- Source plan: plan/orders/W270/STAGE_PLAN.astra.md, ADDENDUM.astra.md, CONSTRAINT_PRODUCTION_MODELS.md (approved by the user).
- File paths above are indicative. Follow repo conventions: tests are direct node files build/tools/test_*.mjs; engine code in build/tools/lib/.
- Production routes use only Opus 5.5 and Luna (Codex A/B). Never add an Astra/Sol production route.
- Reasoning effort is medium/high; never set xhigh/max anywhere.
- Suites that spawn child processes fail with spawn EPERM in the lane sandbox: list them under integration-time suites; the director runs them.
- Lanes have no provider keys: build live-probe tools that the director runs at integration (print key labels only, never values).
- Keep changes scoped to this order; other lanes run in parallel on the same base.
