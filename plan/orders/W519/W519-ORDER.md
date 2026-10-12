# W519 P12 deterministic retime/reframe repairs (pacing and text-overflow defects)

Kind: complex

START FROM: fe8e46e. Read first: commit 6e78aa3 W515 (lib/p12_repair_production.mjs: the production seams are built WITHOUT supportsOperations,
so pacing and text-overflow defects escalate to human review); lib/p12_repair_seams.mjs selectOperationRepair + CAUSE_OPERATIONS (pacing:
retime; text-overflow: reframe then retime); lib/p12_targeted_repair.mjs validateChoice (operation choices are deterministic, no candidateId);
lib/treatment_registry.mjs + build/config/treatment_registry.json (safeArea, timing/dwell fields); lib/treatment_ranking.mjs
engineFallbackChain; build/tools/test_w515_p12_repair_wiring.mjs (stub harness to extend). DECISIONS.md (fail closed; no false blockers).

Design (director decision): both operations keep the beat's media and change only its treatment, through the same generation commit path W515
uses (P08 g<N> allocation -> chapter-scoped P10 -> P11 subset render -> watch-through re-run -> accept/revert):
- reframe (text-overflow): the next treatment in the row's engine fallbackChain whose registry entry declares a safe-area / text-fit
  capability for the beat's media kind and aspect; parameterOptions reset to that treatment's defaults.
- retime (pacing): the next treatment in the fallbackChain whose declared minimum readable dwell / timing requirement fits the beat's word
  span (wordEndMs - wordStartMs). A treatment without a registry timing field is not eligible.
- Each operation is tried at most once per beat (history.operations); none eligible -> QA_BLOCK -> the loop escalates (unchanged behaviour).

Do: implement applyChange for operation choices in p12_repair_production (reallocateBeat with the same candidateId and the new treatmentId);
record history.operations in the ledger so a beat never repeats an operation; set supportsOperations: true only with both operations tested.
Operations write no media-memory rows.
Ownership: lib/p12_repair_production.mjs, lib/p12_repair_seams.mjs, lib/p12_targeted_repair.mjs (history only if needed), tests. Read-only:
treatment registry and ranking.
Tests (stubbed like test_w515_p12_repair_wiring): text-overflow -> reframe treatment chosen, one chapter re-rendered, accepted; pacing ->
retime; no eligible treatment -> human-review escalation; a beat never gets the same operation twice across rounds; revert restores.
Acceptance (run all, report each): node --check on changed files; your tests; node build/tools/test_w515_p12_repair_wiring.mjs;
test_p12_targeted_repair.mjs; test_p12_p13_pipeline.mjs; test_p07_p11_pipeline.mjs; test_architecture_regressions.mjs;
node plan/tools/test_offline_p00_p13_rehearsal.mjs.
Report header lists exact files changed. Commit naming W519 (if the sandbox blocks git, leave the diff and say so).
