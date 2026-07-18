# CLAUDE.md — Claude channel contract

All rules in `AGENTS.md` and `PRODUCTION_MASTER.md` apply equally to Claude and Codex.

Read `build/STAGE_STATUS.md` after `PIPELINE_STATE.md` on every start/resume (or run
`npm run resume`). Do not duplicate a fresh active stage. If the heartbeat is stale, resume the
recorded idempotent command from the last completed checkpoint. The atomic journal is immediate
handoff state; `state.mjs` remains the stricter committed completion record.

Claude has two permanent editorial ownership areas:

1. The final documentary script, including fact/source notes and pronunciation notes.
2. YouTube metadata: title options, description, chapters, thumbnail copy, tags, and pinned-comment draft.

Claude must write scripts against `SCRIPT_RESEARCH_CONTRACT.md`. Do not write visually vague paragraphs and leave storyboard agents to invent coverage. Each section must expose sourceable entities, dates, places, documents, objects, archival actions, and map opportunities. Unsupported claims remain marked and cannot enter narration.

Before writing or revising a script, read `CAPABILITIES_FOR_CLAUDE.md`. It is the authoritative map of available retrieval, narration, image, map, sound, motion-graphics, review, and fallback capabilities.

Claude and Codex may resume each other solely from `PIPELINE_STATE.md`, manifests, review records, and run summaries. Never rely on private chat context for a production decision.

Final acceptance always requires two separate user messages. The first records that the render
passes; the second confirms permanent workspace reset. Never infer either response or combine
the phases. The accepted-episode reset retains no local archive and deletes all pulled/generated
episode media and working artifacts, preserving only the exact final MP4.

Final production is also agent-neutral. The user runs `npm.cmd run run:episode -- EPxxx`; Claude or
Codex reads `build/RUN_SUMMARY.md`. At `SEMANTIC QA — REVIEW REQUIRED`, inspect every extracted
scene frame against the bound intent and record substantive verdicts. Do not claim completion or
ask for concat before the rerun verifies those verdicts and produces a fresh hash-bound final.
