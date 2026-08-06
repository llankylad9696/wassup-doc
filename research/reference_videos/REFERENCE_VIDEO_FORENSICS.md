# Grocery Verdict reference-video forensics

Date: 2026-07-18  
Authority: downloaded MP4s supplied by the user; these observations are the creative
source of truth for Grocery Verdict.

## Method and transparency

Each source was probed locally. The analyzer sampled the first 90 seconds plus four
distributed 60-second windows, detected scene changes at threshold 0.30, sampled the
mixed audio track in 0.1-second RMS windows, built a first-90-second hook contact sheet
at three-second intervals, and built a 20-frame whole-video overview. Visual conclusions
below come from direct inspection of those sheets and source frames, not transcripts.

Machine record:
`research/reference_videos/analysis/reference_metrics.json`.

Limits:

- Scene detection is a proxy for editorial state changes; overlays and slow reframes
  can change the viewer's visual state without creating a hard scene cut.
- Mixed-track audio transients cannot identify a particular SFX by name with certainty.
- The yogurt file has corrupt/random-access H.264 regions; nine decode warnings are
  retained in the machine record and only 210 sampled seconds were usable.

## Measured cadence

| Reference | Runtime | Sampled seconds | Cuts | Median shot | P25-P75 |
|---|---:|---:|---:|---:|---:|
| Bread / Consumer Exposed | 31:07 | 330 | 53 | 5.17s | 3.60-7.44s |
| Coffee / Dishclosure | 23:58 | 330 | 100 | 2.97s | 2.10-4.10s |
| Yogurt / Protect Our Plates | 30:38 | 210 | 106 | 1.67s | 0.90-2.50s |
| Fast food / In Plain Bite | 32:45 | 330 | 145 | 1.77s | 0.67-3.07s |
| Honey / Hidden Elder | 44:21 | 330 | 22 | 7.37s | 3.90-10.23s |

The competitors are not one cadence family. Yogurt and fast food are fast-cut;
coffee is medium-fast; bread is measured; honey is slow. Grocery Verdict therefore
uses a proof-led compromise: 1.5-2.8 seconds in the cold open, 2-3.5 seconds through
the promise, and a 3-5.5 second body median. A 6-9 second state is allowed only while
an exact label, document, demo, or comparison remains active and readable.

## Direct visual grammar

Repeated across the contact sheets:

- Open on the exact category, product shelf, package, factory process, warning, or
  consequence. There is no long brand animation.
- Use exact packages and label close-ups repeatedly. Generic food footage supplies
  context but does not prove a named-product claim.
- Show retailer exteriors, factory lines, product handling, preparation, lab work,
  documents, recalls, news frames, and health/anatomy context.
- Use centered exact packshots on white or a related blurred/moving background.
- Put portrait creator/mobile footage full-height in the center with blurred side fill.
- Build hook/recap collages from genuinely different products or sources.
- Rank cards favor a dimmed/blurred exact-product background, a large yellow number,
  and a smaller white product/verdict label.
- Documents and web pages are pushed in and animated with a single underline,
  highlight, or circled fact.
- Burn readable sentence captions in the strongest competitor family. White text with
  a dark outline/backing is the base; yellow/red highlights one decisive phrase.
- Credited external demo/news/creator clips are full-frame for a few seconds with a
  small `YouTube:` or `@channel` label in a top corner. This is a genuine reference
  pattern, so Grocery Verdict supports it through the registered credited-excerpt
  policy, not through automatic YouTube downloading.
- **Punch-text overlay** (Gemini deep-dive, 15-clip cross-video finding, 2026-07-27):
  large bold-caps text, 1-2 words, no transition animation, reserved for the single
  sharpest claim in a segment and timed to one specific word in the VO, then gone on
  the next cut. Distinct from running captions — never used as continuous
  transcription, only as a punctuation mark on the clip's most damning fact.

## Transitions, motion, and SFX

- Hard cuts are the base grammar and should remain at least 78% of transitions.
- Soft focus pulls, short dips, and restrained slides separate ordinary ideas.
- Coffee and the wider set show brief radial/zoom blur emphasis; use 6-12 frames only
  for rank/category resets or strong reveals.
- Warm light-leak accents belong at major re-hooks or the safe-pick turn, at low
  opacity for 8-16 frames. They must never obscure a label or document.
- Product stills use a gentle push, layered blur, or a real cutout over a related
  background. No still remains visually static beyond three seconds.
- Audio transients do not support an effect on every cut. Use a short low impact for
  ranks, subtle whooshes for takeovers, an optional paper/marker tick for document
  highlights, and music ducking for proof. Target 0.5-1.5 designed cues per minute.
- **Provenance-blending frame treatment** (Gemini deep-dive, 2026-07-27): several
  competitors apply a shared blur-vignette or bordered-frame treatment specifically to
  make mismatched-resolution sourced clips (BTS footage, promo stock, third-party UGC)
  read as one coherent package rather than a visible seam. Candidate addition to
  `image_treatment_policy.json`'s push/blur/parallax menu as a "unify mixed-provenance
  sources" preset — IMPLEMENTED 2026-07-27 as the `provenance-frame` modifier in
  `build/config/image_treatment_policy.json`, rendered by gen.mjs. This entry is the
  doctrine basis, not an open item.
- **Mixed lighting/grade across intercut sources is tolerated, and often reads as
  investigative/authentic rather than a continuity flaw** (Gemini deep-dive, confirmed
  across 3 of 5 competitor channels, 2026-07-27) — locked studio grading is a stylistic
  choice, not a correctness requirement Grocery Verdict must match shot-to-shot.

## Credited excerpt decision

The capability is useful because the references repeatedly use short product-review,
news, store, and demonstration clips. It is optional, not a required quota.

Grocery Verdict may use one only when:

1. A local clip and exact source record already exist.
2. It is 3-6 seconds, non-looped, and directly supports the narration.
3. The narration analyzes, compares, or contextualizes what is visible.
4. The rights basis and evidence pass `credited_excerpt_policy.json`; an editorial
   excerpt requires an external legal-review record id.
5. `Source: @Channel` remains visible for the entire clip.
6. Source audio is muted unless the registered rights basis permits and justifies it.

YouTube Data API search may discover metadata. It is not used to download or cache
YouTube audiovisual content. If no compliant excerpt exists, the system proceeds with
owned, licensed, open, stock, documentary, or designed evidence.

## Locked production implications

- Two-line native captions plus SRT are the default.
- Exact product/package and readable label/document coverage together target 46-70%
  of runtime.
- Generic filler is capped at 3%; credited excerpts at 2%.
- The storyboard must use distinct media allocations at the measured cadence, not
  stretch one clip to fill narration.
- Every rank item follows: reveal, exact product, proof/demo, evidence or consequence,
  buying implication, transition.
- Re-hooks near 40% and 75% change music, visual density, and editorial promise.
- **Cite a precise number wherever the script has one** (Gemini deep-dive, 2026-07-27):
  every one of 15 independent clip-level comparative judgments flagged concrete
  numbers (dosages, prices, sodium mg, protein grams, dates) as the strongest
  recurring persuasion device across all five competitor channels. Elevated from a
  nice-to-have to a scripting requirement — a claim with an available exact figure
  must state that figure, not a vague qualifier.
- **Caption/title-overlay collision check**: verify no on-screen title or lower-third
  ever overlaps a running auto-caption line at the same screen position and time
  window (observed as a real legibility bug in one competitor's closing segment,
  Gemini deep-dive 2026-07-27). Any layout QA pass over caption/title placement must
  explicitly test for this collision.
