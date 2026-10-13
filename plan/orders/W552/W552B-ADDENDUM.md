# W552B addendum (apply on top of W552 in its worktree): channel-specific "enough"

Kind: complex

START FROM: current HEAD (W552 0a977b7 and W554 are on main).
HISTORY: (read, do not redo) W552 order + report; DECISIONS W552B (user verbatim 2026-10-13); media_role_policy.mjs
resolveVisualMixTargets/assessVisualMix (channel mix targets with provenance); visual_fill_priority.mjs; W199 checks read
resolved values, never duplicated literals.
Do:
1. Need per requirement also depends on media kind: count candidates per kind (moving footage, real still, designed/motion
   graphic route, generated) using the same classification assessVisualMix uses; a slot whose row or channel mix requires
   moving footage is not met by stills alone.
2. Episode-level: P04 may hand off "complete" only when the projected allocation (best candidate per slot) meets the
   channel's resolved targets (minimumRealVisualShare, minimumMovingFootageShare, maximumDesignedShare,
   maximumGeneratedShare, maxEvidenceCardShare); otherwise widen the slots that move the mix toward target first (e.g.
   footage-capable providers for slots lacking footage). At the wall budget, write P04_MIX_GAP rows with the shortfall.
3. Read targets only via resolveVisualMixTargets (no literals); a missing target fails closed.
4. Tests: a channel with a higher footage target needs more footage before closing; Titanic Works targets resolve from
   byChannel; stills-only does not close a footage-required slot; mix-driven widening order; typed mix gap at budget.
Acceptance: W552's list plus test_visual_fill_priority.mjs and test_media_role_policy*.mjs (whatever exists).

Ownership: build/tools/lib/p04_demand.mjs, build/tools/p04_discovery.mjs (demand call sites), build/config/p04_demand.json, media_role_policy.mjs (read-only use; classification helper export if needed), new tests. No network. Do NOT run a ship.
