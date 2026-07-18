# Grocery Verdict — start here

Claude and Codex use the same EP-numbered commands, gates, evidence, and resume
state. No agent-specific production branch exists.

## New episode

1. Read `AGENTS.md`, `PRODUCTION_MASTER.md`, `PIPELINE_STATE.md`, then
   `build/STAGE_STATUS.md` when present.
2. Put the final narration MP3 and final, placeholder-free script anywhere
   accessible to this machine.
3. Stage both inputs:

   `npm.cmd run prepare:episode -- EP001 --audio "C:\path\voice.mp3" --script "C:\path\script.md"`

4. In the user's interactive terminal, declare the selected mode. For the shared
   Claude/Codex path:

   `$env:PRODUCTION_AGENT='user'; npm.cmd run mode -- claude+codex --episode EP001`

5. Run `npm.cmd run preflight`, then continue the media-first pipeline from its
   next recorded stage. Every meaningful stage writes durable state.
6. The user launches the final mechanical assembly only through:

   `npm.cmd run run:episode -- EP001`

## Simple interface, strict internals

The user supplies two files. The agent handles AssemblyAI transcription, script
package completion, evidence-first media planning, owned-library and provider
search, independent visual review, storyboard revision and lock, HyperFrames
authoring, audits, and delivery preparation. Ordinary review stages are
autonomous; credentials, first mode declaration, final assembly, and two-phase
acceptance/reset remain intentional user boundaries.

Never put credentials in Markdown, prompts, manifests, or committed JSON.
