# Work order W68-FAILUREPOLICY — one failure taxonomy, per-class retry policy, and an automatic repair loop

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Fast). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra. Runs after W65-INPUTRETRY.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W68-FAILUREPOLICY" in .codex/control-packet.json; standing user amendment + Video 1 amendment). Local-only: no network, no paid calls, no git commits (the director commits), do not edit the control packet. Never weaken a protected property: gates stay fail-closed. Tests fixture-only in os.tmpdir(). Concurrent: W66-RELEASETRAIN and W67-DOCTOR — don't edit their files.

## User direction (2026-09-25, verbatim)
"is our retry and project continuation setup the best for our plans? I mean having to repin gates always etc is ther a better way we aren't doing or something to improve so it works more reliably, more efficiently, faster, and better than the current setup i mean that for all stages and considerations that was the whole point of this engine overhaul"

## Evidence
W64 fixed startup-infrastructure failures stuck as terminal; W65 adds input/config-change retry. Engine defects still require the director to notice, write an order, dispatch a lane, commit, re-pin and restart by hand.

## Task
1. **Taxonomy:** one declarative table (config + schema) mapping every failure classification the supervisor and stages emit to a class: transient (network, provider 5xx, rate limit/quota) → exponential backoff with jitter and a ceiling, no human; infrastructure (maintenance, credentials, disk, engine-not-ready) → blocked until the environment fingerprint changes; input/config (W65) → retry once per input fingerprint change; engine-defect (tool crash, schema/contract violation inside engine code, test-reproducible) → auto-repair; creative-quality (review verdicts, standards hard-fail) → creative-author decision via the W62 route with bounded rounds; policy/rights → human. Audit every existing classification string in the codebase and map it; an unknown classification fails closed and is surfaced.
2. **Auto-repair loop for engine defects:** the supervisor writes a repair work order (plan/orders/auto/<date>-<stage>-<fingerprint>.md) with the failure evidence, stage inputs, log excerpts and a reproduction command; queues it under build/runtime/repair_queue/ (do NOT edit the control packet); a small dispatcher script under plan/tools/ registers and launches a lane via plan/tools/lane.sh when invoked. The job parks as blocked (reason engine-defect-repair-pending, repair id). When a newer engine release/tree hash is adopted (W66) the job retries that stage once. Bounded: max repairs per stage per episode; a repeated identical fingerprint escalates to the human.
3. **Status:** one command (`npm run autopilot:status`) shows every job's current stage, failure class, next eligible time and exactly what would unblock it.
4. Tests (fixture-only) for each class path, unknown-classification fail-closed, repair order emission + retry on a new engine hash, and the bounds. Register in gate_integrity; list protected files changed.

## Final message (<250 words)
Taxonomy summary, repair-loop flow, status command, tests, protected files changed.
