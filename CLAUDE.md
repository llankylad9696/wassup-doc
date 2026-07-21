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

## Media sourcing default: treated-still-first for b-roll gaps (2026-07-19, standing default, user-directed)

Grounded in `research/reference_videos/REFERENCE_VIDEO_FORENSICS.md` (the reference-video creative
source of truth for this channel): competitors do not run wall-to-wall action footage. Their actual
grammar is exact product/package close-ups, treated stills (push/blur/parallax, never static beyond
3s), document push-ins, and designed rank/comparison cards, with hard cuts >=78% of transitions and
generic filler capped near 3%. Applies to every future Grocery Verdict episode:

1. Do not force a mismatched or action-required video pick onto a beat just because the media
   plan's auto-generated `mustShow` boilerplate asks for "a clearly visible human or production
   action" (this phrase is a per-topic template, not a literal per-shot requirement — see
   `build/tools/author_grocery_media_plan.mjs`). Reserve genuine action/process video for the
   highest-visibility beats where real matching footage exists (verified against `mustAvoid` and
   true subject relevance, not keyword overlap).
2. When a beat's fetched video candidates lack real, on-topic action, downgrade that allocation's
   `mediaType` to `image` via a scoped plan revision (`replacesAllocationId`, changed-key-only
   re-fetch) and let `build/config/image_treatment_policy.json` apply the locked motion treatment
   (push/blur/parallax). This is the default resolution for an under-served video beat, not an
   exception.
3. Beats with no genuine sourced evidence at all (e.g., a brand-name list, a claim with no
   photographable subject) default to a designed HyperFrames motion-graphics/logo takeover or
   rank/comparison card — never a forced, off-topic stock clip. This is first-class coverage per
   `CAPABILITIES_FOR_CLAUDE.md`'s motion-graphics section, not a fallback of last resort.
4. AI-generated stills remain the existing last-resort route (`image:generate:ai33`, S16) for
   genuine gaps only, after real sourcing rungs are exhausted per the unified media-first contract.
5. Pollinations is now a real, gated last-resort still-image provider (2026-07-21, user-directed
   change; supersedes the prior blanket ban) for small generation batches only: when a single
   episode needs fewer than 10 AI-generated stills total, prefer Pollinations
   (`build/tools/generate_image_pollinations.mjs`, `POLLINATIONS_API_KEY`) over AI33 for speed. At
   10 or more generated stills in one episode, use AI33 (`image:generate:ai33`) as before. Either
   route requires the same `media:generated-register` + separate `media:generated-review` stages —
   a Pollinations image is never registered/reviewed less rigorously than an AI33 one, and both
   follow `build/config/generated_image_profile.json`'s prompt/accuracy requirements identically.
   Local LTX video remains banned: it is Mac/MLX-only and not installable on this machine's
   Windows/Intel+NVIDIA stack; if real AI video generation is wanted later, it must be added as its
   own properly gated provider (contract + credentials + verify_* gate coverage), not called
   directly from a production stage. No OTHER ad hoc third-party generation API may be called
   without the same treatment (documented here, credentialed, gated, review-covered) first.
6. When a candidate's title/description keyword-matches the query but the actual media (verified
   by opening the real preview/strip/waveform, never metadata alone) is off-topic — e.g. generic
   industrial-packaging footage surfacing for a bread-packaging query — treat it as a hard
   `mustAvoid`-class miss and continue the recovery ladder in `PRODUCTION_EXECUTION_BLUEPRINT.md`
   §2b; do not select it just because it ranked first.

This addendum does not relax any independent-review floor (weighted score >=75, semantic >=8,
action >=8 for a video pick, mustShow/mustAvoid evidence, rights evidence) — it changes which
media class an allocation targets when real matching footage does not exist, so every pick that
is made still passes those floors honestly.

Final acceptance always requires two separate user messages. The first records that the render
passes; the second confirms permanent workspace reset. Never infer either response or combine
the phases. The accepted-episode reset retains no local archive and deletes all pulled/generated
episode media and working artifacts, preserving only the exact final MP4.

Final production is also agent-neutral. The user runs `npm.cmd run run:episode -- EPxxx`; Claude or
Codex reads `build/RUN_SUMMARY.md`. At `SEMANTIC QA — REVIEW REQUIRED`, inspect every extracted
scene frame against the bound intent and record substantive verdicts. Do not claim completion or
ask for concat before the rerun verifies those verdicts and produces a fresh hash-bound final.
