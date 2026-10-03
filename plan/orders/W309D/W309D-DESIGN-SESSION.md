Kind: design
Worker: gpt-6-astra
Title: W309 production rewiring schematic: make autopilot run P00-P13 (read the code; write the decided schematic only)

The W308 audit found that P00-P13 modules exist (build/tools/p03_requirements.mjs ... p13_finalize.mjs and the libs in
plan/orders/W270/SCHEMATICS/INDEX.md), but production (production/EXECUTION_MAP.json, PRODUCTION_EXECUTION_BLUEPRINT.md,
package.json, build/tools/autopilot.mjs, build/tools/lib/autopilot_supervisor.mjs, build/tools/stage_runner.mjs) still
runs S01-S30. A Luna lane (report: plan/orders/W309/W309.report.md, read it from the main checkout) stopped because the
order did not decide each P stage's executable route contract.

Read the real code and write plan/orders/W270/SCHEMATICS/W309.v2.astra.md in this worktree. It must decide everything:
1. For each of P00-P13: the executable (existing or new file), the exact CLI/package script, its inputs (artifact paths
   and schemas) and outputs, its stage_runner evidence and gate binding, its recovery class and checkpoint unit, and
   which existing S-stage code it reuses through an explicit adapter (name each adapter function).
2. The new production/EXECUTION_MAP.json shape (P-stage entries, dependencies, concurrency, gates) and how the
   supervisor dispatches it; what happens to the S-stage entries (removed from production selection; retained only as
   adapters/readers), the package scripts to remove or repoint, and the tests that must change.
3. The retained Hoover post-voice-over boundary: how P00-P02 bind the kept S01-S08 artifacts (script, voice-over,
   word-level transcript; NO phonemes) by hash, and how an in-flight legacy job (EP001 stopped at S12) is migrated or
   archived so the run restarts cleanly at P03.
4. Split the work into at most 4 Luna orders with dependencies, each fully decided (files, functions with signatures,
   steps, tests with exact assertions, acceptance commands), so Luna implements with no decisions.
Constraints: production runs only Opus 5.5 + Luna; gates enforced (W311 removes observe/off); effort medium/high; word
alignment only; never remove providers; free tiers only. Do not implement engine code. End with `W309-READY-TO-SHIP: yes|no`.
