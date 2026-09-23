Implemented W23-SND2 in the working tree.

Changed:

- Shared [ai33_music_client.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/lib/ai33_music_client.mjs) and music producer reuse.
- New [generate_ambience_ai33.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/generate_ambience_ai33.mjs).
- Updated planner, timeline validation, mixing/eviction, and delivery audio-QA binding.
- Added [ambience_policy.json](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/config/ambience_policy.json) and mocked tests.

Design: AI33/Suno is the first ambience rung; beds are fresh per episode/role, duration-requested for the longest scene, hashed, independently reviewed through Gemini `music-review`, then evicted before attestation. Provenance retains provider, service, model, request ID, prompt hash, timestamp, generated rights basis, and commercial-terms note.

Prompt safety rejects denied music/name terms, lyric-like text, proper nouns/ALLCAPS names, uncontrolled descriptors, melody-forward instructions, vocals, hooks, percussion, and abrupt transients. Caps are maximum 2 generations per role and 8 per episode. Failed review allows one regeneration, then approved fallback or typed silence.

Delivery patch binds and validates `attestation.audioQa`.

All required tests passed:

`test_ambience_generation`, `test_audio_sound_design`, `test_audio_timeline`, every `test_sfx_*.mjs`, `test_architecture_regressions`, `test_execution_blueprint --temp-map-projection`, `test_delivery_integrity_audio_qa`, `test_zero_touch_delivery`, `test_autopilot_supervisor`, `test_music_candidate_manifest`, `test_disk_budget_lifetime`, and `test_disk_budget`.

Integration handoff: W24-A should add:

`ambience:generate=node build/tools/stage_runner.mjs ambience-generation --next "review and mix generated ambience beds" -- node build/tools/generate_ambience_ai33.mjs`

Gate tier: AUTO producer tier. `package.json` was not edited due W24-A ownership. No network, paid generation, production render, state mutation, or git write occurred.