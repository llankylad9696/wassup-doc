Kind: integration
Worker: gpt-6-astra
Title: W309E finish: the real end-to-end P00-P13 proof plus supervisor test (Astra; Luna could not complete it in 3 rounds)

This worktree (.worktrees/W309E) holds the W309E draft on top of main. Main already has every P00-P13 producer: W309A/B/C, W320 (P07-P11) and W321 (P12/P13). The draft adds a fixture service-injection seam to p_stage_runtime.mjs.
Contracts: plan/orders/W270/SCHEMATICS/W309.v2.astra.md and W309E.astra.md (including the director notes).

Do, in this worktree:
1. Make build/tools/test_production_routing.mjs the real end-to-end proof. It drives one synthetic fixture job (fixture-episode helpers, never a literal EP id) through the REAL P00..P13 producers via the P supervisor dispatch. Use the injected fixture provider, model and render services (no network, no GPU). Assert:
   - the stage order is exactly P00..P13;
   - every boundary has a schema-valid artifact, a receipt and a passing gate;
   - no S-stage command or legacy package script is invoked;
   - mutating one input hash reopens only its dependent frontier;
   - an Opus outage pauses at a checkpoint with no substitute model;
   - resume after an injected crash repeats no completed work unit.
   Fix any producer wiring gap the proof exposes, in the P producers or the supervisor, keeping their schematic contracts.
2. Fix build/tools/test_autopilot_supervisor.mjs failures caused by this draft's supervisor changes. Update an assertion only where the W309 schematic changed that behaviour, and cite the section.
3. Run directly: test_production_routing, test_autopilot_supervisor, test_p_stage_runtime, test_p03_p06_pipeline, test_p07_p11_pipeline, test_p12_p13_pipeline, test_architecture_regressions, test_execution_blueprint, test_rule_registry, test_production_model_routes. Some spawn child processes; if the sandbox blocks them, list them.
Production models are Opus 5.5 + Luna only. Effort medium/high. Do not commit. End with `W309E-READY-TO-SHIP: yes|no`.
