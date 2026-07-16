# START HERE

1. Read `AGENTS.md` and its ordered document list.
2. Run `npm run credentials:status`. Add or refresh values through `npm run credentials`, `npm run credentials:wikimedia`, or `npm run credentials:archives`; hidden input is saved only in this project's ignored `.env`.
3. Select and lock the channel narration voice once with `npm run voices`, then update `build/config/narration_profile.json`.
4. In PowerShell set `$env:PRODUCTION_AGENT="user"`, then run `npm run mode -- claude+codex --episode DOC001` for the first episode, or choose another mode.
5. Run `npm run preflight`.
6. Claude creates the sourced script package in `scripts/DOC001/` and metadata in `metadata/DOC001/`.
7. Build the media plan, run all relevant provider candidates, visually review, apply selections, repeat until complete, and lock the storyboard.
8. Validate the adaptive music plan, generate/retrieve alternatives, compare-listen, apply reviewed selections, author the HyperFrames chapters, audit, and hand the final run command to the user.

Never place a secret in a Markdown file, prompt, manifest, or committed JSON.
