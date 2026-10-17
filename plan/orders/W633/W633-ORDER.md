# W633 - Gold-standard audit B: transitions, sound design, TV-first render and finish quality

Authority: user 2026-10-17 (verbatim, DECISIONS row "Gold-standard audit of the whole agent"): "... having the best mix always of
what media is available inteligently and transitions and sound design and everything is set up how it should be if there are places
that need fixing.upgrading efficiency boosting then plan it out and do it ..." and (DECISIONS row "Every stage efficient") "this
engine is being built in a way that is optimised for tv viewing so all these channels". Director: Opus.
Kind: facts
Model: gpt-6-luna (user 2026-10-17: strictly instructed Luna lanes). Facts only: change NO repository file except this order's report.md;
make no recommendations or design decisions; every claim carries file:line or a measured number with the exact command used.
START FROM: HEAD after 2093712. Read build/tools/CLAUDE.md, DECISIONS rows 2026-10-17, handoff UPDATE 405-412, the P09/P10/P11/P12
stage tools, lib/p_render_adapters.mjs, the sound design / audio libs (grep sound_design, audio_mix, ducking, loudness), the
transition registry/catalog (hyperframes_catalog_adopted.json), skills motion-doctrine / seam-craft / hyperframes-audio for the
professional standard.
HISTORY: (read, do not redo) treatment visual QA gate W629 (deterministic check + calibrated reviewer) is in place.

## Part A - facts (file:line evidence, measured on the EP001 rehearsal copy or fixtures)
1. Transitions: how seams between shots/chapters are chosen; is there continuity (direction/velocity matching) or a fixed cut set;
   repetition of the same transition; any seam that can flash (opaque stage ground) or drop frames.
2. Sound design: music bed selection, ducking under narration (measured dB), loudness target (integrated LUFS, true peak) and where
   it is enforced, SFX placement rules, silence/room tone, crossfades at chapter seams; what is checked automatically vs assumed.
3. TV-first: safe areas (title/action) for text, minimum on-screen text size at 1080p/4K viewed at TV distance, caption contrast,
   reading time per on-screen word, pacing (average shot length vs competitor outliers), render resolution/frame rate/bitrate.
4. Finish: final QA coverage at P12 (what a broadcast QC would check that we do not: black frames, freeze frames, audio dropouts,
   clipping, loudness, A/V sync drift, duplicate frames, flash/PSE).
## Part B - (director follow-up, not this lane) the director designs fixes from Part A.
## Part C - observed gaps: list each gap Part A found as a fact (what, where, measured effect); no proposals.
Acceptance: Part A tables complete with evidence; Part C list; report.md in this order directory; git diff shows only report.md.
