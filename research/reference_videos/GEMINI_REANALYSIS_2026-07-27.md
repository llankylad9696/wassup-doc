# Gemini reanalysis of reference videos — 2026-07-27 (PROPOSAL, not merged)

Status: **15/15 complete.** All clips (bread A/B/C, coffee A/B/C, yogurt A/B/C, fastfood A/B/C,
honey A/B/C) now have real Gemini responses. Capability fact for `provider_docs_audit.json`:
**`gemini-3.6-flash` accepts native video input directly** (`inline_data`, `mime_type:
"video/mp4"`, base64) — confirmed across all 15 clips in this run, no image-frame fallback was
ever needed. The prior run's `RESOURCE_EXHAUSTED` 429s were a genuine daily-quota exhaustion on
`gemini-3.6-flash`'s free tier (RPD 20), not a capability gap; the quota window reset with the new
day and the remaining 14 clips completed on the *same* model without switching to
`gemini-3.5-flash-lite`. (`gemini-3.5-flash-lite`, RPD 500, remains the documented higher-headroom
fallback if this happens again mid-day.) Calls were paced ~7s apart via the shared `requestJson`
helper; no 429s were hit in this run. Temp clip files at `%TEMP%\gv_gemini_clips\` have been
deleted. No git changes made.

---

## Bread — Consumer Exposed ("10 US Bread Brands to AVOID...")

### A — opening hook (0:00-0:17)

Consumer Exposed's opening hook: 4 hard-cut UGC-style shots in ~17s (hand-squeeze demo, high-angle
package close-up, in-store shelf grab, held-up loaf), no dynamic on-screen captions — only a small
creator-attribution watermark, top-left. One directional zoom/blur transition at 0:15. Lighting is
inconsistent shot-to-shot (bright outdoor sun, flat studio, retail ambient) rather than a locked
grade. Audio: tense low synth drone under voiceover, one whoosh SFX timed to the 0:15 transition.

### B — mid-body rank-reveal (~40%)

Three-shot "visual triad" structure: (1) 0:00-0:02.5 idealized stock bakery interior (Ken Burns
push-in on kraft-wrapped "Honey Wheat" loaves), (2) 0:02.5-0:08.5 UGC handheld footage of a hand
rotating a Sara Lee Honey Wheat bag under flat fluorescent light, (3) 0:08.5-0:14 isolated
commercial packshot of the same loaf on seamless white. All hard cuts, ~3-6s each. Small
`@Flash Feedback` watermark, top-left, semi-bold white on a translucent pill — no dynamic captions;
specific facts ("Florida Department of Health", "February 2026") are audio-only. Deep authoritative
male VO, minor-key synth drone, clean cuts synced to hard edits, no SFX.

### C — closing/summary (~90%)

Three shots, ~5s ASL: (1) Loblaws/Metro grocery aisle B-roll, (2) UGC photo of two Sprouted Power
bread bags with blurred mirrored pillarboxing to fill 16:9, Ken Burns push-in, (3) bright composite
graphic — heart-shaped collage of Sprouted Power SKUs plus three Silver Hills Sprouted Bakery bags
on a blue background. `@ It's Me Dawn CA` watermark top-left with a small camera icon, white
sans-serif, subtle drop shadow. 100% hard cuts. Mid-low male documentary VO.

---

## Coffee — Dishclosure ("10 coffee Brands You Should NEVER Drink...")

### A — opening hook

Fastest-paced clip observed (~1-1.5s/cut): a CBS Philly news clip (Death Wish Coffee nitro-brew can,
real station lower-third with time/temp) hard-cuts via a **paper-tear wipe** into a rapid montage —
woman drinking coffee, beans roasting, boxed iced coffee being poured, espresso portafilter,
man checking phone. Heavy caps kinetic text pops keyed to VO: "BUT POUR THE WRONG CUP AND WHAT
YOU'RE REALLY DRINKING IS" → "MOLD TOXINS" (yellow) → a red "BANNED" stamp graphic → "CONVENIENT
PODS". Bold sans caps, white/yellow (~`#FFD700`), dark stroke/shadow for pop.

### B — mid-body rank-reveal

Sensory-macro montage: milk pour, sugar scoop, coffee beans with a snap-zoom blur effect, then
cuts to two "creator reaction" UGC clips (Captain America-shirt reviewer on a teal backdrop; NY
Yankees-cap reviewer shaking a bottled iced coffee in a home kitchen, small blurred watermark
circle), then macro honey-drip stock (visual metaphor for "syrupy"), then a GoPro-style POV pour
outdoors. No burned captions in this segment. Mixed sourcing (stock macro + UGC reaction) gives it
a magazine-style "evidence collage" feel rather than one continuous visual thread.

### C — closing/summary

Stock-photo montage tied tightly to VO beats (2-2.8s/cut): woman with heartburn → overhead shot of
Lifeboost Coffee bags on a counter → pregnant woman → macro cinnamon-milk stir → senior women at a
chessboard table → Lifeboost bag beside a grinder. No captions; pure voiceover-driven association
editing. Notable lighting mismatch: high-key professional stock footage intercut with flatter
"in-house" product-demo shots — the seam between stock and owned footage is visible.

---

## Yogurt — Protect Our Plates ("11 UK YOGURT Brands You MUST AVOID")

### A — opening hook

Dense shelf-survey open: vertical UGC clip framed inside a blurred/bordered box (product-review
show styling) → handheld Sainsbury's Greek-style tub → three different UK supermarket shelf pans
(Tesco/Onken/Asda, Alpro plant-based, Arla Protein) each with visible price-tag overlays (£2.37,
£1.10, £1.99, £0.95...) → macro eating shot → static pot array on a wire rack → shallow-DOF aisle
with lens flare → lab petri dish with bacterial colonies. Very information-dense, price-tag-driven
open — no other clip in the set leads with real shelf pricing this explicitly.

### B — mid-body rank-reveal

Product-teardown format: macro nutrition-label close-up (Onken Cherry) → overhead shot of an open
tub on a napkin with presenter's finger/hand entering frame → back to label → macro texture shot of
the yogurt → presenter hand gesturing over the tub. Captions: bottom-center, white sans-serif,
dark rounded-box backing, line-by-line pop-in synced to speech — standard auto-caption style
(CapCut/YouTube default), no kinetic highlighting. Cuts every 1.5-3s. Single bright ambient
household light, visible glossy-tub glare — deliberately "DIY consumer report" rather than
cinematic.

### C — closing/summary

Slowest-paced clip in the set: a single ~10s static shot of a factory worker cling-wrapping a tray
of bulk cream/yogurt, then one hard cut to a wider processing-room shot. Embedded lower-mid title
`"packaging bulk cream yogurt"` **overlaps directly with the auto-caption line** at 0:00-0:01 — a
concrete layout bug worth avoiding. Captions carry the real payload here: exact protein-gram
numbers ("real Greek yogurt has around 10 grams... fake Greek style usually has around 4 grams")
timed phrase-by-phrase. Cool sterile blue/green industrial cast, British-accented male VO, subtle
ambient synth pad.

---

## Fast food — In Plain Bite ("12 US Fast Food Restaurants You MUST Avoid...")

### A — opening hook

Document-forensics open: a Wikipedia excerpt on "Silicon dioxide" with a heavy vignette, a bright
red underline animating across the word "sand," then a hard cut to an ingredient-list scan with the
same red-line reveal on "Silicon Dioxide," then a circular motion-graphic scale-in of seasoned beef
with the Taco Bell logo, then a split-screen (menu board / exterior sign) with an animated "NUMBER
1" banner pop. This is the most graphics-driven open in the set — the only one built entirely from
document/graphic evidence rather than product or lifestyle footage.

### B — mid-body rank-reveal

Kitchen-process footage (rare in this set): a worker lifting a fry basket, tight shot of chicken
bubbling in oil, overhead shot of a 3-piece tender combo box, wide shot of a Popeyes counter. No
on-screen text at all in this segment — VO alone carries specific operational claims ("holding
times pushed, oil changes skipped... close to 1,400 milligrams of sodium"). Slight fluorescent
green-yellow kitchen cast vs. warm food-close-up tones.

### C — closing/summary

Prep-station B-roll (lemon-juice measuring, hand-breading chicken) intercut with an official
Chick-fil-A promotional flat-lay and a BTS walkthrough shot. Bold-yellow-on-black-stroke kinetic
text pops: "NO ADDED MSG" → "ARTIFICIAL PRESERVATIVES," bottom-center, no transition animation.
All shots carry a shared artificial vignette/blur-frame border that visually unifies mismatched
source resolutions (own footage + stock + BTS clips) into one container format — a specific,
reusable technique for blending sourced clips of different provenance.

---

## Honey — Hidden Elder ("DON'T Buy These 15 FAKE Honey Brands...")

### A — opening hook

Multi-source open: real grocery-aisle honey-shelf B-roll (`YouTube: American Life` watermark,
top-right) → a 3D medical animation of a translucent torso with glowing organs, panning down
thorax to gut → cut to a seated host clip lifted from a different creator's video (`YouTube:
Reactions` watermark) → back to shelf B-roll. This is the only clip in the set that visibly stitches
in another creator's on-camera segment (with attribution) rather than only B-roll/stock — a
distinct "compilation-of-experts" technique.

### B — mid-body rank-reveal

Slowest average shot length of any B-roll-only segment (~7.5s/shot): two shots total, both stock
food photography (buttered muffins + Smucker's honey packet; overhead stacked honey-packet caddy),
both riding a slow Ken Burns push. Captions carry the specific claim ("a mix of syrup and honey
cannot be labeled 'honey,' yet many chains skirt the rule by calling it 'honey sauce'") in
2-3-word-line blocks, static pop-in, no kinetic tracking. Warm high-key commercial-stock lighting
deliberately undercutting the "sinister" script tone — a notable grade/script mismatch.

### C — closing/summary

Two shots: a static 9s vector-graphic pair of "third-party purity/potency tested" certification
seals, then a hard cut to a warm hero composite (honey jar + dipper + flowers + seal badge overlay).
Slowest pacing observed in the whole set (9s then 5s+). Same lower-third caption style as every
other Hidden Elder clip. VO explicitly calls out C3/C4 sugar-adulteration testing terminology tied
directly to the on-screen badge graphic — the clearest example in the set of "technical term → matching
icon" pairing.

---

## Cross-video synthesis (all 15 clips)

**1. Caption style is a near-universal signature, but only two videos actually use dynamic
captions.** Yogurt (Protect Our Plates) and Fast Food (In Plain Bite, C-clip only) run true
line-by-line auto-caption-style text synced to speech. Bread, Coffee, and Honey largely rely on
voiceover alone for their factual payload, using on-screen text sparingly for punch phrases
("MOLD TOXINS," "NO ADDED MSG") rather than full transcription. This contradicts a "captions
everywhere" assumption — caption density is a per-channel identity choice, not a category norm.

**2. Hard cuts are universal (100% across all 15 clips); the only differentiator is shot length
and source-mixing.** Coffee/A is the fastest (~1-1.5s/cut, kinetic-text-driven); Honey/C and
Yogurt/C are the slowest (7-10s holds on static stock/graphics). No clip used a dissolve, wipe, or
slide anywhere in this set — the one "transition effect" observed (Coffee/A's paper-tear wipe) was
a single, deliberate one-off inside an otherwise all-hard-cut video, not a recurring technique.

**3. Watermarked third-party UGC is a common, low-effort sourcing pattern.** Bread/B, Bread/C, and
Honey/A all incorporate visibly watermarked clips lifted from other creators (`@Flash Feedback`,
`@ It's Me Dawn CA`, `YouTube: Reactions`) rather than hiding the seam — attribution watermarks read
as authenticity signal, not sloppiness, in this genre. Worth a deliberate Grocery Verdict decision:
either match this (openly credit any third-party clip used) or differentiate by using only
fully-owned/cleared assets and treating that as a quality claim in the channel's own positioning.

**4. Deliberate "provenance blending" via frame borders/vignettes.** Fast Food's B/C clips and
Honey/A visibly apply a shared blur-vignette or bordered-frame treatment specifically to make
mismatched-resolution sourced clips (BTS footage, promo stock, UGC) read as one coherent package.
This is a concrete, reusable post-production technique — not just a stylistic accident — and is a
strong candidate addition to `image_treatment_policy.json`'s existing push/blur/parallax menu: a
"unify mixed-provenance sources" preset.

**5. Numeric specificity is the strongest recurring persuasion device.** Precise numbers delivered
either via VO (Coffee/C's "1,400 milligrams of sodium," Fast Food/B) or on-screen (Yogurt/C's
"10 grams vs 4 grams protein," UK shelf prices in Yogurt/A) consistently anchor claims more
concretely than generic warnings. Every comparative-judgment answer across all 15 clips
independently flagged "adopt concrete numbers/data" as a technique worth taking — this is the single
most consistent cross-video finding and should be treated as closer to doctrine than a proposal.

**6. Lighting/grade mismatch across intercut sources is tolerated, and sometimes reads as
credibility rather than a flaw.** Coffee/C, Bread/A (from the original single-clip note), and Honey/B
all mix stock-photography high-key lighting against flatter "in-house"/UGC segments without a
locked grade — confirming and extending the original single-clip observation from bread/A that
mixed lighting reads as investigative/authentic in this genre rather than a continuity error to
fix.

**7. Kinetic kill-shot text pops (not full captions) are reserved for the single strongest claim
per clip.** Coffee/A ("MOLD TOXINS," a stamped "BANNED" graphic) and Fast Food/C ("NO ADDED MSG,"
"ARTIFICIAL PRESERVATIVES") both use large, high-contrast, non-transcript text only at the exact
moment of the clip's sharpest claim — never as running commentary. This is distinct from the
dynamic-caption pattern in finding #1 and is a separate, deliberate technique: a short "punch text"
overlay, timed to one specific word in the VO, reserved for the single most damning fact in a
segment.

**8. One concrete bug worth avoiding, not adopting:** Yogurt/C overlaps an embedded title
("packaging bulk cream yogurt") directly on top of the running auto-caption line for about a
second — a legibility/clutter mistake, independently flagged by the model as unprofessional. Any
Grocery Verdict caption/title-overlay layout pass should explicitly check for this collision case.

### Proposed doctrine additions to `REFERENCE_VIDEO_FORENSICS.md` (for user review — not applied)

- Add a "punch-text overlay" pattern (finding #7) as a distinct, named technique alongside the
  existing running-caption guidance — reserved for the single sharpest claim per segment, large
  bold caps, 1-2 words, no transition, disappears on the next cut.
- Add a "provenance-blending frame treatment" preset (finding #4) to
  `image_treatment_policy.json`'s options: a shared blur-vignette/border applied uniformly across a
  sequence mixing owned, stock, and third-party UGC sources of different native resolutions.
- Soften any existing "consistent grade required" language in reviewer guidance per findings #6 and
  the original bread/A note — mixed lighting across cut sources is a demonstrated, repeated pattern
  in this competitive set, not an outlier.
- Add an explicit caption/title-collision check (finding #8) to whatever layout QA step reviews
  on-screen text placement.
- Elevate "cite a precise number wherever the script has one" (finding #5) from a nice-to-have to a
  scripting requirement given how consistently it recurred as the top adopt-worthy technique across
  independent model judgments on 15 separate clips.

## Redundancy flags

None identified. Nothing in this set suggests an existing gate or review step in the pipeline is
now redundant — the findings above are additive material for `REFERENCE_VIDEO_FORENSICS.md`, not a
case for removing any existing check.
