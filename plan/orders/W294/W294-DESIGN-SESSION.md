Kind: design
Worker: gpt-6-astra
Title: W294 decision spec from the real code (no implementation)

Two spec rounds for W294 (NarrationAlignmentV1 word-level adapter from the retained S05 transcript) failed because the spec
named integration points that do not exist. Read the actual code in this worktree (start with build/tools/transcribe_aai.mjs,
the S05/S06 stage wiring in production/EXECUTION_MAP.json and build/tools/autopilot*.mjs, scripts/EP001 inputs, and the
schema build/schemas/NarrationAlignmentV1.schema.json if present) and decide everything:
- where the adapter runs and what it reads (audio.json words, script chapters/beats),
- the exact policy for binding script chapters/beats to transcript words when the text differs (normalisation, alignment
  algorithm, tolerance, failure -> typed error),
- files, functions, schema fields, tests and acceptance.
Context: plan/orders/W294/W294-DESIGN.astra.md (previous spec + amendments) and the Luna reports in plan/orders/W294/.
Word-level timing is the pacing truth (no phonemes). Production uses only Opus 5.5 + Luna.
Write the complete new spec to plan/orders/W294/W294-DESIGN.v2.astra.md in this worktree with sections Decisions, Files,
Steps, Tests, Acceptance, Out of scope. Do NOT implement code. End the report with `W294-READY-TO-SHIP: yes|no`.
