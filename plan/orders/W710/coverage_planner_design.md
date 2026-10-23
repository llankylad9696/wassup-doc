# W710 - Editorial Coverage Planner (design, 2026-10-23)

Status: DESIGN for user review. Nothing here is built. Inputs: the user's outside-agent review (2026-10-23, "a script beat is
not necessarily a visual shot"), its hold/cut answer, and measured EP001 P05 data (run a7bacbf7, 379 requirements).

## 1. Problem (measured)

- P05 checks every requirement as its own retrieval problem: 1,790 pair checks, 35 requirements met. P06 then gates per
  requirement and blocked EP001 (real share 0.38 < 0.55, designed 0.62 > 0.40) although many beats sit inside sections that
  already have usable footage nearby.
- 53 requirements are graphics by plan (visualRole data 36, map 17). They took 244 checks (14%) for 10 eligible: P05 searched
  for literal footage of a chart. 17 document beats took 79 checks for 1 eligible.
- P07 cannot hold one shot across neighbouring beats: storyboard variety rule (1) treats the same candidate+treatment+move on
  adjacent units as a violation, and P06 counts each beat without its own asset as a gap.

## 2. Principles (from the review; adopted)

1. Narration is the factual backbone; the storyboard is a flexible visual timeline; accepted media is a pool of opportunities.
2. Exact match only where facts demand it (mandatory anchors: a named person, document, event, place being introduced).
   Context footage may cover several beats when it stays truthful and relevant.
3. Hard constraints never relax: identity, place, chronology (record-date era gate), rights, fair-use and YouTube caps.
   Timing and pacing are soft preferences.
4. Information that footage cannot carry (figures, comparisons, legislation, routes) is a designed layer, usually over
   contextual footage, not instead of it.
5. Never cut only because a beat boundary arrived. Cut when required (anchor, misleading, clip ends), recommended (new idea,
   exhausted shot, better replacement) or optional (hold acceptable).

## 3. What already exists and is kept

P03 visual plans (role, ideal shot, era, mustShow/mustAvoid); P04 demand + typed sourcing tiers; P05 per-pair judge
(IDEAL/SUBSTITUTE/GENERIC/REJECT, claim levels), shared pairs across requirements, record-era gate, rights checks; P06
recovery ladder and mix gate; P07 allocation, overlays, variety caps, mix repair; P10 caps. The planner changes what these are
asked to do, not how they judge a pair.

## 4. Changes, in build order

### A. Section model (P03 output, additive)
- Group consecutive requirements into sections (same chapter, shared subject/place/era, break at a new mandatory anchor).
  Fields: sectionId, subjects, places, era, mandatoryAnchors[] (requirementIds whose plan role is person/document/evidence or
  whose narration introduces a named entity for the first time), contextOk (roles archival/process/location/establishing/texture).
- Each requirement gets `coverage: "anchor" | "context" | "designed+context"`:
  - anchor: needs its own exact media (unchanged behaviour).
  - context: may be covered by any accepted shot of its section that passes the pair judge at GENERIC or better for this
    requirement's mustAvoid/era/place (no new judging when the pair is already checked).
  - designed+context: visualRole data/map (and figures named in the beat). The information is a designed treatment fed by
    data values; the background is context footage from the section. P05 does NOT search literal footage of the graphic.

### B. Section-level sourcing (P04/P05)
- P04 adds section queries (subject + place + era) alongside beat queries; the frontier is per section, so one good clip is a
  candidate for every context requirement in it (extends today's shared pairs).
- P05 judges a candidate once per section against the section's strictest context constraints, then reuses that verdict for
  each context requirement (one Haiku/Gemini call, not one per beat). Anchors keep per-requirement judging.
- designed+context requirements consume zero P05 literal checks (saves ~14% of EP001's budget).

### C. Coverage gate (P06), replaces per-beat counting
- Coverage = share of narration time with an admissible treatment: anchors covered by their own media; context spans covered
  by any section shot; designed+context covered when its data values exist and its section has background footage (or a
  designed scene if none). Mix targets (real share, designed ceiling) are computed on time, as P07 already does.
- Gaps are reported as narration spans, not requirement ids, and feed targeted recovery (agent item 5: gap-driven refinement).

### D. Editorial allocation pass (P07)
- Input: section pools, narration word timings, anchors, caps. Output: shots with start/end on word boundaries or motion cues.
- Hold-or-cut policy (agent answer, as configuration, tuned later):

  | media | preferred hold | extend while |
  |---|---|---|
  | active archival footage | 4-8 s | useful action continues |
  | static archival photo (still-motion) | 3-6 s | detail, narration focus, camera move |
  | establishing wide | 4-8 s | scale/atmosphere/developing action |
  | detail insert | 1.5-4 s | detail needs inspection |
  | map, chart, document | 5-12 s | reading/animation time |

  Required cut: mandatory anchor starts, current shot would mislead (era/place/subject), usable clip ends, cap reached.
  Recommended cut: new idea in narration, shot exhausted (no new action, still past its hold), better replacement exists.
  Optional: everything else - hold. Score = relevance + new information + continuity - unnecessary cuts - repetition -
  over-holds; hard constraints filter before scoring.
- Variety rule (1) changes: the same shot continuing across a beat boundary is a hold, not a repeat; a repeat is the same
  source window shown again after a cut.

### E. Measures (replace "beats filled")
Visual coverage %, mandatory-anchor coverage, editorial relevance (judge grade over the span), visual variety, historical
integrity (era/place violations = 0), graphic fulfilment, unresolved gap seconds. Reported per stage and in the episode report.

### F. Validation
Render two or three EP001 sections with alternative hold settings; a reviewer watches with narration and flags premature cuts,
over-holds, misleading visuals and unsupported new subjects (the agent's test). Unit tests for each gate above.

## 5. Risks and guards
- Holding context footage over a factual claim it does not show: limited to coverage "context"; anchors always cut to their
  own media; record-era and place checks run on the whole span.
- Larger change to P06/P07 identities: one cold rerun of P06-P07; P03-P05 reuse unaffected except new section fields (P03
  reruns once, cheap).
- Budget: A-C first (biggest effect on the EP001 block), D next, E/F alongside.

## 6. Open questions for the user
1. Approve building A-C before EP001 continues past P06 (recommended), with D following?
2. Hold settings: start from the table above and tune after the section renders?
