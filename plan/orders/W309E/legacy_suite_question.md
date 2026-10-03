# Decision: what to do with the legacy supervisor suite after the P00-P13 cutover

Facts:
- W309E makes AutopilotSupervisor.run() fail closed: only a validated P00-P13 map dispatches. A missing map or a legacy S-stage map returns engine-not-ready (no fallback). test_production_routing (end-to-end P00-P13), test_recovery_resume, test_stage_input_fingerprint, the P-stage pipeline suites, architecture and blueprint all pass.
- build/tools/test_autopilot_supervisor.mjs is 2,894 lines with hundreds of S-stage fixture references (S01-S30 workflows, S12 side lanes, S15 recovery and others). It now fails at its first S-dependent block ("main P5 waits when its ordered boundary reaches active side S12"). Lanes cannot run it in the sandbox (git init EPERM), so converting it costs one round per failure.
- autopilot_supervisor.mjs still contains the S-stage dispatch and recovery code, which is now unreachable from run().

Options:
A. Convert every block of the legacy suite to P fixtures (slow; many rounds).
B. Split it:
   - a new test_p_supervisor.mjs re-tests every SAFETY and GENERIC supervisor behaviour on P fixtures: leases, reservations, drain, relinquish on engine-not-ready, scope, routing (Opus+Luna only), launcher safety (shell:false, argv), secret redaction, claim/startup ordering, quota markers;
   - the S-specific blocks (S-stage workflows, S12 side lanes, S15 recovery) retire with the retired S path;
   - a follow-up removes the dead S dispatch code from autopilot_supervisor.mjs.
C. Something else.
Answer with the decision and, for B, the exact list of behaviour groups test_p_supervisor.mjs must cover. Base it on the safety guarantees the legacy suite protects, so nothing safety-relevant is lost. Be concise.
