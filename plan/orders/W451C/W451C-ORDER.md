# W451C cross-episode / cross-channel follow-ups (director, 2026-10-09)

Authority: plan/ONE_SHOT_BUILD/DECISIONS.md row "W451 follow-ups (user statement)" (user 2026-10-09, verbatim quote there).
Designed on top of W451B (plan/orders/W270/SCHEMATICS/W451B.astra.md) and W450A/W450B; dispatch after W451B merges.

1. Supplied narration re-read: extend the W451B re-read to operator-supplied narration when the channel has a
   user-locked AI33 voice (channel build/config/narration_profile.json voiceId). Only that voice; never pick one. Record
   provenance (the DECISIONS row + statement hash) in the re-read report. No locked voice -> block as today. Match the
   spliced paragraph to the surrounding narration loudness (existing VO master policy); the AssemblyAI diff still decides.
2. Published input revision adoption: autopilot.mjs:54 refuses "P input revision requires a newly validated
   retained-input binding" and adoptPublishedRevision still requires the S04 intake stage. Make the P pipeline adopt a
   published input revision (re-read output) through a validated P02 retained-input binding, resuming from the first
   stage whose inputs changed. No S-era dependency.
3. tts_ai33.mjs runs the S-era full preflight before every synthesis: replace with the adopted provider qualification
   (W450B validate-once identity) for the ai33 row; fail closed if not qualified.
4. Retire the W103 per-ship media-flow republish and any remaining dead S08 clock paths not already removed by W450B
   (inventory with file:line; remove or identity-bind).
5. Rule registry entries for W451A/B/C hard rules (build/config/rule_registry.json is W450B's; sequence after W450B).
6. Make every item work per channel and per episode: no channel/episode literals; channel-specific data (locked voice,
   static treatment declarations) resolved from the channel project.
Write the schematic to plan/orders/W270/SCHEMATICS/W451C.astra.md (split if faster; Files: disjoint from any lane not
yet merged: W450A, W450B, W451A, W451B).
7. W451A F1 (recommended, adopted under the same statement): per-treatment maximum static duration in the staticHold
   declaration (e.g. {reason, maxHoldSeconds}); an exempt freeze longer than the cap fails RENDER_ORACLE_FREEZE. Defaults
   for the two declared treatments: titlecard-calm 4 s, freeze-frame-dressing 3 s (architect may refine from catalog data).

Scope (architect 2026-10-09): W451C = items 1, 2, 6, 7 (plan/orders/W270/SCHEMATICS/W451C.astra.md); W451D = items 3, 4, 5 after W451C merges.
