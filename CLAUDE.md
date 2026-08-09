# CLAUDE.md — Claude channel contract

## Current Phase 3.4 normal-production override

Normal delivery completes through S28-S30 with machine evidence and a non-destructive project
close. The persistent supervisor owns normal job intake, configured mode, preflight, recovery, and
guarded S25 assembly via `run:episode`; its front door is `npm.cmd run autopilot -- --watch`.
The two separate user messages apply only to optional destructive reset through
`final_acceptance.mjs`/`reset_episode.mjs`; they are not required for normal delivery completion.
Manual mode, preflight, resume, and assembly commands remain diagnostics or maintenance routes.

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

This addendum does not relax any independent-review floor — it changes which media class an
allocation targets when real matching footage does not exist, so every pick that is made still
passes those floors honestly.

The live floors are in `build/tools/lib/review.mjs` `scoreCandidate()` and nowhere else:
`semantic >= 8` and `weighted >= 75`, with a tolerant tier at `semantic >= 5` / `weighted >= 55`
usable only when no candidate in a beat's whole reviewed pool clears the strict bar, always
recorded as `reviewTier:"tolerant"`. `mustShow`/`mustAvoid` evidence and rights evidence remain
required in both tiers.

**There is no `action` floor and no `audienceFit` floor.** This line asserted `action >= 8`
until 2026-08-07; that floor was deliberately removed on 2026-07-29 and `action` is now a 20%
weighted dimension, skipped entirely for non-video media. `LESSONS.md` records why: most video
beats on this channel are treated category b-roll or push/blur/parallax stills-as-video, so a
universal action floor was structurally unpassable. Do not reintroduce one without also changing
the `permissivePhrase` wording in the media-plan author — the two are load-bearing together.

Final acceptance always requires two separate user messages. The first records that the render
passes; the second confirms permanent workspace reset. Never infer either response or combine
the phases. The accepted-episode reset retains no local archive and deletes all pulled/generated
episode media and working artifacts, preserving only the exact final MP4.

Final production is also agent-neutral. The persistent supervisor runs `npm.cmd run run:episode -- EPxxx`; Claude or
Codex reads `build/RUN_SUMMARY.md`. At `SEMANTIC QA — REVIEW REQUIRED`, inspect every extracted
scene frame against the bound intent and record substantive verdicts. Do not claim completion or
ask for concat before the rerun verifies those verdicts and produces a fresh hash-bound final.

## Autonomous run, 2026-07-30 standing default (user-directed): everything except the render/crash
## pause and final acceptance's reset confirmation runs without stopping to ask

After the first fully successful, bug-fixed EP001 run, the whole pipeline from the top
(`history:entity-inventory` onward) through render and semantic QA runs end-to-end without pausing
for a user message, for this and every future episode/channel on this pipeline:

1. **Sourcing through render invocation** (entity inventory, candidates, shortlist, strips, media
   review, `history:review`, storyboard, `gen.mjs --gpu`) already requires no user message between
   steps as long as no HARDCODED gate file changed since the last reapproval — just run the chain
   top to bottom. Only pause for a genuine render crash/OOM/RAM-pressure signal, per this file's
   own "HyperFrames Render: GPU Flag" section (classify the failure, propose a permanent fix,
   get approval before applying it globally, then retry) — never blind-retry a crash.
2. **Semantic QA is a real, autonomous vision-model task, not a human checkpoint.** The
   `SEMANTIC QA — REVIEW REQUIRED` step in `RUN_SUMMARY.md` is satisfied by running the extraction
   half (`audit_semantic_frames.mjs <EPxxx>`), then a SEPARATE stage run where a genuinely
   multimodal reviewer (the `gv-frame-judge` agent, or Claude/Codex itself acting as
   `independent-semantic-critic`) looks at every extracted frame and writes real
   `build/semantic_qa_pass.json` verdicts in the `"shows: ... | intent: ... | verdict because: ..."`
   format `audit_semantic_frames.mjs --verify` already requires — this can and should run without
   asking the user first, same as any other independent-review stage in this pipeline.
3. **FAIL verdicts get fixed autonomously, then re-verified.** Any beat's frame that fails semantic
   QA is diagnosed (wrong/missing media, bad treatment, timing drift) and fixed at its actual
   source (re-plan the allocation, re-source, re-render the affected chapter) without asking the
   user, then the full `run_episode.mjs` rerun (frame extraction → vision review → `--verify`) goes
   again. Loop until clean.
4. **Final acceptance's two-message gate is the one exception and is never automated.**
   `final_acceptance.mjs`/`reset_episode.mjs` permanently delete all pulled/generated episode media
   with no local archive — irreversible destructive deletion is never self-confirmed by the
   pipeline or by Claude/Codex, no matter how clean the autonomous run above was. Both of the
   existing two user messages (render passes; confirm permanent reset) still require the user to
   actually send them. Do not infer, combine, or skip either one.
