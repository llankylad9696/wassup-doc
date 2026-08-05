# Run Summary — EP001
2026-08-04T16:20:38.410Z

## SLICE — PASS (7.3s)

## AUDIT — FAIL (112.5s)
```
    Fix: If these elements should be selectable in the Studio, remove `pointer-events: none` or move it to a wrapper that doesn't contain editable content.
  ℹ pointer_events_none: `.accent-lightleak` sets `pointer-events: none`. Elements matching this selector are harder to select in the Studio preview.
    C:\Users\munya\Desktop\TQP hyper\Wassup Doc\videos\EP001\chapters\ch7_outro\index.html .accent-lightleak t=0s
    Fix: If these elements should be selectable in the Studio, remove `pointer-events: none` or move it to a wrapper that doesn't contain editable content.
  ℹ pointer_events_none: `.accent-glitch` sets `pointer-events: none`. Elements matching this selector are harder to select in the Studio preview.
    C:\Users\munya\Desktop\TQP hyper\Wassup Doc\videos\EP001\chapters\ch7_outro\index.html .accent-glitch t=0s
    Fix: If these elements should be selectable in the Studio, remove `pointer-events: none` or move it to a wrapper that doesn't contain editable content.
  ℹ pointer_events_none: `.cc-bar` sets `pointer-events: none`. Elements matching this selector are harder to select in the Studio preview.
    C:\Users\munya\Desktop\TQP hyper\Wassup Doc\videos\EP001\chapters\ch7_outro\index.html .cc-bar t=0s
    Fix: If these elements should be selectable in the Studio, remove `pointer-events: none` or move it to a wrapper that doesn't contain editable content.
  ⚠ composition_file_too_large: This HTML composition file has 304 lines. Smaller sub-compositions are easier to read, iterate on, and diff.
    C:\Users\munya\Desktop\TQP hyper\Wassup Doc\videos\EP001\chapters\ch7_outro\index.html [data-composition-id] t=0s
    Fix: Split coherent scenes or layers into separate .html files under compositions/, then mount them from the parent with data-composition-src so each file stays small enough to inspect, revise, and validate independently.
  ⚠ timeline_track_too_dense: Track 2 has 6 timed elements in this HTML file. Smaller sub-compositions keep timelines easier to read, iterate on, and diff.
    C:\Users\munya\Desktop\TQP hyper\Wassup Doc\videos\EP001\chapters\ch7_outro\index.html [data-composition-id] t=0s
    Fix: Move coherent scene groups into separate .html files under compositions/ and mount them from the parent with data-composition-src so the timeline stays easier to inspect, revise, and validate.
  0 error(s), 8 warning(s), 7 info(s)

Runtime
  ◇ 0 errors, 0 warnings

Layout
  ◇ 0 issues across 9 sample(s)

Motion
  ◇ 0 errors, 0 warnings

Contrast
  ◇ 45/45 text checks pass WCAG AA

Snapshots
  ◇ disabled

◇  Check passed

gate timings: LAYOUT / COVERAGE / SFX: 2.2s  ·  PROSE / META-VOCABULARY: 0.1s  ·  SPELLCHECK: 1.9s  ·  READABILITY: 0.1s  ·  CONTENT DUPLICATION: 0.1s  ·  CROSS-REFERENCE: 0.1s  ·  CSS ANTI-PATTERN RISK: 0.1s  ·  RENDER SIGNATURE: 0.1s  ·  hyperframes check ch0_intro: 13.7s  ·  hyperframes check ch1_items_10_9: 9.8s  ·  hyperframes check ch2_items_8_7_6: 4.3s  ·  hyperframes check ch3_items_5_4_3: 14.1s  ·  hyperframes check ch4_item_2: 12.1s  ·  hyperframes check ch5_item_1: 15.1s  ·  hyperframes check ch6_safe_picks: 13.8s  ·  hyperframes check ch7_outro: 8.9s

✘ GATE FAILURES — fix before rendering (PRODUCTION_MASTER §8: no rudimentary fallbacks).
--strict: exiting 1 on any FAIL

```

**STOPPED EARLY** — a step failed; later steps did not run.

## Failure classification
producer=AUDIT
next=fix the named producer or its output, then rerun the complete wrapper; never retry unchanged and never edit a gate to pass.

## Output
No fresh wrapper-produced EP001_FINAL.mp4 present. A pre-existing file is never completion evidence.
