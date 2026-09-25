# Script and research contract

The active production agent owns the final validated script package. It must make
the episode sourceable **and drawable** before storyboarding begins, identically in
Claude and Codex, for every channel on this pipeline.

## Why this contract changed (2026-08-06)

The previous version already asked for dates, locations, "geography/map", and
"scale, comparison". `beats.json` had nowhere to put any of it: every typed entity
collapsed into `visualAnchors`, a flat array of search phrases
(`["Apollo 11 mission report", "NASA launch archive photograph"]`). The information was
specified and then discarded by the schema.

Two measured consequences:

- **Scenes could not be drawn.** `lib/scene_router.mjs` scores 16 designed scene kinds
  against a beat's bound data. On the first full episode, `stat-reveal`,
  `comparison-bars` and `share-donut` all sat at **0.00 data completeness** — not
  because the facts were absent from the script, but because no field held them in a
  machine-readable form. 3 of 31 designed beats could route to a real scene; the other
  28 fell to a text card.
- **Queries matched keywords, not meaning.** Untyped anchors give the media search no
  way to tell an organization from an object from a place, so a query for a brand and a
  query for a shelf are built the same way.

Both are the same root cause, and one schema fixes both.

## Per-beat deliverables

For each narration beat, provide:

- `beat_id`, chapter, approximate spoken duration, and narration text. **The beat id is an opaque
  identifier.** It is not storage for rank, order or list membership, and no downstream tool may read
  semantics out of how it is spelled.
- **Structural item metadata, on every beat that belongs to a ranked item** (added 2026-08-09,
  Phase 3.0). A ranked list's ordering is fixed the moment the ordered beats are authored, so it is
  declared here rather than reconstructed downstream:
  - `role: "item"` (or a role the channel uses for an item's continuation beats, e.g. `"item-detail"`).
  - `itemGroup` — the ranked LIST this item belongs to, a free string named by the episode
    (`"countdown"`, `"best-options"`, …). Required because two lists may each restart at rank 1.
  - `displayRank` — the positive integer shown on screen for this item **within its group**. An
    item's continuation beats repeat their item's `itemGroup` + `displayRank`, and an item's beats
    must be consecutive in script order.

  This is structural, not creative: the storyboard groups items into chapters creatively but may
  never re-decide an item's identity or rank. It is also **not** the renderer's legacy `ITEMS[].n` —
  that number is a compatibility encoding derived downstream by
  `build/tools/lib/item_structure.mjs`, and the script must never carry it. A beat declaring
  `role: "item"` without these fields is a hard failure; so is an episode in which no beat declares
  them at all.
- Claim type: verified fact, attributed interpretation, quotation, reconstruction, or transition.
- Claim sources: primary URLs/records where possible, publication/title, access date, and confidence.
- **`anchors` — typed, not flattened.** Keys: `orgs`, `people`, `places`, `dates`,
  `objects`, `documents`, `actions`. `visualAnchors` and `queryFamilies` remain for
  search-phrase authoring; `anchors` is what the system reasons over.
- Query families rather than one brittle query: exact entity/event, broader context,
  object/action, location/date, archival synonyms, and language variants when useful.
- Desired media function: evidence, action b-roll, geography/map, atmosphere,
  explanation, identity, scale, comparison, or emotional consequence.
- Rights expectation: public domain/open archive first for historical evidence; stock
  for generic contemporary actions; generation last.
- Pronunciations for names, places, acronyms, foreign phrases, and archival quotations.
- Editorial risk: disputed fact, graphic imagery, reenactment risk, anachronism risk,
  or missing primary evidence.

## Spoken words and non-spoken annotations

`narration.txt` and every `beats[].narration` value are spoken dialogue. Write every
number, ordinal, time, fraction, range, currency, measurement, abbreviation, and symbol
as the words the narrator should say. S06 rejects digits, currency/percent/degree
symbols, ampersands, slashes, tildes, plus/minus signs, numeric ranges, configured
abbreviations, and ambiguous Roman numerals in names. Its diagnostic includes the source
line and a deterministic wording suggestion; it never rewrites the script. The TTS
entrypoint applies the same check to all text it sends, including dialogue input.

Use the existing beat shape to separate speech from visual intent: `narration` is the
only spoken field. `visualAnchors`, `queryFamilies`, `anchors`, `claims`, and optional
`visualIntent` or `onScreenText` fields are non-spoken production data and may retain
notation intended for a graphic. In `script.md`, unlabelled prose is spoken; put a
non-spoken line under an explicit `VISUAL:`, `VISUAL INTENT:`, or `ON-SCREEN:` label.
Keep those annotations out of `narration.txt` and `beats[].narration`. A `VISUAL:` or
`ON-SCREEN:` line in a file passed directly to TTS is spoken input and is checked like
every other line.

The converter is suggestion-only: authors review and edit the words themselves. It
supports `en-US` and `en-GB` number wording. For a name that AI33 pronounces incorrectly,
create a channel-specific AI33 v3 dictionary with its `from`/`to` rules and configure
that channel's `narration_profile.json` `pronunciationDictionaryId`; the narration text
stays unchanged.

The default abbreviation list can be extended per channel with
`spokenTextAbbreviations: [{"abbreviation":"HQ.","expansion":"headquarters"}]` in
`channel_profile.json` for S06 and `narration_profile.json` for TTS. An explicit list may
also be passed to `validateSpokenText` or `validateScriptPackage` by local callers.

## `claims` — structured facts the system can draw

Optional per beat. When a beat asserts something with structure, record it here as data
so a designed scene can render it instead of a text card. Every claim carries a
`sourceId` resolving into `sources.json`.

**An uncited structured claim is invalid and must be rejected**, exactly as an uncited
number on screen is. This block must never become a route around `audit_crossref.mjs`.

| field | shape | feeds |
|---|---|---|
| `stat` | `{value, unit, label, sourceId}` | `stat-reveal` |
| `series` | `[{label, value, sourceId}]`, 2–8 | `comparison-bars` |
| `parts` + `partsSumToWhole` | `[{label, value, sourceId}]`, 2–6 | `share-donut` |
| `datedEvents` | `[{date, label, sourceId}]`, 3–8 | `timeline` |
| `processSteps` | `[string]`, 3–6 | `process-steps` |
| `processChain` | `[string]`, 3–7 | `supply-chain-flow` |
| `place` / `from` / `to` / `geoPoints` | place names, resolved at plan time | `map-locator`, `map-route`, `globe-orbit` |
| `regionalData` | `[{region, value, sourceId}]`, 3+ | `map-choropleth` |
| `quote` + `attribution` | strings + `sourceId` | `quote-card` |
| `brands` | `[string]`, 3–12 | `logo-grid` |
| `labelRegion` + `callout` | `{x,y,w,h}` + string | `label-callout` |

Omit a field rather than approximating it. A partially-bound kind is correctly
ineligible and the beat records a coverage deficit; a fabricated value renders a scene
that looks authoritative and is wrong.

## `audioMoments` — audio the script plans for, not audio bolted on

Optional per beat. Declares a point where a real recording would land harder than
describing it: an archival advertisement, an interview grab, a newsreel line.

```
{ "kind": "archival-ad" | "interview" | "newsreel" | "ambient",
  "intent": "why this lands here",
  "reserveSec": 4.0,
  "mustHear": "what must be audible for the moment to work",
  "sourceHint": "where it likely exists",
  "required": false }
```

**This must be authored at script time, not retrofitted.** A four-second archival grab
needs a four-second hole in the narration. Written afterwards, the VO either talks over
the recording (wasting it) or leaves a gap it was never shaped for (reading as a
mistake).

Rules:

- Narration must remain coherent when a reservation goes **unfilled** — sourcing may
  find nothing that verifies. An unfilled reservation closes and the narration bridges
  it. `required: true` is only for a beat that cannot work without the recording, and
  it blocks the episode if unfilled.
- A filled reservation is verified before use: the clip's own audio is transcribed
  (`transcribe_aai.mjs`) and matched against `mustHear` semantically, and the clip
  clears the same independent-review floor as any other media. Relevance is proven, not
  assumed.
- Rights follow the audio, not the video. Public-domain archives first.

## Editorial integrity: sound that implies events

Ambience inherent to the depicted scene (machinery, crowd, traffic, room tone) is
ordinary coverage.

An **event sound** — gunshot, explosion, scream, impact — may only be used when the
event is established in that beat's narration or a cited source. Laying an event sound
under footage where the event did not occur fabricates evidence. This is checkable
against `claims` and `sourceIds`, and is enforced rather than left to per-episode
judgement.

## The script must not

- Use vague filler that cannot be visualized or verified.
- Present generated imagery or synthetic dialogue as authentic archival evidence.
- Invent quotations, dates, ranks, locations, or causal claims.
- Force the storyboard to use the same visual repeatedly because the prose lacks distinct anchors.
- Record a structured claim without a resolving `sourceId`.

## Minimum deliverables per episode

- `scripts/EPxxx/script.md`
- `scripts/EPxxx/beats.json`
- `scripts/EPxxx/sources.json`
- `scripts/EPxxx/pronunciations.json`
- `metadata/EPxxx/youtube.md`

Storyboarding is blocked until these files agree on beat IDs and all factual narration
has source coverage.

## Backward compatibility

`anchors`, `claims` and `audioMoments` are additive. An episode authored under the
previous contract still validates and still renders — it simply binds fewer scene kinds
and reserves no audio moments, and the resulting coverage deficits are recorded rather
than hidden.
