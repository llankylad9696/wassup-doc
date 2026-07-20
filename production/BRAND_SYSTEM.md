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
- Takeovers may use a single short whoosh. Avoid glitch, neon HUD, film-burn spam,
  rubbery bounce, or decorative motion unrelated to meaning.
