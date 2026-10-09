Kind: implementation
Worker: gpt-6-luna
Design: plan/orders/W270/SCHEMATICS/W451C.astra.md

Implement order W451C exactly as specified by the Astra schematic plan/orders/W270/SCHEMATICS/W451C.astra.md and the shared contract index plan/orders/W270/SCHEMATICS/INDEX.md
(read both from this worktree; the schematic and index override older specs in plan/orders/W451C/*.astra.md).
Luna makes no design decisions. Interfaces, names, schemas, files and behaviour come from the schematic/index.
Internal details the schematic does not mention (helper structure, local variable names, code layout) follow
existing repo conventions; that is implementation, not design. Stop and report ONLY for a real contradiction or
a missing interface/behaviour decision. If this worktree already holds draft changes, apply the schematic Draft
disposition (keep/fix/redo). Run the schematic acceptance commands directly. Child-process suites fail with spawn
EPERM here; the director runs them. Do not commit. End the report with `W451C-READY-TO-SHIP: yes|no`.
Repo governance (failed W305/W285 before): every NEW build/config/*.json and every new test named by a package
script must be registered in exactly one tier in build/tools/lib/gate_integrity.mjs, and every new config file needs
a configCoverage entry plus a config-governance-<name> rule in build/config/rule_registry.json (copy the shape of
config-governance-supervisor-side-lane; its validator enforcement must point at the module that reads the file).
NEW tests you write use the fixture-episode helpers (build/tools/lib/fixture_episode.mjs), never a literal EP### id;
never rewrite identities in existing tests.
STRICT SCOPE: change ONLY the files listed on the schematic Files: lines; any other changed file fails verification.
Do not change test expectations, fixtures, pinned hashes, assertions, package scripts, routes or docs unless the
schematic names that exact change. Do not tidy or "improve" anything else. Follow the instructions literally.

## Original order (context)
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
