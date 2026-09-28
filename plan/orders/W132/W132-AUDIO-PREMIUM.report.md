Implemented rows 3, 4, and 10 through the existing narration, music, ambience, SFX, and final-mix steps. This adds pronunciation and ASR QC with human review holds, voice-chain and loudness checks, candidate-specific music auditions with rights records and optional stems, room-tone coverage, and authored-seam requirements for transition SFX.

Verification passed: touched-file syntax checks, focused audio suites, `npm run test:affected -- --base HEAD`, and all 37 protected CRITICAL tests run individually.

The lane report is at [W132-AUDIO-PREMIUM.report.md](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W132/plan/orders/W132/W132-AUDIO-PREMIUM.report.md). The pre-existing control-packet modification was preserved. No commit made.