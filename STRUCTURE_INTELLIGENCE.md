# STRUCTURE_INTELLIGENCE — deriving structure instead of templating it

Status: **steps 1–2 produce output that nothing consumes; 3–5 outstanding.** Written 2026-08-06,
status corrected 2026-08-07 (`build/audit/DOCTRINE_CONFLICTS.md` §D).

The earlier header said "steps 1–2 built," which overstates it. Verified:

| Artifact | Producer | Consumers |
|---|---|---|
| `build/intelligence/script_shape.json` | `measure_script_shape.mjs` | `plan_structure.mjs`, `lib/claims_schema.mjs`, `lib/gate_integrity.mjs` |
| `build/intelligence/structure_plan.json` | `plan_structure.mjs` | **none** — only `reset_episode.mjs`, which deletes it |

Nothing on the active storyboard path reads `structure_plan.json`. Step 2 is a dead-end
producer: it writes a file whose only other reference is its own deletion, so it currently has
no effect on any rendered output. Wiring the storyboard to consume it is Phase 4.5 of the
remediation programme.

**`production/FORMAT_DNA.json` therefore remains the operating specification** — it is the model
actually consumed, and `BRIEF.md` and `CAPABILITIES_FOR_CLAUDE.md` correctly name it as such.
This document supersedes it only once step 2's output is genuinely wired, not before. Do not
treat the two as already swapped.

## The problem, stated precisely

`FORMAT_DNA.json` does not describe a format. It prescribes one:

| Section | Position today |
|---|---|
| cold-open | 0–15s |
| authority-stakes-promise | 15–45s |
| avoid-countdown | 2.5%–75% |
| re-hook-one | **38–43%** |
| re-hook-two | **72–78%** |
| safe-picks | 75–95% |
| rule-and-cta | 95–100% |

Every episode gets its turning points at the same fractions of runtime, no matter what the story
does. A script whose genuine reversal lands at 55% either gets a manufactured re-hook at 40% that
the narration does not support, or gets its real reversal buried under a section boundary that
belongs somewhere else. `build/config/storyboard_intelligence.json`'s `shotRangesSec` compounds it:
its keys (`rank-reveal`, `product-proof`, `safe-pick`) are listicle-shaped and applied globally, so
a documentary script is timed against narrative functions it does not contain.

The per-niche `build/style_profiles/*.json` do carry real structural intent, but as prose arrays
(`documentary.json`: `["cold open at the crisis point", "rewind to origins", ...]`) that nothing
consumes with timing. The intent exists and is unreachable.

**The goal is not to remove structure.** It is to make structure a *derived* result with a stated
reason, rather than a constant. A channel keeps a consistent look and voice; two episodes of that
channel should not have identical skeletons unless their stories genuinely have the same shape.

## Three layers

### 1. Evidence layer — what actually works for THIS niche and audience

Written to `build/intelligence/niche_evidence.json`. Built from measurement, never from an
assumption about what "listicles do".

| Input | Source | Yields |
|---|---|---|
| Outlier videos for the niche/audience | vidIQ / Nexlev outlier search, `youtube_channel_outliers` | the sample set — videos that genuinely over-performed their channel baseline |
| Measured cadence of those outliers | `analyze_reference_videos.mjs`, `study_competitor.mjs` | cuts/min, hook length, time-to-first-payoff, transition mix, section boundaries |
| Own-channel retention | `get_my_audience_retention`, `get_my_top_videos` | the only *causal* signal available — where real viewers actually left |
| Comment pain points | `youtube_video_comments` over the outlier set and our own | recurring complaints mapped to parameters |

**Distributions, not numbers.** Every measurement lands as p25/p50/p75, because the useful output
is "what range does this audience tolerate", not "what did one good video do". A planner that
targets a median is a planner that produces the median video.

**Minimum sample.** Below N=8 outliers the distribution is not trustworthy and the layer must say
so rather than emit a confident number. With a thin sample the planner falls back to the style
profile's envelope and records `evidenceConfidence: "low"` on every decision it made — which then
appears in the run summary rather than silently passing as measured.

**Honest limits, recorded in the artifact itself:**
- Outlier cadence is *correlational*. A high-performing video's cut rate did not necessarily cause
  its performance. The evidence layer constrains the plausible range; it does not prove a mechanism.
- Comments are self-selected and negative-biased. They are good at locating a pain point and bad at
  sizing it. A complaint that recurs across many videos in the niche is a signal; one angry comment
  is not.
- Own-channel retention is the only causal input and only exists once we have published.

### 2. Script-shape layer — where THIS story actually turns

Written to `build/intelligence/script_shape.json`, measured from the script package, not assumed:

- **Narrative units** — the natural sections, from beat grouping rather than a fixed count.
- **Turn candidates** — positions where the story genuinely changes direction: a claim that
  contradicts a prior claim, a question posed earlier being answered, a sentiment inversion, the
  densest cluster of cited `claims`. These come out of `SCRIPT_RESEARCH_CONTRACT.md`'s typed
  `claims` block, which is exactly why that block was worth building.
- **Information density** — cited claims per 30s, per section. Dense sections need more visual
  support and slower cuts; thin sections need either compression or a reason to exist.
- **Payoff position** — where the promise made in the opening is actually delivered.

### 3. Reconciliation — fit the script into the envelope, don't overwrite it

`build/intelligence/structure_plan.json`, produced by a new `plan_structure.mjs`:

1. Take the script's own turn candidates as the *proposal*.
2. Take the evidence layer's p25–p75 as the *tolerated envelope*.
3. A proposed turn inside the envelope is accepted **as proposed** — not snapped to the median.
4. A proposed turn outside the envelope is accepted anyway if the script's reason is strong, and
   flagged with the deviation and its size. Being unusual is not being wrong.
5. An envelope position with **no** script turn near it is reported as a *script* note — "the niche
   sustains a re-hook around 40% and this script offers nothing there" — never as licence to
   manufacture one. A re-hook with no narrative event behind it is the templated filler this whole
   document exists to remove.
6. Every emitted position carries `because`: the script evidence, the distribution it sat in, and
   the sample size behind that distribution.

`FORMAT_DNA.json` is rewritten from positions to **constraints**: absolute floors and ceilings that
protect the format (a cold open cannot be 90 seconds), with everything between them derived.

## Pain-point feedback

`build/intelligence/pain_signals.json`, refreshed per episode from comment mining over our own
published videos and the niche's outliers. Each recurring complaint maps to a parameter, not a mood:

| Recurring signal | Parameter moved |
|---|---|
| "too slow", "get to the point" | time-to-first-payoff toward p25; cuts/min toward p75 |
| "too fast", "couldn't read that" | `readHold` floor up; `maximumWordsPerCard` down |
| "music too loud" | ducking depth in `music_scoring_policy.json` |
| "stop repeating yourself" | `callbackReuseMax` down; recap length down |
| "where's the source" | on-screen citation share up |

A signal moves a parameter only after it recurs across **multiple** videos, and every move is
recorded with the comment evidence that caused it. One complaint is noise; a pattern is data.

## What this does NOT do

- It does not copy competitors. The evidence layer establishes what the audience *tolerates* — the
  planner is free to sit anywhere in that range, including deliberately at an edge.
- It does not fabricate structure. A script with four natural sections gets four.
- It does not treat a number as a target. Envelopes constrain; the script decides.

## Build order

1. ~~`plan_structure.mjs` + the reconciliation schema, running against the style-profile envelope
   only. No new data sources. This alone removes the hardcoded fractions.~~
   **BUILT** — `build/tools/plan_structure.mjs`, `build/tools/lib/structure_envelope.mjs`.
2. ~~Script-shape measurement from the typed `claims` block.~~
   **BUILT** — `build/tools/lib/script_shape.mjs`, `build/tools/measure_script_shape.mjs`
   (`npm run script:shape -- EPxxx`). See "Signal classes" below.
3. Evidence layer from outlier + reference-video measurement, with the N=8 confidence floor.
4. Pain-point mining and the parameter map.
5. `FORMAT_DNA.json` rewritten from positions to constraints, and
   `storyboard_intelligence.json`'s `shotRangesSec` moved per-profile.

Step 1 is worth doing before any of the data work: it is where the templating actually lives.

## Signal classes — measurement vs. heuristic

Every turn signal `script_shape.mjs` emits carries a `method`, and the two are never averaged into
an undifferentiated "confidence":

| `method` | Derived from | Weight | Examples |
|---|---|---|---|
| `structured` | the typed `claims` block | 2 | a stat contradicting an earlier stat on the same label; a cited-claim density spike ≥1 SD above the episode's own mean |
| `lexical` | narration prose | 1 | reversal markers; an open question; that question being answered later; sentiment inversion |

A contradiction in the cited data is better evidence of a turn than the word "but", and the weights
say so. `structuredTurnShare` is carried onto the plan, so a structure derived entirely from prose
keyword matching is visible as such instead of reading like measurement.

**Uncited claims are excluded from turn weighting.** `SCRIPT_RESEARCH_CONTRACT.md` rejects them
outright; letting one contribute weight here would let an unsourced assertion move the episode's
structure — the exact route the contract forbids. They are reported, not counted.

**Density is judged against the episode's own distribution, not a fixed count.** A flat "≥3 claims
is a cluster" rule marks every beat of a dense episode and none of a sparse one, which makes the
threshold, rather than the script, decide where the turns are.

### Two diagnoses the artifact reports rather than papering over

- `unitsCollapsed` — every beat fell into one narrative unit because no turn reached weight 2. This
  is what a script with no authored `claims` block looks like: real, but entirely lexical.
- `payoffSearch` — when no beat clears the term-overlap floor against the opening, the closest
  candidate and its score are recorded. "Not located" and "0.14, just under the line" are different
  findings, and the floor is not lowered to manufacture a hit.

Measured against the paused EP001 beats (16 beats, 754s, no `claims` authored): 8 turn candidates,
all lexical, `structuredTurnShare` 0, units collapsed to 1, payoff not located (best 0.099). That is
the correct reading of a script written before the contract existed, and it is exactly the signal
that authoring `claims` is what upgrades this from heuristic to evidence.
