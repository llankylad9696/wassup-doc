Implemented W23-SND sound-design foundations (no git writes, no downloads/network calls, no episode/runtime mutation).

Files added/changed:

- Ambience planner/source ladder: `ambience_planner.mjs`, `openverse_audio.mjs`
- Typed audio QA: `audio_qa.mjs`
- Transition-aware cues and peak alignment: `sfx_cues.mjs`, `sfx_autoplace.mjs`
- Installed HyperFrames/Pixabay resolver with hash/license metadata: `author_sfx_autoplace.mjs`
- Ambience validation, sidechain ducking, two-pass −14 LUFS/−1 dBTP mastering graph: `audio_timeline.mjs`, `mix_final_audio.mjs`
- Openverse contract/docs updates
- Fixture coverage: `test_audio_sound_design.mjs`
- Worker checkpoint: `.codex/worker-checkpoints/W23-SND.json`

Design choices: FFmpeg `sidechaincompress` keyed by VO; ambience constrained to −28..−32 dB with 300 ms crossfades; generated media remains last-resort; transient materializations are evicted after mixing; all failures are typed/fail-closed.

Tests passed:

- `test_audio_sound_design`
- `test_sfx_kit`
- `test_sfx_autoplace`
- `test_sfx_mixed_plan`
- `test_sfx_generation_manifest`
- `test_audio_timeline`
- `test_architecture_regressions`
- `test_execution_blueprint --temp-map-projection`
- Syntax checks and `git diff --check`

Known limitation: `test_sfx_library.mjs` still fails on ten concurrent W20-A `gen.mjs` bindings (`background`/`map`). I did not edit W20-A files.

Required exact patch for unowned `build/tools/lib/delivery_integrity.mjs`: import `validateAudioMetrics`; in `validateFinalMediaPass`, bind and validate `attestation.audioQa` when present, e.g. `assertBinding(root, attestation.audioQa, "audio QA"); validateAudioMetrics(readJson(root, attestation.audioQa.path));`.

