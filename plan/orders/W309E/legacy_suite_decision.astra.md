**Choose B, with a coverage audit before retiring the legacy suite.** Preserve the safety contracts on valid P00–P13 fixtures; retire assertions that exist only to support S-stage execution.

W309E makes the S path unreachable through `AutopilotSupervisor.run()`. Converting all 2,894 lines of `build/tools/test_autopilot_supervisor.mjs` would preserve obsolete workflow assumptions at substantial iteration cost. The passing `test_production_routing`, `test_recovery_resume`, `test_stage_input_fingerprint`, P-stage suites, architecture and blueprint checks support the cutover, but do not establish coverage of every supervisor safety guarantee.

`build/tools/test_p_supervisor.mjs` must cover these behaviour groups:

1. **Fail-closed admission:** missing, invalid or legacy S-stage maps return `engine-not-ready`; no worker launches or legacy fallback occurs. A validated P00–P13 map dispatches.
2. **Leases and exclusive ownership:** acquisition, contention, renewal, expiry and release; no duplicate execution or launch after ownership is lost.
3. **Reservations:** capacity enforcement, competing claims, and cleanup on rejection, startup failure, cancellation and completion; no leaked or double-counted reservations.
4. **Drain:** stop admitting new work; preserve the existing contract for active work and release resources correctly.
5. **Relinquish on `engine-not-ready`:** release acquired claims, leases and reservations as applicable; do not strand work or report it as started.
6. **Scope isolation:** selection, claims, dispatch and recovery stay within the authorized work scope; out-of-scope work remains untouched.
7. **Routing restrictions:** only permitted Opus and Luna routes launch; unsupported or unresolved routes fail closed without fallback.
8. **Launcher safety:** `shell:false`, argument arrays, correct executable and argument boundaries, and hostile argument values remaining literal; launch failures follow cleanup contracts.
9. **Secret redaction:** credentials remain absent from supervisor-controlled logs, errors and persisted diagnostics, including failure paths.
10. **Claim/startup ordering:** prerequisites and exclusive ownership precede launch; failed prerequisites prevent launch; failed startup rolls back ownership and capacity consistently.
11. **Quota markers:** preserve their creation, interpretation, scope, persistence and retry/clear semantics; quota-blocked work cannot bypass the restriction.
12. **Generic recovery and idempotency:** retain any safety assertions embedded in S15 or other S-specific blocks—especially ownership, cleanup, duplicate-launch prevention and resume ordering—using P fixtures. P recovery suites may supply complementary coverage, but their existence alone is insufficient.

**The principal risk is deleting generic safety assertions because their fixtures happen to mention S12 or S15.** The supplied facts identify the required groups, but do not expose every assertion in the legacy file; an exhaustive coverage claim requires inspecting it.

Next steps:

- Map every legacy block to a new P test, a specific existing passing test, or an S-only retirement reason. Split mixed blocks so safety assertions survive.
- Run the new suite in an environment permitting `git init`; sandbox `EPERM` is a validation blocker, not a passing result. Update test entry points when coverage is verified.
- Remove dead S dispatch and recovery code from `autopilot_supervisor.mjs` in the follow-up, retaining explicit rejection tests for S maps and rerunning the P and supervisor checks.
