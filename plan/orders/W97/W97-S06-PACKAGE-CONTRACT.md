# Work order W97-S06-PACKAGE-CONTRACT — pin the S06 script-package shape the author must produce

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna. Work ONLY in `.worktrees/W97` (junctions: never delete through them). Do not edit the main checkout or ..\channels\*.

## Authorization
Continuity satisfied — proceed. Authorized (work_orders id "W97-S06-PACKAGE-CONTRACT" in the main checkout's .codex/control-packet.json, copied here; active EP001 delegation with protected-engineering-repair; architecture amendment .codex/overhaul-prep/OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). User (verbatim): "You are the architecht with full authority ... I should be able to 'set and forget'". Protected edits authorized; never re-pin. No commits; do not edit the control packet. Offline only.

## Problem (Video 1, live, 2026-09-27)
The S06 author (Codex Luna, production/EXECUTION_MAP.json S06 step author-script-evidence) is told WHAT to author but never shown the required SHAPE. Each run invents a different beats.json/sources.json schema: one run used `beatId` instead of `id`, `structureBindings` instead of the expected structure metadata, omitted typed `anchors`; another omitted section flags. build/tools/validate_script_package.mjs (+ bindDirectorStructure, lib/channel_standards.mjs, lib/claims_schema.mjs) is the source of truth, and it then fails or crashes (beatNarrationLine TypeError on a missing id).

## Task
1. Author `build/schemas/s06_script_package.schema.json` (JSON Schema for beats.json, sources.json, pronunciations.json; derived EXACTLY from what the validators/binders read — field names, required keys, types, typed anchors object, claimBindings, sourceIds, section flags, channelStandards/directorStructure blocks the binder writes) and `build/fixtures/s06_package_example/` (a minimal valid 3-beat example set that passes validateScriptPackage in a synthetic fixture).
2. Add both as inputs of the S06 author step in production/EXECUTION_MAP.json and one instruction sentence: "Produce beats.json, sources.json and pronunciations.json exactly in the shape of build/schemas/s06_script_package.schema.json (see build/fixtures/s06_package_example)".
3. Make the validator fail with a clear classified error (never a TypeError) when beats lack ids or required keys — reuse its existing error path.
4. Regression tests (test_s06_authoring.mjs or a new test): the example validates; a beats file using `beatId` fails with a clear error, not a crash. Register new files in lib/gate_integrity.mjs and build/config/affected_tests.json. `node --check`; run test_s06_authoring, test_execution_blueprint, test_recovery_resume (update pinned S06 work-order ids only if the author step inputs change them — they will), test_architecture_regressions.
Do not weaken any validator.

## Final message (<150 words)
Files, tests, results.
