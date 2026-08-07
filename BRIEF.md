---
workflow: premium-video-production
flow: automation
storyboard: yes
message: "Help older American shoppers identify grocery products to avoid and safer alternatives."
audience: "US adults 55+, value-conscious household grocery shoppers"
destination: youtube-longform
aspect: 1920x1080
language: en-US
length: 21-33m
angle: consumer-expose
---

# Grocery Verdict channel brief

Grocery Verdict is a faceless, evidence-led consumer channel built around ranked
"avoid / safer pick" investigations. The viewer should leave with a short buying
rule they can use in a real store.

## Required input

- One final narration MP3.
- One final script in Markdown or plain text.
- Optional research/source notes. Unsupported health, legal, regulatory, recall,
  lawsuit, testing, and ingredient claims cannot enter narration.

## Editorial contract

- Open with a product-level shock or counterintuitive fact in the first 15 seconds.
- Establish the decision stakes and the ranked promise by 45 seconds.
- Use a descending avoid list, then 3-5 safer picks and a memorable shopping rule.
- Re-hook near 40% and 75% with a stronger consequence, reversal, or upcoming reveal.
- Show the exact brand/product, the relevant label or evidence, the reason for the
  verdict, and the practical alternative. Generic food footage cannot carry a
  product-specific claim.
- Keep the tone protective and plain-spoken, not alarmist. Separate verified facts
  from editorial judgment and qualify uncertainty.

## Visual contract

- Product media and label/evidence details are the primary layer.
- Use grocery-aisle/context footage, manufacturing/agriculture footage, restrained
  diagrams, comparison cards, ranked item cards, receipts, source documents, and
  short branded takeovers as supporting layers.
- Default to hard cuts. The visual subject changes every 3-6 seconds in the body
  and every 1.5-2.8 seconds during the cold open.
- Never loop b-roll. Never reuse one generic clip across unrelated products.
- Burn stable two-line sentence captions by default and also deliver a clean SRT.
  White text with dark support is the base; yellow/red emphasizes one decisive phrase.
- Use radial zoom blur or a low-opacity warm light leak only at rank/category resets,
  re-hooks, or the safe-pick turn; hard cuts remain at least 78% of edits.
- A short third-party demo/news clip is optional and must enter through the registered
  credited-excerpt lane with exact rights/source evidence and entire-clip top-corner
  attribution. The pipeline does not download YouTube audiovisual content.
- All stills receive a declared premium treatment; no still remains static for
  more than 3 seconds.

## Brand

The design tokens in `frame.md` are the source of truth; `build/gen.mjs:77` reads that palette
into `BRAND_TOKEN_HEX`. This list is a summary — if the two disagree, `frame.md` wins.

- Navy / ink `#0E1626`
- Warning red / danger `#A13036`
- Safer-pick green / safe `#227A50`
- White / paper `#FFFFFF`
- Highlight yellow / signal `#FFC53D`
- Muted `#5B6472`

Corrected 2026-08-07 (`build/audit/DOCTRINE_CONFLICTS.md` §F). This list previously gave
`#E5484D` for warning red and `#30A46C` for safer-pick green. Those are the **pre-2026-07-20**
values, replaced by a documented contrast fix — `gen.mjs:508` records the originals as failing
the 3:1 large-text floor. Using the old hexes would reintroduce a WCAG contrast regression the
renderer already fixed.

The operating specification is in `production/FORMAT_DNA.json`. The competitor
evidence and methodology are in `research/COMPETITOR_AUDIT.md`.
