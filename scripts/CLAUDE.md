# scripts/<EP>/ — the episode script and its evidence

Claude owns this editorially. `SCRIPT_RESEARCH_CONTRACT.md` is the binding contract — read it before
writing or revising.

## Rules

1. **Narration audio is user-supplied.** There is no TTS route on this channel. Write text; never plan or
   generate voice audio.
2. **Every section must expose sourceable material** — named entities, dates, places, documents, objects,
   archival actions, map opportunities. A paragraph the storyboard stage cannot film is a defect, not a
   style choice. Do not leave coverage to be invented downstream.
3. **Unsupported claims stay marked and cannot enter narration.** Source it (USDA / openFDA via
   `research_grocery_evidence.mjs`, or web research) or cut it. Never soften an unsourced number into
   vague phrasing — that hides the problem instead of fixing it.
4. Every on-screen statistic must trace back to this script or the transcript; `audit_crossref.mjs`
   enforces it.
5. Include pronunciation notes for brand names and non-obvious terms.
6. No placeholder text. `validate_script_package.mjs` rejects `TBD`, `TODO`, `[placeholder]`, `<...>`.

## Files

`script.md`, `narration.txt`, plus `beats.json` / `sources.json` / `pronunciations.json` produced by the
script-and-evidence stage. Keep them consistent — the beats file is what the media plan is derived from.
