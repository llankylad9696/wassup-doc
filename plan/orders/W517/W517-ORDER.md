# W517 Channel memory near-duplicates: capture perceptual fingerprints at P05 and P13

Kind: complex

START FROM: fe8e46e. Read first: commit 929dd42 (W511 channel memory); lib/channel_media_memory.mjs (priorUseFlag / priorMediaUse already compare
row.perceptualFingerprint with compareVisualFingerprints; recordP13Usage / recordChannelMemoryAtP13 accept a `fingerprints` Map, but the only
caller, lib/p_delivery_adapters.mjs:388, passes none, so usage rows are written WITHOUT fingerprints and new candidates never carry one: the
near-duplicate path is dead); lib/p_visual_integrity.mjs fingerprintSelectedAssets (P10 cache build/runtime/visual_fingerprints keyed by
sourceHash, algorithm dct-phash64+spatial-color-embedding-v1); lib/media_geometry.mjs fingerprintVisualBuffer; lib/p_production_media_services.mjs
(the P05 visual judge already decodes candidate frames). DECISIONS.md (reuse everywhere; fail closed; optional evidence never blocks).

Do:
1. P13: pass the selected assets' fingerprints (read the P10 fingerprint cache for every selected asset sourceHash; compute and cache any
   missing one with fingerprintSelectedAssets) into recordChannelMemoryAtP13 so every usage row carries perceptualFingerprint.
2. P05: when the visual judge has frames, compute the fingerprint of the first frame (cache by image sha256 beside the judge cache; reuse on
   rerun) and attach perceptualFingerprint to the candidate check / P06 usable inventory row it already produces (add the optional field to any
   strict schema on that path).
3. P07 candidateSummary priorUse (p07_allocate.mjs:181 path) then reports nearDuplicate for media that looks like a prior episode's; keep the
   W511 scoring (near-duplicate = used). P04 cannot see pixels: unchanged.

Ownership: lib/channel_media_memory.mjs, lib/p_delivery_adapters.mjs (P13 call site only), lib/p_production_media_services.mjs (fingerprint
capture only; do not touch the judge prompt), p07_allocate.mjs (only if the field must be threaded), the schemas you must extend,
lib/gate_integrity.mjs, tests.
Tests: P13 rows carry fingerprints; a P05 candidate visually identical to a prior-episode usage row is flagged nearDuplicate at P07 while a
different image is not; a fingerprint failure is non-blocking (logged; row without fingerprint); cache reuse (a second run computes nothing).
Acceptance (run all, report each): node --check on changed files; your tests; node build/tools/test_w511_media_memory.mjs;
test_w497_p05_visual_judge.mjs; test_w515_critic_and_must_avoid.mjs; test_p12_p13_pipeline.mjs; test_p07_p11_pipeline.mjs;
test_architecture_regressions.mjs; node plan/tools/test_offline_p00_p13_rehearsal.mjs.
Report header lists exact files changed. Commit naming W517 (if the sandbox blocks git, leave the diff and say so).
