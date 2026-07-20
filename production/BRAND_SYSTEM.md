# Grocery Verdict brand system

## Tokens

- `ink`: `#0E1626`
- `danger`: `#A13036` (darkened 2026-07-20 from `#E5484D`, in two passes — the original measured
  under WCAG AA, as low as 1.28:1, against this show's light card surfaces; a first pass to
  `#C13B41` still measured 2.93-2.97:1 on recap-item rank badges caught mid-fade by a default
  contrast-check sample. See gen.mjs `:root` comment for the full contrast-ratio math. Same red
  hue family, real margin now even under a partial-opacity sample.)
- `safe`: `#227A50` (darkened 2026-07-20 from `#30A46C`, same rationale as `danger`.)
- `paper`: `#FFFFFF`
- `signal`: `#FFC53D`
- `muted`: `#5B6472` (darkened 2026-07-20 from `#AAB4C3`, same rationale as `danger`.)

Use white or near-white as the normal information surface, navy as the frame and
title color, red only for substantiated warnings/avoid verdicts, green only for
safer picks, and yellow for short attention cues. Red and green must never be the
only carriers of meaning.

## Type and hierarchy

- Headlines: bold geometric or neo-grotesk sans, high x-height.
- Body/labels: highly legible sans with open counters.
- Evidence metadata: compact sans; monospace is allowed only for dates, test values,
  prices, lot numbers, or source identifiers.
- Minimum rendered body size: 42 px at 1920x1080.
- Minimum evidence/source size: 32 px, on screen long enough to read.

## Components

- Ranked-item opener: number, exact product/brand, verdict color, product image.
- Product lower third: exact name plus one-line reason; 4-7 second display.
- Evidence card: source/date, one highlighted fact, optional label/document crop.
- Ingredient callout: one term at a time, tied to the visible label.
- Avoid/safe comparison: same scale, matched information, no deceptive framing.
- Section takeover: 1.2-2.0 seconds; reset attention without delaying the answer.
- Final rule card: one memorable shelf-check rule, held 6-10 seconds.

## Motion grammar

- Hard cut is the default.
- Rank cards use a 6-10 frame scale/opacity reveal and settle fully.
- Evidence cards use a restrained slide or focus pull; highlights animate once.
- Takeovers may use a single short whoosh. Avoid neon HUD, film-burn spam,
  rubbery bounce, or decorative motion unrelated to meaning.

## Competitor-derived contract (2026-07-20, TwelveLabs Pegasus analysis of 5 reference
channels: Dishclosure/coffee, Consumer Exposed/bread, Protect Our Plates/yogurt, In Plain
Bite/fast food, Hidden Elder/honey) — this section is a ceiling, not a floor: nothing
listed here may be exceeded in frequency or elaborateness, and nothing outside it may be
introduced. Match, don't add.

- **On-screen text**: bold sans-serif, white fill with a black stroke outline, on every
  caption/label/headline without exception — this is universal across all 5 channels, no
  deviation observed. Entrance is a slide-in or fade-in only. No other caption treatment
  (no drop shadow glow, no gradient fill, no outline-free text) appears in any reference
  video.
- **Item takeover**: one full-screen numbered brand-reveal card per item, 2-5 seconds,
  entrance is a simple fade or a fade+slight-zoom — never more elaborate than that. This is
  the only full-screen takeover style observed; do not introduce a second takeover style.
- **Micro-transition accent palette** — exactly four idioms, used sparingly (a handful of
  times per episode total, at structurally meaningful moments, never as a default/constant
  cut idiom):
  - radial blur, at a scene-type shift (e.g. lab-to-retail, kitchen-to-lab)
  - light leak, at a mood/reveal shift (e.g. into a "clean brand" or "worst brand" reveal)
  - glitch, at a brand/number-reveal moment only
  - whip pan, between two related consecutive shots
  No other transition accent (dissolve, digital wipe, zoom-transition) appears more than
  once across all 5 channels combined — treat those as non-repeatable one-offs, not part of
  the standard palette.
  **Call-site scope decision (2026-07-21):** gen.mjs wires these at exactly 2 points —
  chapter-head stingers (radial blur at the one real scene-type shift, light leak at the
  safe-picks mood shift) and item-takeover cuts (glitch, whip pan; capped at 2 each per
  episode). Deliberately NOT wired into designed-card entrances or hook cuts: neither maps
  cleanly to any of the 4 documented triggers above (a designed-card entrance is not a
  scene-type/mood shift or a brand reveal; a hook cut is many rapid cuts, not "between two
  related consecutive shots"), and adding accents there would be elaboration beyond what
  was actually observed, not matching it. Revisit only if a future TwelveLabs pass finds a
  genuine competitor pattern at one of those two moments specifically.
- **Motion graphics**: flat 2D vector only — animated arrows, pulsing highlight circles,
  bar/counter graphs, checkmark/X icons. No 3D renders, no neon/glitch-HUD chrome, matching
  the existing ban list above.
- **Lower thirds**: product name + one-line reason, semi-transparent background strip,
  matches this doc's existing "Product lower third" component — already correct, keep as-is.
- **Cut pacing**: hard-cut median shot length in the observed body sections (excluding the
  cold open) clusters 1.8-4.2s; cold opens run faster (down to 1.2s) but never below it.
  No held static shot exceeds the observed ceiling of ~8.7s anywhere in any reference video.
