# Handoff: Opus director to Codex/Astra (2026-10-04)

Goal: EP001 (Titanic Works, Hoover Dam) runs P00-P13 to a finished Video 1.

## State at handoff
- Engine on branch `codex/astra` (main checkout `Wassup Doc`). The W358A-F lanes (53 audit fixes), W360A/B (provider
  qualification) and W362 (suite alignment) are merged. Cross-lane fixes are committed (`git log --oneline -30`).
- A background chain ran the full local suite and then
  `REHEARSAL_STOP_BEFORE=P07 bash plan/tools/ship_release.sh titanic-works EP001 --rehearse`.
  Check `.tmp/ship_w358.log`, `.tmp/preship.log`, `.tmp/rehearsal/titanic-works.report.txt`.
- Real channel `../channels/titanic-works`: autopilot stopped; EP001 job migrated but `repair-required` at P00.
- Qualified media providers: commons-agency, nasa, nasa-svs, openverse, unsplash, usgs-3dep, wikimedia.
  The other 17 are listed under W361 in plan/POST_VIDEO1_BACKLOG.md (fix, never remove).

## Next steps, in order
1. If the release or rehearsal failed: fix ALL listed failures in one batch, rerun the fast local suite (below), then
   rerun the release with `--rehearse`. Never fix failures one at a time with a release between each.
2. When the rehearsal passes through P06: `bash plan/tools/ship_release.sh titanic-works EP001` (real adopt, commit
   pin, restart). Then reset the P00 `repair-required` state if the supervisor does not clear it on adopt.
3. Optionally rehearse deeper first: `REHEARSAL_STOP_BEFORE=P11 ... --rehearse`.
4. Monitor with `plan/tools/watch_job.sh`. On a stage failure: an Astra diagnosis lane writes a schematic, then
   Luna builds it with `plan/tools/lane_build.sh <ID> codex`. Then one release.

## Fast local suite (about 4 min; run it before every release)
```
rm -rf .tmp/full; mkdir -p .tmp/full; { ls build/tools/test_*.mjs; find engine/tests -name '*.mjs' -not -path '*/legacy/*' \( -name 'test_*' -o -name '*.test.mjs' \); } > .tmp/full/list.txt
xargs -P 10 -I{} bash -c 'f="{}"; o=".tmp/full/$(echo "$f" | tr "/" "_").txt"; timeout 300 node --test "$f" > "$o" 2>&1 || echo "FAIL $f" >> .tmp/full/fails.txt' < .tmp/full/list.txt; cat .tmp/full/fails.txt
```

## Lane tooling
- Astra design or diagnosis: `LANE_ROUTE=agent-space bash plan/tools/lane.sh <order.md> <report.md> <log> gpt-6-astra <net 0|1>`.
  The order needs `Kind:` (design|diagnosis|...). Schematics go in plan/orders/W270/SCHEMATICS/<ID>.astra.md and use a
  `Files:` block (one path per line) and an `Acceptance:` block (`node --test ...` lines only).
- Luna build: `bash plan/tools/lane_build.sh <ID> codex`. Scope is enforced, the acceptance lines and guard tests run,
  and it merges on pass. Luna's sandbox has no provider keys and no `node --test` (spawn EPERM). Run the live provider
  probe (`node build/tools/provider_probe.mjs --live`) on the main checkout.

## Hard rules (unchanged)
- Zero paid spend; never top up. Never edit `.env` without asking. Never print secrets.
- Never weaken gates. Never remove providers. Numbers as words in narration.
- Every HyperFrames render uses `--gpu`. No blind render retries.
- No local media library. No junctions or symlinks in deletable dirs. Never `git checkout` in the main checkout.
- Production routes are Opus 5.5 + Luna only.

## Opus dependency in production
P07 (allocation and overlays), P08 (gap resolution) and P09 (audio plan) call Opus 5.5 through the user's Claude plan.
If the weekly Claude quota is exhausted (reset Wed 2026-10-07 17:59 UTC), those stages pause at a PAUSE_CHECKPOINT with
no substitute model. This is by design (test-enforced). They resume after the reset. Running them on another model needs
an explicit user decision to change the production route rule.
