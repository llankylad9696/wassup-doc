# HARDCODED gate follow-up — CLOSED

Opened: 2026-07-19
Closed: 2026-08-06
Status: **both items are implemented and verified in code. Nothing here is open.**

This file is kept as the record of what was asked for and where it landed, not as a live queue.
It described two orchestration/cleanup defects in `GATE_FILES_HARDCODED` files and the smallest
intended patch for each, so the user and either agent would review the same change.

## H1 — semantic-QA assembly yield was implicit instead of explicit — CLOSED

The guarded wrapper used to report a generic failed VISUALQA producer on a first run, leaving the
agent to infer that it should extract frames, review them, and rerun.

**Verified in code:** `build/tools/run_episode.mjs` writes a distinct machine-readable
classification — `producer=SEMANTIC_REVIEW` with
`next=agent-review-current-semantic-sheet-then-rerun-wrapper` — and exits before pixel VISUALQA and
concat. The yield is tracked as PARKED, not FAILED:
`build/tools/lib/stage_journal.mjs` exports `REVIEW_YIELD_EXIT_CODE` and a `park()` verb, and
`stage_runner.mjs` calls `tracker.park()` rather than `tracker.fail()` on that exit code.

**Regression cover:** `test_architecture_regressions.mjs` asserts the classification string, the
PARKED plumbing on both sides, that `render_chapter.mjs` still skips unchanged chapters by
fingerprint on a rerun, and that direct render/concat invocation remains refused.

## H2 — accepted reset left the live cursor behind — CLOSED

`build/episode_cursor.json` was fail-closed and could not make a later episode pass, but the
accepted-reset deletion list did not remove it, so the workspace was not genuinely clean after the
two-phase final acceptance.

**Verified in code:** `build/tools/reset_episode.mjs` carries `episode_cursor.json` in its
`buildTargets` list.

## Note for whoever reads this next

Both items sat marked "open" in this file and in `PIPELINE_STATE.md` for weeks after they were
actually fixed, and were re-triaged from scratch on 2026-08-06 as a result. A follow-up document
that outlives its follow-up costs real time. Close it, or delete it.
