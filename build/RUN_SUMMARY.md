# Run Summary — EP001
2026-07-20T10:10:40.999Z

## SLICE — PASS (0.5s)

## AUDIT — PASS (115.7s)

## RENDER — PASS (1642.0s)

## VISUALQA — FAIL (0.9s)
```

PASS  ch0_intro  sampled=0 frame(s)

PASS  ch1_items_10_9  sampled=0 frame(s)

PASS  ch2_items_8_7_6  sampled=0 frame(s)

PASS  ch3_items_5_4_3  sampled=0 frame(s)

PASS  ch4_item_2  sampled=0 frame(s)

PASS  ch5_item_1  sampled=0 frame(s)

PASS  ch6_safe_picks  sampled=0 frame(s)

PASS  ch7_outro  sampled=0 frame(s)

8/8 chapters pass visual QA
✘ SEMANTIC QA: no build\semantic_qa\EP001\review_sheet.json — run audit_semantic_frames.mjs EP001 first (extract frames), then review them
✘ visual QA cannot PASS without complete semantic frame QA coverage (extract: node build/tools/audit_semantic_frames.mjs EP001; then review each frame and write build/semantic_qa_pass.json).

```

**STOPPED EARLY** — a step failed; later steps did not run.

## Failure classification
producer=VISUALQA
next=fix the named producer or its output, then rerun the complete wrapper; never retry unchanged and never edit a gate to pass.

## Output
No fresh wrapper-produced EP001_FINAL.mp4 present. A pre-existing file is never completion evidence.
