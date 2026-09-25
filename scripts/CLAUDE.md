# Episode script package

SCRIPT_RESEARCH_CONTRACT.md is the binding contract for script and evidence authoring.

## Rules

1. Use the narration and language selected by the approved channel profile.
2. Every section must expose sourceable material: named entities, dates, places, documents, objects, actions, and visual opportunities. Do not leave coverage to be invented downstream.
3. Unsupported claims cannot enter narration. Bind them to attributable sources or remove them.
4. Every on-screen statistic must trace back to the validated script package or transcript.
5. Include pronunciation notes for names and non-obvious terms where needed.
6. No placeholder text. validate_script_package.mjs rejects TBD, TODO, and placeholder markers.

## Files

script.md, narration.txt, beats.json, sources.json, and pronunciations.json are episode-scoped. Keep them consistent; the media plan is derived from the validated beat package.