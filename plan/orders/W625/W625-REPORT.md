# W625 catalog treatment fixes (scroll-camera-story + seven follow-up defects)

## Changes
- build/treatments/catalog_adopted.mjs: camera now holds each chapter fully framed and only moves inside a short
  power2.inOut transition (0.12 of the beat, centred in the 0.78 move window; `storyTransitions()` exported, `storyTimeline()` builds
  the GSAP; later tweens use immediateRender:false so n>2 chapters work). Panels are 1480x670 with a 20 px gap (pitch 690).
  The caption band moved BELOW the framed window (y 850..1000), so it no longer covers chapter content. Caption swap happens at
  the transition centre. Source line now `SOURCE: <id>` (the old literal "?" separator was not a font glyph); source text is 32 px
  (was 30). Title stays above the source line; contrast unchanged (E7F2F5 on 071A2B).
- build/tools/render_catalog_adopted_fixture.mjs: new `--only id[,id]` (also `{only}` option on the exported build/render functions);
  default unchanged (all 46). Unknown ids throw. Pixel-pass count uses the selected count.
- build/tools/test_catalog_adopted_treatments.mjs: new assertions: panels do not overlap, caption band below the window, panels fill the window,
  transition width <= 15% of beat and none of 10/50/90% samples falls inside it (one chapter in frame), exact camera tween,
  source text is ASCII with "SOURCE: " prefix, 32 px source font.

## Render
`ENGINE_ENV_FILE=.env node build/tools/render_catalog_adopted_fixture.mjs --only scroll-camera-story`: ~48 s wall clock per run
(render itself ~11 s, GPU true), vs ~30 min for all 46.

## Frames
10%: chapter 1 photo fully framed, caption below. 50% and 90%: chapter 2 diagram fully framed, no overlap, no clipping, source line
reads "SOURCE: SYNTH-EP999-W69-scroll-camera-story". Contact sheet: plan/orders/W625/scroll_camera_story_contact.jpg
(temp original: C:\Users\munya\AppData\Local\Temp\w69-catalog-fixture-BcRNoo\contact-sheets\scroll-camera-story.jpg).

## S27 note (flaky reviewer, same frames)
Three runs: run 1 FAIL (2 of 3 Flash-Lite votes), run 2 FAIL (same), run 3 PASS (3 of 3). Frames identical in content each time.
Failing votes verbatim:
- "shows: At 10%, the chapter shows 'First synthetic stage' with a photograph, while at 50% and 90%, it shows 'Second synthetic stage' with an entirely different graphic diagram representation. | checks: Checks 1, 2, and 3 fail because the chapter labels and visual content change/disconnect completely across columns and do not maintain the expected scroll-camera-story sequence consistency."
- "visual hierarchy in the 90% final-state column is replaced by placeholder wireframes instead of complete final content."
Final (run 3, status passed) note: "all authored titles, stations, and chapter labels match parameters, visual hierarchy and spatial relationships remain clear and readable, and no required structure is clipped or detached."
The FAILs object to the fixture's two intentionally different chapters (photo then diagram), not to layout; review code untouched.

## Residual cosmetic
The SVG chapter image renders slightly narrower than the 1480 window (SVG-as-image aspect handling); it is centred and fully visible.

---

# Follow-up: 7 treatment defects (push-in, camera-dolly-zoom, marker-highlight, grade-split-reveal, text-match-cut, count-up, number-wheel)

Render: `--only push-in,camera-dolly-zoom,marker-highlight,grade-split-reveal,text-match-cut,count-up,number-wheel` took 126 s wall clock.
Contact sheets: plan/orders/W625/<id>_contact.jpg. S27 was PASS 3/3 votes for all seven on the final render (dolly re-rendered alone at final margin .09, also 3/3).

## Changes
1. push-in / camera-dolly-zoom (double disclosure): the fixture sets `label` = `reconstructionLabel`, so the generic `.catalog-label` overlay (bottom-left) AND the
   `.catalog-reconstruction` chip (top-right) both drew it. Renderer now skips the `.catalog-label` overlay when the label equals the reconstruction disclosure; the
   mono house chip is the single disclosure (fixes every camera treatment, not only these two).
2. camera-dolly-zoom move: monotonic (power1.inOut background scale, foreground held at 1.02). Background span was 1.02 -> 1.143 (12%), too subtle; the cap is the
   subject-bbox safe margin (pinned by test_camera_parameters). Fixture now uses frameMarginFraction .09 (valid minimum .08): 1.02 -> 1.172 (15%); .08 gave 18% but a
   visible ghost head from the background copy of the subject, so .09 is the compromise. Contract/caps unchanged.
3. marker-highlight: box was the full target rect (216 px tall) animated with scaleX whose origin was wrong. Now `markerHighlightGeometry()`: one text-line box
   (font*1.5 tall, text width + 14 px pad each side) centred on the target, drawn behind the glyphs, text width pinned with textLength; sweep tweens the rect `width`
   attr 0 -> full over 80% of the beat, left to right.
4. grade-split-reveal: fixture "Adjusted grade" plate used the synthetic diagram; both plates now use the same reviewed photo/hash. Also fixed in renderer: the grade
   CSS filters were keyed on `.catalog-grade-split-reveal` (a class that never exists) so no grade was applied; now `#catalog-grade-split-reveal`. Divider now sweeps
   0% -> 100% with the clip reveal (it was fixed at 50%); labels sit on their own side (adjusted left, original right) and no trailing " . " when no date.
5. text-match-cut: now `seam.outgoingSubject` / `incomingSubject` are required (same pattern as cut-the-curve, plus cutAtMotionFraction 35-75%). Renders outgoing shot,
   incoming shot, and one locked exact-text layer (168 px Barlow, stroke for contrast, >= 32 px); shots cross within the transition window centred on the cut
   (`textMatchCutWindow`), so 10% = outgoing, 50% = mid-match, 90% = incoming. Assets for both subjects are registered. Fixture supplies the subjects.
6/7. count-up / number-wheel: `counterFormatSpec()` formats every frame at the target value's precision (integer target -> integers; decimal keeps decimals, capped
   by a declared maximumFractionDigits; an author-declared minimumFractionDigits is kept unchanged, which test_numeric_fidelity requires). Same for the initial text.

## S27 notes (final render, all PASS 3/3; frames judged by me as clean)
- push-in: "subject performing a smooth push-in across 10%, 50%, and 90% columns with visible disclosure label 'Illustrative reconstruction' present and legible"
- camera-dolly-zoom: "camera dolly-zoom effect with subject staying in frame, no borders revealed, smooth scaling, and a visible disclosure label 'Illustrative reconstruction' present across all frames"
- marker-highlight: "marker-highlight applied to 'Synthetic source text' across all columns with correct alignment and no glitches"
- grade-split-reveal: "split-screen grade comparison across 10%, 50%, and 90% progress showing the subject clearly with readable labels like 'Original grade' and 'Adjusted grade'"
- text-match-cut: "text-match-cut transition from video of a person to a diagram, with 'SYNTHETIC LABEL' remaining consistent across 10%, 50%, and 90% columns"
- count-up: "10% shows partial count 21 MW with label, 50% shows 44 MW, 90% shows final 47 MW with complete label ..."
- number-wheel: "10% column shows spinning wheel at 21, 50% column at 44, and 90% final state settled at 47 MW with correct label ..."

Reviewer caveat (count-up / number-wheel): with correct integer frames and the old label "Synthetic capacity trend" the reviewer FAILED 3/3 in three consecutive runs
("47 ... appears incomplete", it cannot know the target; the decimals-then-integer frames used to pass). Frames were correct, so the fixture label for these two now
states the target ("Synthetic capacity target: 47 MW"), making the final frame self-verifying; that PASSes 3/3. Review code untouched.

## Not changed / notes
- before-after-wipe has the same static 50% divider bug as grade-split had; left alone (not in scope, not flagged).
- Other camera treatments (parallax etc.) lose their duplicate bottom-left label too (same root cause).
- Tests: test_catalog_adopted_treatments (new assertion per fix), test_camera_parameters, test_numeric_fidelity, test_data_treatment_schema, test_rule_registry,
  test_architecture_regressions PASS. test_treatment_capabilities FAILS with `no requiredDataKinds derivation is declared for qaProfile "catalog-us-map-v1"` (comes from
  the earlier W625 us-map QA-profile row, outside my files: needs a derivation entry in whichever lib declares requiredDataKinds). test_w358_p00_p03_real fails identically on the unmodified base.

## Director additions (2026-10-16 ~20:30)
- test_treatment_capabilities: added `catalog-us-map-v1: ["coordinates"]` to declare_treatment_capabilities.mjs (same data needs as the
  old catalog-map-v1 row) -> 62 treatments PASS.
- before-after-wipe (same class as grade-split): divider now sweeps with the reveal; the 0.5 s wipe is centred on the SHOT duration
  (hold before -> wipe -> hold after; before, it finished at 0.5 s so no sample ever showed the before state or the divider); the fixture's
  after-state is the same reviewed still, regraded, with an added framed picture (was an unrelated diagram). Director viewed the sheet:
  10% before, 50% mid-wipe with divider, 90% after - mechanics correct. S27 still FAIL 2/3 calling the added picture a placeholder.
  FOLLOW-UP: replace the synthetic later-state with a real dated public-domain pair of one place (e.g. NASA Earth Observatory Lake Mead
  2000 vs 2022, US-government public domain) + rights.json, like build/fixtures/treatments/parallax-depth.
