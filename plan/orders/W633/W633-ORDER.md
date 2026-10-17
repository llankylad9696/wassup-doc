# W633 - Gold-standard audit B: transitions, sound design, TV-first render and finish quality

Authority: user 2026-10-17 (verbatim, DECISIONS row "Gold-standard audit of the whole agent"): "... having the best mix always of
what media is available inteligently and transitions and sound design and everything is set up how it should be if there are places
that need fixing.upgrading efficiency boosting then plan it out and do it ..." and (DECISIONS row "Every stage efficient") "this
engine is being built in a way that is optimised for tv viewing so all these channels". Director: Opus.
Kind: complex (audit with measured evidence -> ranked gap map; implement only the fixes marked IMPLEMENT below).
START FROM: HEAD after 2093712. Read build/tools/CLAUDE.md, DECISIONS rows 2026-10-17, handoff UPDATE 405-412, the P09/P10/P11/P12
stage tools, lib/p_render_adapters.mjs, the sound design / audio libs (grep sound_design, audio_mix, ducking, loudness), the
transition registry/catalog (hyperframes_catalog_adopted.json), skills motion-doctrine / seam-craft / hyperframes-audio for the
professional standard.
HISTORY (do not redo): treatment visual QA gate W629 (deterministic check + calibrated reviewer) is in place.

## Part A - facts (file:line evidence, measured on the EP001 rehearsal copy or fixtures)
1. Transitions: how seams between shots/chapters are chosen; is there continuity (direction/velocity matching) or a fixed cut set;
   repetition of the same transition; any seam that can flash (opaque stage ground) or drop frames.
2. Sound design: music bed selection, ducking under narration (measured dB), loudness target (integrated LUFS, true peak) and where
   it is enforced, SFX placement rules, silence/room tone, crossfades at chapter seams; what is checked automatically vs assumed.
3. TV-first: safe areas (title/action) for text, minimum on-screen text size at 1080p/4K viewed at TV distance, caption contrast,
   reading time per on-screen word, pacing (average shot length vs competitor outliers), render resolution/frame rate/bitrate.
4. Finish: final QA coverage at P12 (what a broadcast QC would check that we do not: black frames, freeze frames, audio dropouts,
   clipping, loudness, A/V sync drift, duplicate frames, flash/PSE).
## Part B - IMPLEMENT (one commit each, focused test each, rule row each)
1. Any missing automatic broadcast-QC check from A4 that ffmpeg can measure deterministically (loudness EBU R128 / true peak,
   black/freeze detect, silence detect, A/V duration match) -> P12 gate check with thresholds from config.
2. Text below a TV-legible size or outside the title-safe area (A3) -> P10/P11 check that fails closed.
## Part C - Proposals for the user (do not implement): ranked, with evidence, expected retention/AVD effect and cost.
Acceptance: Part A complete; Part B tests pass; test_rule_registry; npm run test:affected -- --base 2093712; report.md Parts A-C.
