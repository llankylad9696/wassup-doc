# Work order W64-STARTUPRETRY — startup/infrastructure failures must retry once their cause changes (Video 1 job is stuck terminal)

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W64-STARTUPRETRY" in .codex/control-packet.json; standing user amendment + Video 1 amendment). Local-only: no network, no paid calls, no git commits (the director commits), do not edit the control packet, do not touch the real channel job (C:\Users\munya\Desktop\TQP hyper\channels\titanic-works) — fixtures only in os.tmpdir(). Concurrent: W63-CATALOG (research only).

## Evidence
The Titanic Works Video 1 job (state copy: .tmp/tw_job_state.json) failed production preflight at STARTUP (no stage; startupComplete absent) with failure.classification "maintenance-required" (a stale-skill check since fixed at 7363939). build/tools/lib/autopilot_supervisor.mjs `statusForFailure` maps only engine-not-ready / credential-blocked / quota-blocked / transmission-authorization-required / budget-blocked / disk_budget_insufficient / blocked-recovery-evidence to "blocked-infrastructure"; "maintenance-required" falls through to "failed-nonretryable". On every later start, claim() picks the failed-nonretryable job and terminal reconciliation rejects it ("not a stage-scoped production terminal failure"), so the job can never retry even though the startup fingerprint (gate manifest, preflight inputs) has changed. The existing unchanged-startup-failure fingerprint logic (around `startupEvidence?.fingerprint === job.state.startupFailure.fingerprint`) is the intended retry guard.

## Task
1. Map "maintenance-required" (and any other startup-only infrastructure classification the executor can emit — audit executor.startup's classifications) to "blocked-infrastructure".
2. Compatibility: a job already persisted as failed-nonretryable whose failure is startup-shaped (no failure.stage, state.startupComplete !== true, state.startupFailure present, classification in the startup-infrastructure set) is re-evaluated as blocked-infrastructure: retried only when the startup fingerprint differs from state.startupFailure.fingerprint, otherwise it stays blocked with reason unchanged-startup-failure (never a blind retry). Record the migration in job state (e.g. startupFailureRecovery {from, to, at}). Stage-scoped terminal failures keep today's behaviour exactly.
3. Tests (fixture-only): maintenance-required startup failure → blocked-infrastructure; unchanged fingerprint → no retry; changed fingerprint → startup re-runs; legacy failed-nonretryable startup-shaped job migrates and retries on changed fingerprint; stage-scoped failed-nonretryable unchanged. Register tests in gate_integrity; run --critical and --all in the engine and in .worktrees/TW-val4 (copy changed files, run, restore clean with `git -C .worktrees/TW-val4 checkout -- .`). List protected files changed.

## Final message (<200 words)
Cause, fix, tests, suite counts, protected files changed.
