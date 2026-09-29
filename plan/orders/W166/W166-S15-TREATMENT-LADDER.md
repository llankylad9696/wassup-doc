# Work order W166-S15-TREATMENT-LADDER — every beat ends with the best available visual (footage, B-roll, still treatment, designed graphic, generated still), never a terminal-proof failure

Director: Claude Opus 5.5. Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W166`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`. No provider calls (no Gemini, no image generation): build and test offline.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-29 (verbatim excerpt): "certain beats should also just use standard B-roll where it fits to tell the story or narrative not every scene has to be archival footage ... there are certain scenes in the storyboard that will be designed motion graphics images etc hyperframes etc you can also widen sourcing and if you think we should alss relax the quality thresholds that could be fine ... this is not only for this episode but for future episodes, channels and projects ... you can also generate some images with gpt 2". Protected edits authorized; never re-pin gates. Director Opus quota is almost gone: be complete, self-verifying, and report concisely.

## Evidence (live Video 1, 2026-09-29 15:15Z, engine 2646c1e)
S15 review completed quickly (Flash Lite routing), then:
- "llm_review_media: preserved 85 provisional review selection(s); 150 beat(s) remain unresolved and cannot be applied"; "SEMANTIC_PASS_GRAPH_INFEASIBLE"; "recorded 294 current review-quality gap(s)".
- Job failed-nonretryable at S15: "media:review:resolve-gaps-terminal exit: exit 1" / "resolve_review_gaps: terminal proof is missing, stale, episode/batch-mismatched, or does not prove exhausted widening" (build/tools/resolve_review_gaps.mjs).
- 150/235 beats (64%) without accepted media is a design problem, not only a bug.

## Director decisions (engine-wide policy for every channel, episode, project)
1. Beat role decides the bar. Classify each beat's visual need from the storyboard/beat plan (reuse existing fields: intent, treatment hints, evidence requirement) as:
   - `evidence`: a specific real thing/person/event/document must be shown. Keep the strict semantic floor.
   - `narrative-broll`: illustrates topic/mood/setting. Accept reviewed standard stock B-roll that plausibly fits subject + era + mood at a lower, explicit floor.
   - `designed`: storyboard calls for motion graphic, map, diagram, stat/date callout, evidence card, comparison, or still treatment. Does NOT require footage review; route directly to the treatment registry `build/config/treatment_registry.json`.
   Floors are per role, live in config (not code constants), are registered in the rule registry, and are tested. Never silently loosen `evidence`.
2. Replace the terminal cliff with a bounded ladder per unresolved beat, in order, stopping at the first rung that succeeds:
   a. bounded widening already built (reuse the W164 path; broader subject/era/mood query terms, providers already integrated); reviewed candidates only;
   b. narrative-broll acceptance at the role floor from already-reviewed candidates (no extra review calls when verdicts exist);
   c. still-image treatment (still-motion/Ken Burns, pointer, document highlight) on reviewed stills/archival photos;
   d. designed HyperFrames treatment from the registry (stat/date callout, info diagram, map, evidence card, comparison) built from S06 facts;
   e. generated illustrative still (image models ONLY gpt-image-2.5-flare or gpt-image-2): residual-only, never for `evidence` beats, never depicting a real person/document/event as if real; recorded as generated in provenance/census and QA.
   Record the ladder outcome for every beat in a sealed, resumable artifact (stage journal / existing receipts) so a resume after days never redoes completed rungs.
3. Fix the terminal-proof defect itself: find why the proof is missing/stale/mismatched after a completed widening cycle (suspects: batch/episode hash or generation mismatch; cf. W164 fresh-generation causes and the S12 redaction batchHash fix) and make proof creation and validation consistent. The terminal step must hand unresolved beats to the ladder, not exit 1.
4. Guardrails stay: ASL band, existing asset reuse limits, channel look on all rungs, S18 coverage and S24/S27 QA still gate. Report the expected rung mix for Video 1 (counts per rung) from the live artifacts (read-only simulation), and sample 5 rejected narrative beats (beat text vs candidate title vs verdict reason) to justify the chosen narrative-broll floor.
5. Generation dispatch: find the existing image-generation path (search build/ for gpt-image). If missing, add a provider adapter behind the existing provider-contract / cost-guard pattern, with real calls disabled in tests; do not call it.

## Live Video 1 recovery
After adoption the parked failed-nonretryable S15 job must reopen automatically (input-fingerprint reopen: engine files count) and continue with the 85 provisional selections preserved and no S12 re-sourcing. State the exact behaviour and expected wall clock.

## Acceptance
Focused tests for each decision, node --check on touched files, `npm.cmd run test:affected -- --base HEAD`, architecture check, rule registry check, execution blueprint/map updates if stage contracts change, defect ledger rows (docs/DEFECT_LEDGER.md) for the terminal-proof defect and the one-size semantic floor. Report: files changed, tests run with results, rung mix for Video 1, sampled verdicts, residual risks.
