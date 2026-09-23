Implemented W28-NICHE.

Added:

- Four niche strategies with source ladders, evidence vocabulary, review rules, relevance terms, treatments, looks, pacing and metrics.
- `ambient-longform` config overlay: 60–180 min, 8–12s ASL, slower shots, low SFX, continuous ambience, calm narration and chapter cards.
- Config-driven overlay resolution in domain strategy and creative-director readers.
- `channel_init --format ambient-longform`.
- Four sonic identities in section sound policy.
- [NICHE_PRESETS.md](C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/docs/NICHE_PRESETS.md)
- Isolated preset/bootstrap resolver test.

Tests passed:

- `test_domain_portability`
- `test_channel_portability`
- `test_w27_section_sound`
- `test_architecture_regressions`
- `test_creative_director`
- `test_treatment_registry`
- `test_w27_sound_design`
- `test_niche_presets`
- `git diff --check`

`test_channel_projects` was not run because it performs Git branch, worktree, commit and sync writes, conflicting with the work order’s explicit “No git writes” rule.

No runtime state, renders, network calls, installs, autopilot/resume commands or Git writes were performed. Provider availability, licensing and live source qualification remain runtime/episode concerns.