Implemented W27-SND3.

- Expanded ambience taxonomy to 23 controlled scene roles with weighted entity/location/media evidence, explainable matches, palette tie-breakers, hysteresis, and minimum bed spans.
- Added sonic identities to all domain looks: documentary, grocery/consumer, space-explainer, and history.
- Added controlled Suno descriptors and semantic SFX mapping: sonar, paper, radio static, register beep, telemetry, map ping, etc.
- Added density/intensity caps, 400 ms transient spacing, narration-gap placement, speech-band carving, sidechain ducking, and bounded three-pass FFmpeg stem remediation.
- Raised VO dominance target to 12 dB; bed-under-VO minimum is 18 dB, default 20 dB; SFX overlap target is 6 dB below VO peak.

Changed files include ambience planner/generator, ambience policy, domain config, SFX cue/autoplace modules, audio timeline/mixer/QA, and tests. Added [test_w27_sound_design.mjs](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/build/tools/test_w27_sound_design.mjs).

Verification:

- All audio, ambience, timeline, SFX, delivery QA, architecture, and W27 tests pass.
- Real FFmpeg synthetic stems measured: VO `-35.50 LUFS`, bed `-66.80 LUFS`, speech-band dominance `31.30 dB`.
- Remediation pass lowers an over-loud bed; stubborn failure produces typed exhaustion.
- Blueprint suite remains blocked by pre-existing out-of-scope `render_treatment_fixture.mjs` hardcoded `EP998`.

No runtime state, network, paid calls, installs, or git writes performed.