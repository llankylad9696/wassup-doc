# W454B3D - architect (Astra) for W454B3 (director, 2026-10-09)
Kind: architecture

You are the ARCHITECT, not the implementer. Read plan/orders/W270/SCHEMATICS/W454B.astra.md (inventory row and design
rules for B3), plan/orders/W454/W454-ORDER.md, plan/ONE_SHOT_BUILD/DECISIONS.md rows "Reuse everywhere (W454)" and
"Revalidation", AGENTS.md HARD RULEs, and the merged W454A/W454B1 schematics in plan/orders/W270/SCHEMATICS/ for the
house format and for what is already merged (do not redesign merged work). Read the actual code each item touches and
pre-diagnose with file:line.
Write exactly ONE file: plan/orders/W270/SCHEMATICS/W454B3.astra.md - an exact, pre-diagnosed Luna schematic with
Files:, Authority, exact edits, fail-closed rules, Acceptance: (focused tests + node --check + test_architecture_regressions
+ test_rule_registry), Director steps. Files: must be disjoint from the other open W454 designs (B2/B7 share
build/tools/lib/p_recovery_resolver.mjs: B2 owns it; B7 must sequence after B2 and say so). Change NO other file.
Do not run ship_release.sh, bootstrap scripts, or anything in .worktrees/ENG-rel. Keep CPU light (no full suites).
End your report with `W454B3D-READY: yes|no`.

Amendment (director 2026-10-09): your first pass held dispatch because the 4-file scope omitted the Opus and Gemini
validation owners. Expand the Files: list to every file the design needs (still disjoint from W454B2/W454B7/W454B8:
p_stage_runtime.mjs, p_recovery_resolver.mjs, PipelineStageReceiptV1.schema.json, engine_release.mjs), split into
W454B3a/B3b if that keeps lanes small, and finish with READY: yes.
