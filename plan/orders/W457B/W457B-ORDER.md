# W457B P readiness: future-stage gaps must not block earlier stages (director, 2026-10-09)

Kind: implementation

Authority: DECISIONS rows "Reuse enforced at every step (W456)" and "Provider availability" (user 2026-10-09): only an
essential capability with no capable alternative blocks, and wall clock must be minimised at every stage.

Defect: build/tools/lib/p_readiness.mjs computes blockingIds over rows for ALL remaining stages, and
autopilot_supervisor.mjs (~line 7648, inspectPReadiness call in the P boundary path) refuses the boundary when any
is FAIL/UNKNOWN. A P12-only gap (route.actual-media:p12-independent-review) therefore prevents P00 from starting,
although P00-P11 outputs are content-addressed and reusable.

Change (fail closed at the stage that needs the capability):
- A required row whose stages do not include the CURRENT boundary stage (selected.boundary.id) and whose status is
  FAIL/UNKNOWN becomes non-blocking for this boundary: reported in a new summary field aheadBlockingIds with the
  earliest affected stage, and printed by the supervisor as P_READINESS_AHEAD_GAP <id> stage=<Pnn> so it is visible.
- Rows that include the current boundary stage keep blocking exactly as today.
- Everything else unchanged (DEFERRED semantics, nextEligibleAt, schema). Update the PPrerequisiteReadinessV1 schema
  if a field is added.
Files: build/tools/lib/p_readiness.mjs, build/tools/lib/autopilot_supervisor.mjs (only the readiness branch),
build/schemas/ (readiness schema only if needed), and a focused test build/tools/test_p_readiness_ahead_gaps.mjs
(register it in build/tools/lib/gate_integrity.mjs HARDCODED tier, and hardening catalog if required).
Acceptance:
node build/tools/test_p_readiness_ahead_gaps.mjs
node build/tools/test_architecture_regressions.mjs
