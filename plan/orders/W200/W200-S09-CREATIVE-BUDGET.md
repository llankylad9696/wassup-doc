# Work order W200-S09-CREATIVE-BUDGET — live Video 1 S09 is blocked on the creative-call ceiling; also W199's W103 gate publication fails

Worker: gpt-6-luna. Work ONLY in `.worktrees/W200` (fresh at current HEAD, which includes W195, W196 and W199). ORDER = W200. No provider calls; block egress and stub providers. Never write the live channel. Copy its CURRENT non-media state into `.worktrees/W200/.tmp/shadow/`; the copy includes `build/analytics/llm_spend.jsonl` and `production/jobs/titanic-works-v1/`.

## Evidence

### Live job: titanic-works-v1, now blocked-human-review
- Failure: `creative-call-ceiling` "creative-media-plan-intent-draft used 3/3 authorized creative calls for EP001".
- Unreleased reservations in the channel's `build/analytics/llm_spend.jsonl` (all `creative-media-plan-intent-draft`):

| Reservation | When | Route |
|---|---|---|
| `1dca39e6…` | 2026-09-27 12:12Z | old legacy S09 media route |
| `5a6a16b6…` | 2026-09-27 14:11Z | old legacy S09 media route |
| `8b3d6b9c…` | 2026-10-01 10:21Z | today's pool-first S09 |

- Today's call (reasoning run d2956f9f) returned ok=true.
- The workflow then requested the draft a second time (reasoning run b9727298) and hit the ceiling.

### W199 ship
`plan/tools/ship_release.sh` now fails at "publish W103 media-flow gate": "w103OfflineFixture acceptance command failed (status 1)". Log: `.tmp/ship_w199.log` in the main checkout.

## Tasks
1. **Why S09 asked twice.** Find why S09 requested a second creative draft after a successful one. A successful draft must be persisted and reused by identity: same inputs means no new call. That reuse must go through the shared reuse-identity rules: bind to inputs, route revision and engine-file fingerprint.
2. **Budget scope.** Scope the creative-call budget to the identity it protects: episode + task + route/flow revision (or workflow generation). Calls spent under a superseded route revision must not count against a new route revision's budget. This is a supported migration in code, never a hand-edit of the ledger. Keep the ceiling as a real guard against loops: the same identity spending repeatedly still stops.
3. **Lane-side engine-defect releases.** A call whose output was discarded because of an engine defect (lock mismatch, validator false blocker, stale reuse) should be released automatically by the code path that discarded it, with a classified reason. A genuinely spent creative budget still stops.
4. **Unblock and prove.** Prove on the shadow copy that the supervisor resumes S09 under the supported path (`creativeCeilingLifted` / the creativeBudgetRetry generation), authors the pool-first media plan for real, and advances to S10+.
5. **W103 fixture.** Run the `w103OfflineFixture` acceptance command that `ship_release.sh` uses, find the failure W199 introduced, and fix it at the root. Follow the W199 rule: expectations come from resolvers, not literals.
6. **Preship coverage.** Add the W103 fixture acceptance to the preship tests, so this class fails preship instead of halfway through a ship.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand, never weaken checks, never hand-edit job/ledger records. Do the work yourself; never re-dispatch. No commits. Do not edit the control packet or plan/OVERNIGHT_*.md. W198 runs in parallel. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, the W103 fixture command passing, and defect ledger rows. End with exactly `W200-READY-TO-SHIP: yes` or `W200-READY-TO-SHIP: no`.
