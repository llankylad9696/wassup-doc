# W497 P05 visual judge: the model SEES every shortlisted candidate (VisualAssessmentV1)

Kind: complex

START FROM: HEAD (3376a14 or later). Read first: plan/orders/W496/VISUAL_PLAN_CONTRACT.md (frozen interface - implement
the "Consumer: P05 visual judge" section exactly), plan/ONE_SHOT_BUILD/DECISIONS.md row "Intelligent media selection
before EP001". Prior today: 65fee19 added the P04 shortlist (8 per requirement) and the P05 open-pair pool
(p05_checks.mjs precheckOpenPairs); do not change those.

Problem (verified): P05 relevance (lib/p_production_media_services.mjs p05Relevance, route p05-relevance = Luna text) scores
only candidate metadata JSON. No model ever looks at the image/video, so "workers" on a dam-construction shot can resolve
to office workers. The downloaded file is used only for technical probing (lib/p_media_adapters.mjs
adaptS13S15CandidateChecks -> materializePSource -> probePSourceTechnical).

Do:
1. In lib/p_production_media_services.mjs add `p05VisualJudge({candidate, requirement, file, mediaKind})`:
   - image: the materialized file; video: 3 keyframes at 20/50/80% extracted with the repo's existing ffmpeg helper
     (find how render/probe code resolves ffmpeg; never shell:true); scale frames so the long edge <= 768 px, JPEG.
   - call the EXISTING route task `media-triage-visual` (build/config/llm_routing.json, Gemini Gemma vision) through
     lib/llm_client.mjs runLlmTask with the images as media parts. Do NOT add or edit llm_routing.json entries.
   - include every image's sha256 in the prompt text (llm_client.mjs:292 documents Gemini returning a cached answer for
     an identical prompt with different images).
   - prompt: the shot's visualPlan (idealShot, subject, place, era, mustShow, mustAvoid, visualRole) or, when absent, the
     requirement context (entities/places/eras/actions/claims) + purpose. Strict JSON response -> VisualAssessmentV1.
   - any transport/model/parse failure returns verdict UNVIEWABLE (never throws, never blocks).
2. In lib/p_media_adapters.mjs adaptS13S15CandidateChecks: after a successful materialization of an image/video, call the
   judge (via the services object so tests can stub it), attach `visualAssessment` to the reviewed result and to the
   check (lib/candidate_checks.mjs) so that verdict MISMATCH with a non-empty `violated` makes the pair's decision a
   rejection with reason "visual-context-mismatch"; MATCH/PARTIAL keep today's decision logic and record score+caption.
   Pairs without media bytes (audio, data, designed, fair-use-blocked) skip the judge.
3. The visual assessment must be part of the P05 pair checkpoint identity/output so reruns reuse it (p05_checks.mjs
   checkpointPair already caches the whole reviewed result - verify the assessment is inside it).
4. Tests: new build/tools/test_w497_p05_visual_judge.mjs (node:test) with a stubbed judge: MISMATCH+violated rejects;
   MATCH keeps the pair; UNVIEWABLE falls back to text relevance; video path asks for 3 frames; the image sha256 is in the
   prompt. Register the new test file in build/tools/lib/gate_integrity.mjs in the same tier as the other test_w49x files.

Files you may change: build/tools/lib/p_production_media_services.mjs, build/tools/lib/p_media_adapters.mjs,
build/tools/lib/candidate_checks.mjs, build/tools/test_w497_p05_visual_judge.mjs, build/tools/lib/gate_integrity.mjs
(registration line only), and existing tests ONLY where a fixture must carry the new field.

Acceptance (run all, report each result):
- node --check on every changed .mjs
- node build/tools/test_w497_p05_visual_judge.mjs
- node build/tools/test_p05_pair_checkpoint.mjs
- node build/tools/test_p03_p06_pipeline.mjs
- node build/tools/test_w494_field_contracts.mjs
- node build/tools/test_w358_p04_p06_real.mjs
- node build/tools/test_architecture_regressions.mjs
Commit on your lane branch with a message naming W497. Report: files changed, test results, any decision you could not
make (do not guess - list it).
