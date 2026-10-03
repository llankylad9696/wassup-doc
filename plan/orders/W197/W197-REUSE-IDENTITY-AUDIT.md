# Work order W197-REUSE-IDENTITY-AUDIT — no reused result may ever be stale by identity: every reuse path is bound to engine tree, route and inputs, enforced by a rule

Worker: gpt-6-luna. Work ONLY in `.worktrees/W197` (fresh at current HEAD; apply `.tmp/W195.patch` from the main checkout first if W195 is not in HEAD). ORDER = W197. No provider calls. Never write the live channel.

## Why (user, 2026-10-01, verbatim)
"how is the supervisor was reusing stale completed work orders i thought i made a hard rule that makes sure no stale work orders or lanes or anything can ever be encountered"

W195 found the supervisor reused S08/S09 completed work orders after an engine release and a pool-first route change. `executeWorkflow` returned success with every step `workflow-reused`, never running the stage. The stale-state sweeper only judges age and ownership; reuse was bound to job and inputs but not to the producing engine tree or route revision. The user's other hard rule ("resume exactly where it left off, never redo work") must still hold: valid work is reused, identity-stale work never is.

## Tasks
1. Inventory every reuse/skip path in the engine: work orders/workflow steps, the stage journal COMPLETED_VALID decisions, review verdict ledgers and checkpoints, preflight stamps, capability leases, sealed batches/slices, treatment-ladder receipts, terminal proofs, S14 materialisations, render caches, maintenance qualification records, and anything else that returns "reused", "cached" or "skip". For each, record what identity it binds (job, inputs, engine tree, route/flow revision, policy/config hashes, gate pins) and what it should bind.
2. Make one shared reuse-identity helper (lib) that every path uses: a reuse is valid only if the stored identity equals the current one for exactly the fields that affect that artifact's meaning (engine tree, or the narrower engine-file fingerprint for that stage; route/flow revision; relevant config hashes; inputs). Narrow scoping is required so valid work is still reused: a sourcing-policy change must not invalidate the script.
3. Rule registry HARD RULE plus a static/architecture test: any code path that reports reuse/skip without going through the helper fails the test. Plus behaviour tests for each path: identity change leads to a rerun, no change leads to a reuse.
4. Extend the stale-state sweeper to report identity-stale reusable records (report-only; actual reuse decisions stay in the helper).
5. Report the inventory table and which paths changed.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand; never weaken checks; never hand-edit records. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. A parallel lane W196 works on the S09 contract lock; coordinate by keeping changes in reuse/identity code. Tests must pass after the director commits. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger row, rule registry entry. End with exactly `W197-READY-TO-SHIP: yes` or `W197-READY-TO-SHIP: no`.
