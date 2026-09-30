# Work order W170-FOOTAGE-COVERAGE-POOL-UNBLOCK — put the sourced moving footage to work, keep the catalog fresh, unblock pool-first for Video 2

Director: Claude Opus 5.5. Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W170` (HEAD = W166-W169 plus scope fix). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Read-only on the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` (a release is being adopted there right now; never write it). No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim): "make sure this is hard wired to always be the case for this video and all future videos". Protected edits authorized; never re-pin gates.

## Evidence (plan/orders/W169/W169.report.md, plan/orders/W168/W168.report.md)
- Video 1 projection: 1 moving-footage allocation, 124 still/photo-based, 13 card-only, 97 held, 0 generated.
- The live candidate batch holds 803 videos, but only 13 allocations have any video candidate; 3 video picks were evaluated and none passed. Coverage is sparse per allocation, not a counting error.
- Catalog index has 391 entries but its inventory is overdue for the 24-hour freshness policy.
- Live pool-first (Video 2+) is blocked by W103 (binary media library writer/reader must be contained/replaced by the metadata-only channel index before cutover; see plan/design/POOL_FIRST_STORYBOARD.md).

## Tasks
1. Moving-footage coverage. Candidates sourced for one allocation are invisible to others. For narrative-broll beats, let every allocation draw from the episode's whole reviewed/sourced candidate set by topic match (a topic pool over the existing batch; this is the pool-first principle applied inside the legacy route), with the existing reuse limits and exact-use S15 review still authoritative. Held beats and still-only beats get their best topic-matched clips reviewed (Flash Lite / qualified Live routes; bounded, resumable, sealed) before settling for stills. Prefer a passing clip over a still at the same rung. Add the moving-footage share band (config) if W169 did not; report it.
2. Video review funnel: check why only 3 video picks were evaluated. If video candidates are dropped before review (shortlist caps, strip limits, duration filters, deferral), fix so each narrative beat gets its top N clips reviewed. Tests.
3. Catalog freshness: make daily maintenance refresh the HyperFrames catalog inventory (hyperframes_registry_watch / hyperframes_catalog) and fail-soft to the last index; tests.
4. W103 unblock: implement the containment/replacement W103 requires so pool-first can run live for Video 2 (metadata-only channel index, no binary local media library, zero local media retention rule). Read plan/orders/W103* for the original scope. Keep Video 1 on the legacy route. Tests.
5. Read-only Video 1 projection after the change: counts per rung, moving-footage share, treatment-type distribution, expected extra review calls and wall clock.

## Acceptance
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, architecture + rule registry checks, defect ledger rows. Report: files changed, tests with results, projection, residual risks, and whether the change reopens the live Video 1 at S15 (it should, via engine fingerprint, reusing prior review verdicts).
