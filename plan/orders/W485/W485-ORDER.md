# W485 callout label adjacency (S27 check 5); cut-the-curve static render; scroll-camera-story 90% hierarchy/contrast

Kind: complex

START FROM: HEAD (2aa8497 or later). HOLD: the director merges this only AFTER EP001 completes (any build/treatments/**
change invalidates every treatment qualification). Work only in your worktree; do not touch qualification receipts.

Facts (GPU renders 2026-10-11 16:00-16:45, summaries in %TEMP%/wassupdoc-treatment-fixture-render/summary.json and
%TEMP%/w69-catalog-fixture-0nXkms/catalog-adopted-fixture-summary.json):
- callout: all pixel checks PASS (overlayAligned 45-941). S27 FAIL on build/config/treatment_qa_profiles.json
  annotation-v1 check 5: "Every callout and arrow connector endpoint touches the intended subject bounding-box edge, and
  its label sits outside and adjacent to the subject with no more than 24 pixels of gap." Reviewer: labels sit at the end
  of the 64 px leader (W481/W482), so the label-to-subject gap is much larger than 24 px. Keep: connector endpoint on
  the subject bbox edge, label outside the subject, in the title-safe area, not over other labels/salient art; arrow
  variant still needs its visible arrow (overlay pixels near the subject, >= 12 at 480x270) - the arrow may run from
  the label edge across the <=24 px gap into the subject edge zone.
- cut-the-curve (catalog adopted treatment): S27 FAIL "identical orange diagonal stripe across 10%, 50%, 90%; no
  progression; no parameter-bound labels". It was PASS in W364 (2026-10-09). Find why the catalog fixture now renders it
  static (timeline offsets, sampling window, fixture params) and fix the cause (treatment or catalog fixture).
- scroll-camera-story: S27 FAIL "90% column reverses title/subtitle order vs 10%/50%; source text extremely low contrast
  at 90%". Fix the final-state layout order and source-text contrast.

Do: fix the three in their modules (build/treatments/callout.mjs, build/treatments/catalog_adopted.mjs or the module
that owns cut-the-curve/scroll-camera-story) and/or build/tools/render_catalog_adopted_fixture.mjs if the fixture is the
cause; extend unit tests (test_w481_treatment_geometry.mjs: label-to-subject gap <= 24 px for every variant; catalog
tests for cut-the-curve progression and scroll-camera-story final order/contrast).

Files: the modules above, their unit tests, render_catalog_adopted_fixture.mjs (only if the fixture is the cause).

Acceptance (no GPU/git in the lane): node --check; the unit tests you changed; node build/tools/test_architecture_regressions.mjs

Report: root causes (file:line), fixes, what needs a host render.
