# Claude episode script package template

Copy this folder to `scripts/EP001/`. Claude or Codex must provide `script.md`,
plain `narration.txt`, `beats.json`, `sources.json`, and `pronunciations.json`.
Run `npm.cmd run script:validate -- EP001` before media planning. The validator blocks
placeholders, unsourced beats, vague visual anchors, thin query families, duplicate
IDs, and missing pronunciation structure.
