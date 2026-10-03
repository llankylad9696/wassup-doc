# Work order W196-S09-CONTRACT-LOCK — S09 media-plan author stops on a creative-contract / domain-strategy lock mismatch after today's domain_strategies.json changes

Worker: gpt-6-luna. Work ONLY in `.worktrees/W196` (fresh at current HEAD; apply `.tmp/W195.patch` from the main checkout first if W195 is not in HEAD, since it fixes workflow reuse). ORDER = W196. No real provider calls (block egress; stub providers). Never write the live channel; copy its CURRENT non-media state into `.worktrees/W196/.tmp/shadow/`.

## Evidence (plan/orders/W195/W195.report.md)
On the copied live state with W195, the supervisor finally invoked the real `media:plan:author` (S09) for the pool-first route and it stopped at "the existing creative-contract/domain-strategy lock mismatch". W186/W187/W191 changed build/config/domain_strategies.json (sourcing ladder, YouTube excerpt policy, mix bands, variety limits). The episode's creative contract / locked strategy identity (from S06/S07) binds the old strategy content.

## Tasks
1. Find the exact lock (file, hash fields, validator) and decide the correct behaviour. Sourcing/treatment policy fields that S09+ consume (provider ladder, excerpt policy, mix bands, variety limits, query shapes) must NOT invalidate the creative contract or the locked script/narration (S01-S08). The contract should bind only the creative identity it governs (voice, tone, structure, retention methods); sourcing policy should bind at S09+ via the media-plan fingerprint. Split the hash scope accordingly, with a migration that keeps existing locks valid without hand-editing records, or provide the supported re-lock path that runs automatically on adoption under the standing grant, never reopening S01-S08.
2. Re-run the copied-state supervisor: S09 must author the pool-first media plan for real and advance, then show S10-S15 claimability. Put a placeholder media byte set in the shadow if the resolver needs it, or document exactly why S04 holds, and fix the shadow copier so the full resolver sees what live sees.
3. Make the dry-run tooling (plan/tools/real_command_dryrun.mjs, shadow_run.mjs) catch this class: any domain_strategies.json change runs the S09 author against the copied state before ship.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand; never weaken checks; never hand-edit job/cursor/evidence/lock records (migrations go through supported code). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Tests must pass after the director commits. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger rows. End with exactly `W196-READY-TO-SHIP: yes` or `W196-READY-TO-SHIP: no`.

## Resume note (director, 2026-10-01)
A previous run of this order stopped mid-way (provider balance). `.worktrees/W196` already holds W195 plus partial W196 edits: inspect `git -C .worktrees/W196 status` and continue from what is on disk; do not re-apply W195.
