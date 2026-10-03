# Work order W198-WALL-CLOCK-S09-S30 — cut S09-S30 wall clock to a 90-minute target, measured, with budgets enforced

Worker: gpt-6-luna. Work ONLY in `.worktrees/W198` (fresh at current HEAD; W195+W196 are in HEAD). ORDER = W198. No real provider calls (stub/blocked egress) except read-only timing of local tools. Never write the live channel; copy its CURRENT non-media state into `.worktrees/W198/.tmp/shadow/`.

## Why (user, 2026-10-01, verbatim)
"How can s09 to s30 be 6 hours that is very long for reliable video production. Are we making sure we are not wasting wall clock time making sure that things are as fast and efficient as possible ... find our weak points, our biggest time constraints and make sure we are moving as fast as possible"

## Evidence (`npm run stage:timing -- --episode EP001` in ../channels/titanic-works)
S12 236.5 min (16 attempts, 9 failures); S14 83.6 (13/2); S13 63.2 (7/1); S15 40.5 (18/16); S09 4.7 (23/16). S16-S30 have never run live, so assembly/render time is unknown. Raw per-run evidence: `../channels/titanic-works/build/runtime/stage_timing/EP001.jsonl` plus stage logs/journals in the channel.

## Tasks
1. Profile, from the real EP001 evidence, where each of S12/S13/S14/S15 spent time: per-provider search latency, downloads, probes/transcodes, review calls, serial loops, sleeps/backoffs, lock waits, retries after failure. Produce a ranked table (minutes, cause, fix).
2. Fix the top causes in code, generically for all channels/episodes: bounded parallelism for searches/downloads/probes/transcodes (per-provider concurrency caps honouring rate limits), no fixed sleeps where an event/poll with backoff suffices, no repeated work on retry (resume from the last sealed unit), early-exit when role floors are already met, cache-by-identity through the shared reuse helper only.
3. S16-S30: run them on the shadow with placeholder media to measure every step's wall clock, including the HyperFrames render (always `--gpu`) and the final mux/encode. Find serial render chains that can run concurrently (chapters/segments in parallel up to a measured safe concurrency for this machine: MX570A + Iris Xe QSV, check RAM), and implement it. Report measured times before/after.
4. Per-stage wall-clock budgets: confirm W142 budgets exist for S09-S30, set them from measurements (target total S09-S30 ≤ 90 min for a 12-15 min video), and make an over-budget step emit a profile record the director can read.
5. Failure loops: for S09/S15 high failure counts, confirm each failure class is now fixed (W172-W196) or add a test that reproduces it. No retry loop may repeat an identical failing attempt: same identity + same failure = stop with a classified blocker, not another attempt.

## Rules
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Never re-pin gates by hand; never weaken checks or quality floors to save time; never hand-edit records; no hardcoded episode ids. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Parallel lanes W196 (S09 contract lock) and W197 (reuse identity helper) are running; keep changes out of their files where possible and note any overlap. Acceptance: focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger rows. Report the ranked time table, changes, and measured before/after. End with exactly `W198-READY-TO-SHIP: yes` or `W198-READY-TO-SHIP: no`.
