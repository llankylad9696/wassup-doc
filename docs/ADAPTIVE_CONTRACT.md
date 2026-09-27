# Adaptive production contract

`build/tools/lib/adaptive_contract.mjs` resolves section-specific creative limits for the current channel and episode. `creative_director.mjs` persists the result with provenance, policy hashes, and a contract hash in the creative contract. Consumers load that persisted result through the shared module; they do not invent a separate set of section limits.

## Resolution inputs

The resolver layers the registered domain strategy and format overlay, weighted style profiles, available competitor EDIT_DNA, channel overrides and channel standards, then project or episode overrides. It applies bounded audience modifiers and safety ceilings, fills missing values from global defaults, and records provenance. Unknown domain strategies fail closed. A missing required channel standards file also fails closed.

The resolved contract includes per-section production limits and episode-wide limits used by storyboard, treatment, narration, and audio consumers. The exact values come from the current registered strategy, profiles, channel standards, and applicable overrides; this document does not publish fixture numbers as universal defaults.

## Enforcement and evidence

- `build/tools/lib/adaptive_contract.mjs` owns resolution, provenance, persisted-contract loading, treatment-family checks, storyboard checks, and transition selection.
- `build/tools/lib/creative_director.mjs`, `treatment_planner.mjs`, `storyboard.mjs`, `author_storyboard_draft.mjs`, and `storyboard_advisor.mjs` consume the resolved values for creative planning and validation.
- Music, ambience, SFX, mixing, narration, and retention consumers import the same resolver or load the persisted contract.
- A missing resolved contract at a lock boundary is a typed finding. Findings are resolved at the owning producer; validators and safety ceilings are not weakened to make an old contract pass.

Current source of truth: `build/tools/lib/adaptive_contract.mjs`, `build/config/domain_strategies.json`, `build/config/style_profile_registry.json`, the registered style profiles, and the policy files hashed by the resolver. The superseded 2026-08 text is preserved at `archive/docs/2026-09-27/ADAPTIVE_CONTRACT.md`.
