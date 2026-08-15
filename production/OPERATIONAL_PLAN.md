# Grocery Verdict operational plan

## User-facing workflow

The user supplies a final narration MP3 and final script. The production agent stages
the files, validates duration and text, creates timestamped beats, sources exact media,
reviews it, builds the storyboard, authors HyperFrames scenes, audits, and prepares
the guarded assembly command. Claude and Codex run the same Node tools and persist
the same file-based state.

## Stage sequence

1. Intake — copy MP3/script, hash both, validate duration and readable text.
2. Timing — AssemblyAI transcript/timestamps; compare transcript to supplied script.
3. Media plan — one allocation per claim/visual function with exact must-show and
   must-avoid criteria.
4. Owned library — exact-product and prior-reviewed matches first.
5. Optional credited excerpt — only a registered local 3-6 second proof/demo clip
   with exact source, rights record, muted-by-default audio, and entire-clip credit.
6. Provider candidates — every required provider and query pass, cached per allocation.
7. Visual review — compare at most five real candidates per selected allocation.
8. Apply — materialize only independently attested picks.
9. Census — prove coverage, uniqueness, rights, exact-product coverage, and duration.
10. Storyboard — independently review the first complete revision; lock it when clean,
    otherwise resolve findings through at most three reviewed revisions, then compile.
11. Compose — HyperFrames rank cards, evidence cards, product scenes, comparisons,
    sentence captions, music, transitions, and SFX.
12. Audit — structural, semantic, sequence, text, layout, provenance, security, and
    visual QA.
13. Assembly — user launches the guarded orchestrator; agent reads only its summary.

## Time-to-first-render priorities

1. Make review and attestation allocation-scoped. Editing one selection must not
   invalidate unrelated reviewed allocations.
2. Rank candidates by subject/action/evidence match before provider diversity.
3. Reject internal workflow tokens and weak one-word query matches.
4. Enforce cross-allocation candidate uniqueness before review.
5. Persist partial successful candidate batches after provider failure.
6. Run a low-resolution spot render after storyboard lock and before full render.
7. Keep provider/download concurrency bounded and reuse incremental caches.
8. Inject the project-pinned FFmpeg/FFprobe binaries into every atomic stage.

## Service levels

- Intake/preflight: under 5 minutes excluding external API delays.
- Plan and query validation: under 10 minutes.
- Candidate retry: unchanged allocations make zero network calls.
- Selection correction: re-review only the affected allocation and uniqueness conflicts.
- First spot render: same working session as storyboard lock.
- Full render: only after the spot render and every hard gate passes.

## Cross-agent rules

- `PIPELINE_STATE.md` and atomic stage files are the sole resume contract.
- `PRODUCTION_AGENT=codex|claude` affects attribution only, never behavior.
- No agent-only scripts, hidden prompts, private decisions, or alternate pass criteria.
- A fresh active stage is never duplicated.
- Judges, policies, orchestrators, package triggers, and doctrine are HARDCODED.
- AUTO-tier producer/retriever fixes self-repin only after a real commit.
- No agent may mint a production-mode baseline, reapprove gates, accept a final, or
  authorize destructive reset for the user.

## Current setup boundary

The workspace is standardized on `EP###`; EP001 is the clean first-episode target.
After this approved HARDCODED patch is committed, the user must run the explicit
gate-reapproval command in an interactive terminal. The agent cannot self-reapprove.
Episode intake then requires only the final MP3, final script, and the user's selected
production mode.
