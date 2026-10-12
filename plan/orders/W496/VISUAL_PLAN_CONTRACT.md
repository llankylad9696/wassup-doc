# W496 VisualPlanV1 - shared contract for intelligent media selection (user decision 2026-10-12)

Decision: plan/ONE_SHOT_BUILD/DECISIONS.md "Intelligent media selection before EP001". Director: Opus. This file is the
frozen interface between the four work packages; do not change it inside a lane.

## Producer: P03 (WP1, director) - every VisualRequirementV1 row gains `visualPlan`

```
visualPlan: {
  schemaVersion: "VisualPlanV1",
  visualRole: "evidence"|"establishing"|"location"|"process"|"person"|"object"|"archival"|"document"|"map"|"data"|"metaphor"|"texture",
  idealShot: string (<= 200 chars, what the frame should show, concrete and visual),
  subject: string|null, place: string|null,
  era: {label: string, fromYear: integer, toYear: integer}|null,   // the SHOT's era (story state), not the beat's
  mustShow: string[] (<= 5 short visual facts, e.g. "construction workers on a dam site"),
  mustAvoid: string[] (<= 5, e.g. "office workers", "modern machinery", "people in suits"),
  queries: {literal: string|null, location: string|null, action: string|null, era: string|null, generic: string|null},
  planHash: "sha256:<64 hex>"          // sha256 of the canonical plan without planHash
}
```
A row may lack `visualPlan` (older runs, fixtures). Consumers MUST fall back to the existing `context` and never throw on
absence.

## Consumer: P05 visual judge (WP3, lane W497)
Adds to each candidate check a visual assessment from the vision route that SEES the candidate (thumbnail image, or
keyframes for video) against `visualPlan` (fallback: context + purpose):
```
visualAssessment: {
  schemaVersion: "VisualAssessmentV1",
  verdict: "MATCH"|"PARTIAL"|"MISMATCH"|"UNVIEWABLE",
  score: integer 0-100,
  caption: string (<= 160 chars, what the media actually shows),
  shotScale: "wide"|"medium"|"close"|"detail"|null,
  violated: string[]   // which mustAvoid / era / place / subject constraints the media violates
  imageSha256: "<64 hex>", model: string, requestId: string|null
}
```
`MISMATCH` with any `violated` entry is a hard rejection of that (candidate, requirement) pair. `UNVIEWABLE` falls back
to the existing text relevance (never blocks the pair by itself).

## Consumer: P07 allocation (WP4, lane W498)
Each allocation option carries `candidateSummary: {caption, visualScore, visualVerdict, shotScale, mediaType,
durationMs, providerId}` (nulls when absent) and each opportunity sent to the allocator carries `visualPlan.visualRole`
and `visualPlan.idealShot`. The allocator prompt tells Opus to pick by what the media shows for the shot's role.

## Consumer: query builders (WP2, director)
`visualPlan.queries` become provider-family variants (archival: literal, location, era; stock: generic, location,
action) under the existing anchor/exclusion rules.
