# Handoff: Opus director to Codex/Astra (updated 2026-10-04 ~18:45 SAST)

Goal: EP001 (Titanic Works, Hoover Dam) runs P00-P13 to a finished Video 1. Read this file, then AGENTS.md and
CONTINUE_HERE.md. Check `git log --oneline -40` on branch `codex/astra` (main checkout `Wassup Doc`).

## Where we are
- Merged and committed:
  - W358A-F: the 53 W357 audit fixes for P00-P13.
  - W360A/B: provider qualification.
  - W362: suite alignment with the W360 provider rule.
  - Cross-lane fixes, including commit 09665a7: P-stage runtime capability-check crash.
- Last release: engine-release-00a5eebc (source 60f8f88), synced to `../channels/titanic-works` (channel commit
  f74f545, plus cfb6d1f adding `profileId: "titanic-works"` to build/channel_project.json).
  09665a7 is NOT in a release yet; the next release must include it.
- Real channel: autopilot stopped; EP001 job migrated, `repair-required` at P00. The real channel was NOT adopted on
  the new release yet. Only the scratch copy `.tmp/rehearsal/titanic-works` was.
- Scratch rehearsal (`.tmp/rehearsal/titanic-works.report.txt`) passed adopt, migrate dry-run, migrate apply, autopilot
  dry-run and status. The P00 canary fails. The scratch copy also has the 09665a7 patch applied by hand.
- **Current P00 blocker (W364, Astra on Codex, running):** no treatment is qualified.
  - "essential treatment designed-scene lacks a current qualification".
  - All 62 treatments are `blocked`, because build/qualification/treatments/index.json hashes predate W358A's
    registry-hash change.
  - Even the old receipts were BLOCKED: pixel checks and S27 semantic review missing.
  - W364's report (plan/orders/W364/W364.report.md) will hold the exact qualification commands and a fix schematic
    (plan/orders/W270/SCHEMATICS/W364.astra.md). Tools: build/tools/render_treatment_fixture.mjs (GPU) and
    build/tools/publish_treatment_qualification.mjs.
- **W363 (running: Astra designed on Codex, Luna building, `bash plan/tools/lane_build.sh W363 codex`):**
  - P07-P09 may run on claude-opus-5-5, gpt-6-astra or gpt-6-sol as EQUAL configurable options (user decision).
  - The committed order is astra, sol, opus.
  - Transport is the Codex accounts A/B when the operator is in Claude, or directly in Codex when in Codex.
  - Agent.Space is out of balance (402); never top it up.
  - Check plan/orders/W363/ for MERGED or BLOCKED.
- Qualified media providers: commons-agency, nasa, nasa-svs, openverse, unsplash, usgs-3dep, wikimedia. The other 17
  are listed under W361 in plan/POST_VIDEO1_BACKLOG.md (fix, never remove; LOC, NARA and Internet Archive matter most).

- **W365 (running, user directive):** Astra on Codex inventories every runtime lesson of the old S01-S30 system
  (git history, order reports, real EP001 state). It maps each lesson to P00-P13 and writes gap schematics
  W365A..D. Luna lanes then build them automatically. Results: plan/orders/W365/W365.inventory.md and
  plan/orders/W365*/ (MERGED/BLOCKED). Goal: nothing the S system already discovered can fail again.
- **Luna rule (user):** Luna gets EXACT instructions only. Every schematic names every file (Files:), the exact change and
  the acceptance tests. lane_build rejects any change outside Files:. Luna never decides design, never rewrites
  existing test identities, never touches unlisted files. Astra (or the director) writes the exact spec first.

## What is left, in order
1. Finish W363 (if BLOCKED: read plan/orders/W363/W363.verify2.txt and the report, fix exactly, merge).
2. W364 treatment qualification. The diagnosis with exact operator commands is in
   plan/orders/W364/W364.diagnosis.md. Its code part (designed-scene fixture coverage) is building now as
   `lane_build W364`.
   - Qualify ONCE, AFTER W363, W364 and W365* are all merged. Any later engine change makes the
     qualificationInputsHash stale again.
   - On the main engine checkout, run: render_treatment_fixture.mjs (--doctor, then full),
     render_catalog_adopted_fixture.mjs, then publish_treatment_qualification.mjs with both summaries. Commit the
     evidence, then release. Never publish into the adopted channel; channel_sync refuses that drift.
   - All 11 essential treatment IDs must PASS. Never relax qualificationRequired.
3. Run the fast local suite (below). It must be fully clean.
4. Release and rehearse: `REHEARSAL_STOP_BEFORE=P07 bash plan/tools/ship_release.sh titanic-works EP001 --rehearse`.
   - The rehearsal runs the real P00-P06 on a scratch copy.
   - Fix ALL failures in one batch. If a failure is in the engine, patch the scratch copy too and rerun the canary
     there before releasing again: `cd .tmp/rehearsal/titanic-works; rm -f build/runtime/pipeline/stage_retries.json;
     rm -rf build/runtime/pipeline/EP001/runs/pre-run; PRODUCTION_AGENT=agent npm.cmd run autopilot -- --canary
     --stop-before P07`.
   - A failed stage stays "parked" until its inputs change, so remove stage_retries.json in the scratch copy only.
   - For a hidden stack trace, temporarily log `error.stack` in the scratch copy's build/tools/lib/p_pre_run_result.mjs
     (writePreRunStageResult), then `git checkout --` it.
5. When the rehearsal passes through P06, optionally rehearse deeper (`REHEARSAL_STOP_BEFORE=P11`).
6. Real run: `bash plan/tools/ship_release.sh titanic-works EP001` (adopt, pin, restart).
   - The real channel job is `repair-required` at P00; it should clear when P00 succeeds. If it stays parked, remove
     only the channel's build/runtime/pipeline/stage_retries.json entry for EP001/P00.
   - Monitor with `plan/tools/watch_job.sh`.
7. On stage failures: diagnose (Astra on Codex: `LANE_ASTRA_ON_CODEX=1 LANE_ROUTE=codex-subscription bash
   plan/tools/lane.sh <order> <report> <log> gpt-6-astra 0`; the order needs `Kind:`), then build with Luna
   (`bash plan/tools/lane_build.sh <ID> codex`). Batch fixes, then one release.

## Fast local suite (about 4 min; run before every release)
```
rm -rf .tmp/full; mkdir -p .tmp/full; { ls build/tools/test_*.mjs; find engine/tests -name '*.mjs' -not -path '*/legacy/*' \( -name 'test_*' -o -name '*.test.mjs' \); } > .tmp/full/list.txt
xargs -P 10 -I{} bash -c 'f="{}"; o=".tmp/full/$(echo "$f" | tr "/" "_").txt"; timeout 300 node --test "$f" > "$o" 2>&1 || echo "FAIL $f" >> .tmp/full/fails.txt' < .tmp/full/list.txt; cat .tmp/full/fails.txt
```

## Lane tooling notes
- Schematics: plan/orders/W270/SCHEMATICS/<ID>.astra.md with a `Files:` block (one path per line, ends at a blank
  line) and an `Acceptance:` block (`node --test` lines). lane_build enforces scope, runs the acceptance lines, the
  guard tests and the undefined-identifier scan, and merges on pass. It gives up after 2 fix rounds. If it blocks on a
  test that encodes a superseded rule, fix that test directly, run acceptance in the worktree, commit there and
  cherry-pick to main.
- Luna's sandbox has no provider keys and `node --test` hits spawn EPERM there. Live provider probes
  (`node build/tools/provider_probe.mjs --live`) must run on the main checkout. To qualify a provider that passes the
  probe: routeState QUALIFIED, ineligibleReasons [], effectiveMaxQueryChars = engineSafetyCap, docs audit status
  healthy. It needs free costPolicy evidence and reviewed queryLimitEvidence.
- Release output: `.tmp/ship_w358.log`, `.tmp/preship.log` (the FAIL lines with full output are there).

## Hard rules (unchanged)
- Zero paid spend; never top up Agent.Space. Never edit `.env` without asking. Never print secrets.
- Never weaken gates. Never remove providers. Numbers as words in narration.
- Every HyperFrames render uses `--gpu`. No blind render retries.
- No local media library. No junctions or symlinks in deletable dirs. Never `git checkout` in the main checkout.
- Production routes: Opus 5.5 + Luna, except P07-P09, which may use Opus, Astra or Sol (W363).

## Hardening to do after EP001 starts (user question, 2026-10-04: "how do we stop these issues at scale?")
1. Readiness gate: one command, run before any episode starts, that checks every external prerequisite at once and
   lists ALL failures: profile selected, treatment qualifications current, provider receipts current, keys present,
   retained inputs bound. It runs on every release and every new channel.
2. Real-data end-to-end canary as a release gate: the scratch rehearsal through P13 on a real channel copy, not
   fixture-only tests.
3. Type checking across modules (`tsc --checkJs` with JSDoc types on stage contracts). It would have caught the
   true-vs-{ok} return mismatch and the missing import.
4. Qualification evidence (providers, treatments) is produced by tooling, never left as a manual step. Its staleness
   is detected and re-run automatically when the engine changes.

## Update 2026-10-04 19:45 SAST
- MERGED: W363 (P07-P09 Opus/Astra/Sol), W364 (designed-scene module and fixture), W365A-D (the S-system runtime
  lessons inventory; 118 facts, 50 gaps fixed; plan/orders/W365/W365.inventory.md).
- RUNNING: one-time treatment qualification on the main engine checkout: `.tmp/w364_qualify.ps1` (extracted from
  plan/orders/W364/W364.diagnosis.md). Log: `.tmp/w364_qualify.log`. Run dir: `.tmp/w364-qualification-*`. It does GPU
  fixture renders, the catalog suite and Gemma/Flash-Lite free review, then publish_treatment_qualification.mjs.
  When it finishes, commit build/qualification/treatments/ (index plus receipts) and check that all 11 essential IDs
  are PASS. Then run the fast suite, then step 4 (release with --rehearse).
- If publication refuses or treatments fail: diagnose (no blind rerenders), fix the renderer, then rerun the script once.

## Update 2026-10-04 20:45 SAST
- The qualification run finished. Module suite FAILED: 51 beats, 11 failures. Run dir:
  `.tmp/w364-qualification-1f74a54419304941bf7fd8074337719b`.
  - ESSENTIAL failures: map-route (S27: the 90% label fails check 8) and object-3d (S27: the scale indicator is clipped
    at the bottom).
  - Non-essential failures: callout overlayAligned (5 variants), diagram timeline motionPresent, map-choropleth seam
    and fill.
  - The catalog suite did NOT run: PowerShell 5.1 with $ErrorActionPreference='Stop' died on node stderr. Rerun the
    node steps from bash instead.
- RUNNING: W366. Astra on Codex writes exact renderer fixes (plan/orders/W270/SCHEMATICS/W366.astra.md), then
  `lane_build W366` with Luna. Astra's diagnosis and operator commands are in plan/orders/W366/W366.diagnosis.md.
- NEXT: after W366 merges, rerun qualification ONCE (module suite, catalog suite, publish), commit
  build/qualification/treatments, run the fast suite, then the release with --rehearse.

## Update 2026-10-04 21:55 SAST
- Treatment qualification DONE: all 11 essential treatments are qualified; evidence committed in 3020026.
- The full suite then failed on 11 tests (contract collisions after W363-W366). Failure dump:
  plan/orders/W367/failures.txt.
- RUNNING (one background chain): W367, where Astra on Codex writes the exact fix schematic, then lane_build W367
  (Luna), then the fast suite, then `REHEARSAL_STOP_BEFORE=P07 ship_release.sh titanic-works EP001 --rehearse`.
  Check plan/orders/W367 (MERGED/BLOCKED), .tmp/ship_w358.log and .tmp/rehearsal/titanic-works.report.txt.
- If the W367 lane changes any treatment renderer or qualification input, qualification goes stale. Rerun
  `.tmp/w366_qualify.sh` (needs a clean tree) and commit build/qualification before releasing.
- After the rehearsal passes through P06: run `bash plan/tools/ship_release.sh titanic-works EP001` (real adopt and
  restart), then monitor.
