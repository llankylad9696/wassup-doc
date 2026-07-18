# Grocery Verdict competitor audit

Date: 2026-07-18  
Status: five downloaded source videos directly analyzed; quantitative cadence and
contact-sheet visual synthesis locked.

## Method

The audit separates five evidence classes:

1. Direct YouTube playback and frame inspection.
2. Direct channel/video metadata.
3. vidIQ video/channel analysis.
4. Transcript/script structure.
5. Inference from repeated patterns across competitors.

No claim about transitions, motion, overlays, or visual cadence is accepted from a
transcript alone. Direct inspection is required, and observations below state their
confidence.

The final pass used the downloaded MP4s, not YouTube thumbnails or transcripts:
ffprobe metadata, distributed scene-cut sampling, 0.1-second mixed-audio transient
sampling, a first-90-second hook sheet at three-second intervals, and a 20-frame
whole-video overview sheet. The exact machine output is
`research/reference_videos/analysis/reference_metrics.json`; the forensic synthesis
is `research/reference_videos/REFERENCE_VIDEO_FORENSICS.md`. Those artifacts supersede
earlier provisional playback observations where they differ.

## Reference set

- Consumer Exposed — `AyvuLwy8m78` — bread avoid/safe list — primary visual reference.
- In Plain Bite — `TV-Adg3E9nE` — fast food avoid/family-safe list.
- Hidden Elder — `_3rJENyV3w8`.
- Dishclosure — `7xHBxotcKk4`.
- Protect Our Plates — `Lxq6Ve72cWs`.

The source strategy and launch package are:

- `C:\Users\munya\Desktop\Grocery Verdict\00-research-report.md`
- `C:\Users\munya\Desktop\Grocery Verdict\01-channel-launch-package.md`

## Directly observed: Consumer Exposed bread video

Confidence: high for sampled frames; medium for whole-video frequency because this
was a structured sample rather than a frame-by-frame edit-decision-list export.

- Runtime is 31:07 and the format is a faceless narrated ranked investigation.
- The opening uses immediate bread/product/use footage rather than a logo animation.
- The first minute states the hidden problem, escalation, and ranked promise while
  changing visual subject rapidly.
- The body is predominantly full-frame video: package/use footage, bread production
  and preparation, wheat/agriculture, retailer exteriors, and evidence/news context.
- A sampled 15-second body window changed the full-frame source at least three times,
  consistent with an approximately 3-6 second body cadence.
- Sampled frames at 1:30, 2:18, 3:06, and 15:35 show literal topic matching rather
  than abstract graphics: exact bread package, Walmart exterior, lawsuit/news context,
  spraying/wheat/bread preparation.
- Transitions in the sampled windows are visually quiet and mostly hard cuts.
- The downloaded-video contact sheets show native source labels and excerpt overlays,
  rank graphics, and product text. Across the complete reference set, burned sentence
  captions are common enough that Grocery Verdict now defaults to a restrained
  two-line native caption profile while still delivering SRT.
- The video uses music under narration. Designed graphics appear subordinate to
  footage/evidence rather than acting as the whole video.
- Product shopping panels are YouTube commerce UI and must not be mistaken for
  embedded video graphics.

## Directly observed: In Plain Bite fast-food video

Confidence: high for the opening and sampled body frames.

- Runtime is 32:45.
- The opening begins on exact fast-food preparation rather than a logo intro.
- In the first 25 seconds it moves through a Taco Bell exterior, a native yellow
  `NUMBER 1` rank overlay, a question-mark crowd graphic, kitchen action, and a
  food close-up.
- The hook therefore changes visual idea about every 2-5 seconds and uses designed
  overlays as punctuation, not as the underlying visual bed.
- The sampled body remains brand- and food-specific, including KFC/Yum context.
- Hard cuts dominate; no recurring decorative transition system was observed.
- The format uses bold red/yellow hook phrases, document highlights, logos, collages,
  and creator/demo clips; sentence-caption density varies by source.

## Directly observed: Hidden Elder honey video

Confidence: high for the opening and sampled cadence.

- Runtime is 44:21, longer than the Grocery Verdict target but structurally relevant.
- It opens on exact honey bottles, shelves, product/source clips, and manufacturing.
- Large outlined sentence captions are embedded at the bottom throughout the sample.
  YouTube captions appeared separately during inspection and were distinguishable.
- A top-right source credit such as `Youtube: American Life` and a small channel
  watermark remain visible on third-party clips.
- Frames sampled about five seconds apart changed between presenter/source footage,
  store shelves, product handling, and manufacturing.
- The lesson is to support source credits and an optional native-caption profile,
  without mistaking either for proof that generic stock can support a product claim.

## Directly observed: Dishclosure coffee video

Confidence: high for the opening; medium for the full body.

- Runtime is 23:58.
- It opens with coffee/news footage and bold yellow editorial phrases such as
  `BAD CAFFEINE`, `85 YEARS`, and `180 COUNTRIES`.
- It uses exact packages and source clips, plus occasional designed layouts such as
  a two-by-two product collage.
- Text emphasizes one claim, number, or phrase rather than reproducing every narrated
  sentence.
- The opening changes idea roughly every 5-10 seconds, with hard cuts and occasional
  brief blurred transitions.

## Directly observed: Protect Our Plates yogurt video

Confidence: high for the opening and sampled midpoint.

- Runtime is 30:38; at inspection time the video showed about 803K views, 38K likes,
  and a 123K-subscriber channel.
- It opens directly on a stylized yogurt visual and moves through laboratory footage,
  exact Tesco packaging, and yogurt preparation within the first 20 seconds.
- Large white sentence captions are embedded in the video; YouTube reported captions
  unavailable, which confirms these are native graphics rather than player subtitles.
- A small persistent channel watermark sits at bottom right.
- Product images can appear as a centered foreground cutout over a related blurred
  or moving background. This is a valid product-explanation treatment, but the package
  must remain exact and legible.
- The sampled midpoint used a soft defocus/blur transition; hard cuts still carry the
  normal sequence.
- Playback was interrupted by a platform advertisement during the later sample, so no
  end-card claim is made from that section.

## Cross-channel visual pattern

The repeated pattern across the five direct samples is:

1. Start on the subject immediately; no long logo intro.
2. Use exact products, stores, labels, preparation, production, or source footage.
3. Change the visual idea fastest in the first 45 seconds. Reference medians span
   1.67-7.37 seconds, so Grocery Verdict targets 3-5.5 seconds in the body instead of
   averaging unlike channel families.
4. Let hard cuts do most of the work. Blur/dip/slide, radial zoom blur, and occasional
   light-leak accents are structural punctuation only.
5. Use graphics for rank, proof, emphasis, comparison, and source attribution.
6. Default to large, readable two-line native captions plus an SRT deliverable; use
   yellow/red for one decisive phrase rather than karaoke animation.
7. Keep a small channel watermark. Brief third-party demo/news clips use a top-corner
   source credit for the entire excerpt and must pass the registered rights/provenance
   lane; the credit itself is not clearance.
8. Music stays under narration; short impacts or whooshes punctuate rank and section
   changes rather than every cut.

## Cross-channel strategic diagnosis

High-confidence from the supplied research and repeated metadata/structure:

- Winning promise: a numbered avoid list plus a smaller safe list.
- Runtime cluster: about 21-33 minutes.
- Script cluster: about 4,500-5,500 words.
- Hook architecture: shock in 0-15 seconds, authority/stakes in 15-45 seconds,
  explicit ranked promise, descending list, re-hooks near 40% and 75%, safe picks,
  final rule, brief share CTA.
- Each item needs an exact product identity, a reason, visible evidence/context, and
  an actionable alternative. The format is not merely a slideshow of packages.

The 2026-07-18 vidIQ outlier snapshot independently supports the structure: the
Consumer Exposed bread reference led the query set at a 384.67 breakout score, with
other current outliers repeating 5-10 avoid entries plus 2-4 safe alternatives at
roughly 21-27 minutes. See `research/VIDIQ_SNAPSHOT.md`.

## What Grocery Verdict should copy

- Fast proof-led opening.
- Descending ranked spine and clear expectation of safe picks.
- Literal subject coverage and frequent media changes.
- Calm narration over restrained music.
- Hard-cut-first editorial grammar.
- Full-frame footage/evidence with short, readable rank and proof graphics.

## What Grocery Verdict should improve

- More legible and consistently sourced evidence cards.
- Cleaner distinction between hazard, misleading marketing, poor value, and taste.
- Stronger product/label specificity; no generic stock used as proof.
- A recognizable navy/red/green/yellow visual system.
- Explicit corrections and provenance discipline.
- Accessibility for 55+ viewers through stable two-line sentence captions without
  word-by-word animation.

## Methodological limits and next calibration

- This audit watched the actual rendered videos, not only transcripts or descriptions.
- It is a distributed quantitative sample plus whole-video/hook contact-sheet review,
  not a frame-perfect edit-decision-list reconstruction.
- The supplied yogurt MP4 contains corrupt/random-access H.264 regions. Its metrics
  use 210 decodable sampled seconds and are explicitly caveated rather than silently
  treated as complete.
- The first Grocery Verdict episode should run a shot-change report against its final
  MP4 and compare measured hook/body cadence to `FORMAT_DNA.json`.
- After three published episodes, replace provisional ranges with channel-specific
  retention evidence from YouTube Analytics while retaining the sourcing/provenance
  rules regardless of performance.
