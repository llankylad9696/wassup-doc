# Claude episode script package template

Copy this folder to `scripts/EP001/`. Claude or Codex must provide `script.md`,
plain `narration.txt`, `beats.json`, `sources.json`, and `pronunciations.json`.
Run `npm.cmd run script:validate -- EP001` before media planning. The validator blocks
placeholders, unsourced beats, vague visual anchors, thin query families, duplicate
IDs, missing pronunciation structure, and non-spoken notation in spoken text.

## Spoken and visual text

- `narration.txt` is spoken words only. Each `beats[].narration` value is also spoken
  words only. Spell out numbers, ordinals, times, ranges, measurements, currency, and
  symbols as the narrator should say them.
- In `script.md`, unlabelled prose is spoken. Mark a non-spoken line with `VISUAL:`,
  `VISUAL INTENT:`, or `ON-SCREEN:`. These labels and their lines are exempt from the
  S06 spoken-text check. Do not copy them into `narration.txt` or `beats[].narration`.
- In `beats.json`, `narration` is spoken; visual metadata such as `visualAnchors`,
  `queryFamilies`, `anchors`, `claims`, and optional `visualIntent` or `onScreenText`
  is non-spoken. Keep on-screen wording in `onScreenText` rather than narration.
- S06 reports the file and line plus a deterministic wording suggestion. Review the
  suggestion and edit the source; the engine does not convert or rewrite it for you.
- Extend the channel's default abbreviation list with
  `spokenTextAbbreviations: [{"abbreviation":"HQ.","expansion":"headquarters"}]` in
  `channel_profile.json` for S06 and `narration_profile.json` for TTS.

Example beat using the existing shape (with `source_bridge_history` in `sources.json`):

```json
{
  "id": "bridge_opening",
  "narration": "The bridge opened to the public in nineteen thirty-one.",
  "approxDurationSec": 8,
  "visualAnchors": ["bridge span", "opening-day photograph"],
  "queryFamilies": ["bridge history", "opening-day photograph"],
  "sourceIds": ["source_bridge_history"],
  "onScreenText": ["1931"]
}
```

Use the channel's `narration_profile.json` `pronunciationDictionaryId` for its AI33
pronunciation dictionary. A channel-specific dictionary can correct a name's spoken
form without changing the narration text.
