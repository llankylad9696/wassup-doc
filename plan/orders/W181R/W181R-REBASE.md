# Work order W181R-REBASE — land W181 on top of W182 + W184 (resolve 7 conflicted files), keep every behaviour from all three

Worker: gpt-6-luna. Work ONLY in `.worktrees/W181R` (fresh at current HEAD, which already has W182 review throughput and W184 sourcing committed). The W181 diff has been applied with `git apply --3way` and left conflict markers in: REPAIR_LEDGER.md, build/tools/fetch_history_media.mjs, build/tools/media_census.mjs, build/tools/shadow_s15.mjs, build/tools/stage_runner.mjs, build/tools/verify_generated_media.mjs, build/tools/verify_media_review.mjs. ORDER = W181R. No provider calls. Never write the live channel.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates by hand; never weaken truthfulness/rights/secret/credit checks. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md.

## Task
1. Resolve every conflict so the result keeps BOTH sides' intent: W181 (plan/orders/W181/W181.report.md: S16 exact raw or sourcing-semantic plan binding, per-allocation treatment history so there are no consecutive cards, exhausted review frontiers go to the bounded ladder) and W182/W184 (review throughput and key rotation; generic Pexels/Pixabay narrative queries, parallel provider scheduling, early stop). Read the W182/W184 commits (`git log -3 -p` on the conflicted files) to understand their side.
2. `git grep -nE "^(<<<<<<<|=======|>>>>>>>)"` must return nothing.
3. Run node --check on changed files, the focused tests of W181, W182 and W184, `npm.cmd run test:affected -- --base HEAD`, and `npm.cmd run test:blueprint`. All must pass.

The shadow note from W181 still stands: the offline S16-S18 proof cannot pass while the live job has 143 reviews queued that need provider calls. That proof comes from the live run; do not block on it.

End with exactly `W181R-READY-TO-SHIP: yes` (conflicts resolved and all tests pass) or `W181R-READY-TO-SHIP: no`.
