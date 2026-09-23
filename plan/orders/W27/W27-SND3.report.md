Fixed both defects at the source.

Corrected director scenario:

- s1: hook — 100 BPM
- s2: setup-context — 78 BPM
- s3: conflict-action — 132 BPM
- s4: sad-reflective-loss — 62 BPM, intensity peak 3
- s5: reveal — 96 BPM, pre-reveal dropout retained
- s6: outro-cta — 84 BPM

Changes:

- Added positional opening hook prior.
- Expanded loss/grief lexicon.
- Added negation/contrast-aware matching.
- Prevented pacing from fabricating evidence.
- Hysteresis now requires evidence on both adjacent sections; chapter/title changes and zero evidence fall back to setup-context.
- Added the exact six-section scenario plus no-evidence/negation regressions.
- Fixed `test_music_plan.mjs` to expect `createAi33MusicClient`.

Passing: `test_w27_section_sound`, `test_w27_sound_design`, `test_music_plan`, ambience/audio/timeline/delivery QA, every `test_sfx_*.mjs`, and architecture regressions.

`test_execution_blueprint --temp-map-projection` remains blocked only by the pre-existing concurrent `render_treatment_fixture.mjs` `EP998` literal.