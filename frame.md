---
colors:
  ink: "#0E1626"
  danger: "#A13036"
  safe: "#227A50"
  paper: "#FFFFFF"
  signal: "#FFC53D"
  muted: "#5B6472"
  surface2: "#F1F3F6"
typography:
  display:
    family: "Space Grotesk"
    weights: [300, 500, 700]
    role: "headlines, rank numerals, big stats — bold geometric sans, high x-height"
    embed: "fonts/SpaceGrotesk-Variable.woff2 (self-hosted @font-face, not in the HyperFrames pre-bundled set)"
  body:
    family: "DM Sans"
    weights: [400, 500, 600, 700]
    role: "body copy, labels, evidence text — highly legible sans, open counters"
    embed: "fonts/DMSans.woff2"
  mono:
    family: "Space Mono"
    weights: [700]
    role: "kickers, badges, source/date/citation metadata ONLY — never general headline text"
    embed: "fonts/SpaceMono-700.ttf"
spacing:
  canvas: "1920x1080, 30fps"
  safeHorizontal: 192
  safeVertical: 108
  captionReserveBottom: 140
  # safeHorizontal/safeVertical changed 120/80 -> 192/108 (2026-07-20): the prior values were
  # inherited from the pre-Grocery-Verdict scaffold, never verified against this channel's own
  # competitor set. TwelveLabs Pegasus analysis of all 5 reference channels found one explicit,
  # quantified margin rule (Protect Our Plates/yogurt: "consistent 10% margin from edges") --
  # 10% of 1920x1080 = 192x108, also the standard broadcast action-safe convention, not an
  # outlier pick. This channel's rules are Grocery-Verdict-specific and may be changed to best
  # match this channel's own competitor grammar; this is the first such change.
components:
  rankedCard: "large yellow (signal) number, exact product/brand, verdict color, product image"
  productLowerThird: "exact name plus one-line reason, 4-7s display"
  evidenceCard: "source/date, one highlighted fact, optional label/document crop"
  ingredientCallout: "one term at a time, tied to the visible label"
  avoidSafeComparison: "same scale, matched information, danger vs safe color coding, never color-only"
  sectionTakeover: "1.2-2.0s, resets attention without delaying the answer"
  finalRuleCard: "one memorable shelf-check rule, held 6-10s"
---

# Grocery Verdict frame

Video-scale companion to `production/BRAND_SYSTEM.md` (tokens, components) and
`production/DESIGN.md` (scene families, pacing, transitions, audio — both LOCKED channel
baseline, read in full for anything this file doesn't cover). This file exists so
`build/gen.mjs` and any HyperFrames-assisted work have one normative frontmatter block to
consume, instead of re-deriving tokens from prose on every episode.

## Overview

Grocery Verdict is an evidence-led consumer-investigation listicle: ranked bread/grocery
brands, ingredient-label proof, ownership reveals, and independently-tested "safe pick"
recommendations. The tone is restrained investigative tension, not sensationalism — every
claim traces to a visible label, document, or citation.

## Provenance note (2026-07-19)

`build/gen.mjs` was originally copied from a sibling channel's generator (The Quiet Pantry)
and retained that channel's title-card text, color palette, and typography (Fraunces/DM
Sans/Space Mono, cream/butter/terracotta tokens) until this file and the matching gen.mjs
fix were authored. This file is now the single source of truth — if a future episode's
`gen.mjs` diverges from these tokens, that is a regression, not a new choice. Do not
reintroduce Fraunces, or any Quiet-Pantry-specific token, into this project.

## Do's / Don'ts

- Do use `--ink` for primary text/frame color, `--paper`/`--surface2` for information
  surfaces, `--signal` for short attention cues (rank numerals, single-fact highlights),
  `--danger` only for substantiated warnings/avoid verdicts, `--safe` only for safer-pick
  verdicts.
- Don't let red or green be the only carrier of meaning — pair with icon, label, or shape
  per `production/BRAND_SYSTEM.md`.
- Don't pair Space Grotesk with another sans for the same role — DM Sans is body, Space
  Grotesk is display; the contrast is serif-adjacent geometric display vs. humanist body,
  not two competing sans-serifs.
- Don't use Space Mono for anything except kickers/badges/citation-style metadata (source,
  date, price, lot/test values) — never as a second body or headline face.
- Do stroke headline/numeral/label text that floats over video or a wash (not a solid card
  plate) with a dark outline — white fill, `--ink`-colored stroke — matching the universal
  caption treatment confirmed across all 5 reference channels (2026-07-20 TwelveLabs
  analysis; see `production/BRAND_SYSTEM.md`'s "Competitor-derived contract"). Don't stroke
  text that already sits on a solid card/plate background — it already has full contrast and
  a stroke there is redundant decoration.
- Do limit transition accents to exactly four idioms — radial blur (scene-type shift), light
  leak (mood/reveal shift), glitch (brand/number reveal only), whip pan (between two related
  shots) — each used sparingly, a handful of times per episode, never as the default cut.
  Hard cut stays the default for everything else. Don't introduce any other accent (dissolve,
  digital wipe, zoom-transition) — those appear at most once across all 5 reference channels
  combined and aren't part of the standard palette.
