# W49-VISCOMP ? visual and edit measurements

**Status: measured, window-sampled.** Nine of ten selected competitor videos completed. The results now populate [edit_dna.json](edit_dna.json) and the detailed [measurement record](visual_measurements.json).

## Method and limits

- Retrieved anonymous 360p H.264/AAC section clips with yt-dlp 2026.08.19; local ffmpeg/OpenCV only. No paid vision, cookies, login, or uploads.
- Sampled 1 frame every 2 seconds across each source?s first 180 seconds. Also sampled three later body windows (30 seconds around the midpoint and 30 seconds before the finale) plus the final 60 seconds at 1 frame every 10 seconds. This yielded 102 frames and 300 seconds of source video per complete title, 918 frames total.
- The body metric pools 120 seconds per title: 60 seconds at 2:00?3:00, 30 seconds around the body midpoint, and 30 seconds immediately before the finale. It is a sampled-window estimate, not a census of the full body.
- Cut events use `ffmpeg select=gt(scene,0.30)`, matching the competitor study threshold. CPM divides detected events by sampled duration. Shot-length values are distributions of detector gaps, not hand-labeled editorial boundaries. Very short gaps (0.07?0.33s in several windows) can be motion, dissolves or encoding changes; they must not be read literally as true shot duration.
- One-second RMS is measured from mixed audio. It cannot isolate music, narration or SFX. Transition type, subtitle frequency and exact shot-type shares are not claimed from this measurement.
- `gMpJRr5vaSk` body_early decoding failed locally (ffmpeg exit 3436169992). It was not retried and is excluded from the nine-video aggregates. No 429 or bot-check was encountered.

## Section distributions

Each cut-rate distribution is across nine videos. Shot-length distribution is the quartile/median of the nine per-video median detected gaps (seconds).

| Section | Cuts/min p25 / median / p75 | Median detected gap p25 / median / p75 s | n |
|---|---:|---:|---:|
| Hook 0?30s | 12.0 / 18.0 / 20.0 | 1.53 / 3.00 / 5.03 | 9 |
| Build 30?120s | 6.7 / 14.7 / 15.3 | 3.63 / 3.80 / 6.27 | 9 |
| Body (sampled windows) | 7.5 / 13.0 / 14.0 | 3.57 / 4.53 / 6.20 | 9 |
| Final 60s | 9.0 / 11.1 / 15.0 | 3.50 / 5.20 / 8.00 | 9 |

### Per-video rates and detected-gap medians

CPM is calculated over the actual sampled windows. Body duration is 120 seconds/video; other sections use their complete named window.

| Video | Channel | Hook CPM / gap s | Build CPM / gap s | Body CPM / gap s | Final CPM / gap s |
|---|---|---:|---:|---:|---:|
| UtGDFEXoyUM | CONSTRUCT X | 18.0 / 0.10 | 6.7 / 0.07 | 7.5 / 5.77 | 8.0 / 8.20 |
| h3OG5VgcxY0 | Make Tech Future | 14.0 / 4.10 | 16.0 / 2.73 | 13.5 / 4.13 | 16.0 / 3.00 |
| 5jDETzXYhpk | City Files | 6.0 / 6.63 | 7.3 / 6.27 | 7.0 / 6.20 | 9.0 / 6.17 |
| hAWq04YmHiQ | Make Tech Future | 18.0 / 3.00 | 17.3 / 3.73 | 16.5 / 3.37 | 12.1 / 4.83 |
| ZgLG6Sx8-kw | Mega Engineering | 4.0 / 9.00 | 6.0 / 8.00 | 7.5 / 8.00 | 6.1 / 8.00 |
| GcSVAyAbjPA | Kiln Studio | 22.0 / 1.53 | 15.3 / 3.63 | 14.0 / 3.57 | 15.0 / 3.23 |
| CoX8r-98kfU | CONSTRUCT X | 52.0 / 0.33 | 4.0 / 14.27 | 6.5 / 8.57 | 9.1 / 8.23 |
| PU4z-1l_Bu0 | Dennis Farley | 12.0 / 5.03 | 14.7 / 3.80 | 13.0 / 4.53 | 11.1 / 5.20 |
| hfRtmYqdLjM | Dennis Farley | 20.0 / 2.00 | 14.7 / 4.27 | 16.5 / 3.50 | 15.1 / 3.50 |

## What the sampled frames show

- One of nine sampled hooks contains a visible locator map (`hfRtmYqdLjM`); eight do not. The 30?36 second build window of `CoX8r-98kfU` later shows a Nepal?Tibet border locator. No clear source/date card is visible in the nine sampled hooks; this is limited to sampled frames.
- City Files? Burj image remains visually unchanged under several count-up/stat labels, including `829.8m`, `$1.5B` and `26,000` in the sampled frames. The sampled overlays do not show a source/date or clear definition.
- Make Tech Future?s early-body sample holds the chart labelled ?Arizona cattle numbers surged? for roughly 12?14 seconds, followed by generic river/landscape imagery; the chart source/date is not visible in those frames.
- Mega Engineering and CONSTRUCT X show repeated render-like dam imagery across sampled windows without a visible reconstruction label. This describes appearance only; it does not assert AI generation.
- Other recurring devices include oversized numeric overlays, small lower labels, static diagrams/charts, generic dam/desert establishing imagery and small host cutouts. Map, caption, lower-third, transition and shot-type frequencies were not exhaustively coded.
- Median of the nine video-level frame medians: brightness 103/255 (range 81?129), contrast 46.5 (38.10?70.46), saturation 57.33 (29.12?96.37), and red-minus-blue warmth +3.63 (?8.16?26.83). These describe sampled frames, not a recommended common grade.
- The lower-band edge-density heuristic has a median of 65.7% across videos; it also responds to architecture/image edges and is not OCR, caption recognition or text frequency.

## Beat them: weakness ? craft answer ? quality bar

1. **Repeated statistic over unchanged landmark (City Files):** use `chart` + `evidence-card` + `tracked-annotation`. **Bar:** 100% of numeric callouts show source, date, unit and definition; if evidence state does not change, supporting visual changes within 6 seconds.
2. **No locator in 8/9 sampled hooks:** use `map-locator` / `map-route` with `tracked-annotation`. **Bar:** first named place located within 30 seconds; 100% of route and distance claims bind endpoints, direction and labels to the shown source-grounded map.
3. **Static, uncited chart held 12?14 seconds (Make Tech Future):** use source-bound `chart`, `evidence-card` and causal `diagram`. **Bar:** every chart shows source/date/units and each hold of 6+ seconds reveals a sourced value, causal step or annotation.
4. **Repeated render-like dam imagery with no reconstruction label (Mega Engineering / CONSTRUCT X):** use truthful archival/current media for event proof, and labelled `object-3d`/`diagram` for mechanism. **Bar:** zero unlabelled reconstructions used as event proof; 100% of factual event shots source-bound; every explanatory reconstruction labelled ?Illustrative reconstruction.?

## Video 1 plan versus the sample

Current `final_v5.md` has 46 spoken paragraphs matched with 46 visual-intent entries. The opening is 67 words, about 29 seconds at the 139.9 WPM working calibration: present-day dam, receding shoreline, and the question of how a concrete machine depends on a variable river. The diversion answer starts at about 0:58; the four tunnel mechanism is named at about 1:52. That is within the brief?s minute 3?4 first-mechanism ceiling and earlier than W42?s 204-second median payoff.

A rough count of current spoken prose is 3,077 words, or about 22:00 at 139.9 WPM. That sits at the top of the brief?s 18?22 minute range and is 77 words above its 2,750?3,000 guidance. The brief?s 45?75 second causal re-hook target still needs an explicit storyboard timeline; visual intent paragraphs alone do not prove timed delivery. The brief already calls for dated NASA shoreline imagery, locator maps, sourced charts, evidence cards, and a labelled explanatory cross-section?direct answers to the measured weaknesses. Keep the current source tags and verify source/date/units remain legible in the rendered frame.

## Sound and frequency fields left unclassified

RMS envelope values are retained per sampled window in `visual_measurements.json`; they describe mixed-track level only. Because this pass did not listen to stems or separate sources, BGM curve, SFX-per-minute, SFX categories, ducking, caption style, transitions and text-cards-per-minute remain null/unmeasured in EDIT_DNA.

## Evidence files

- [edit_dna.json](edit_dna.json) ? nine per-video section cut/shot distributions, aggregates, sample windows, confidence and weakness-to-bar list.
- [visual_measurements.json](visual_measurements.json) ? full 9-video window measurements and SHA-bound clip metadata.
- [measure.py](../../../plan/tools/viscomp/measure.py) ? local acquisition, frame/audio measurement and analysis tool; no media retained after this report.
