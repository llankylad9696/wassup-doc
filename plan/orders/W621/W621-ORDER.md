# W621 Hero scene reuse: one verified long video serves several beats through distinct scenes

Kind: complex

START FROM: HEAD after W620 parts 1-2 (director-built 2026-10-16). Read DECISIONS "Archive-first sourcing" and W620 report.md.
HISTORY: (read, do not redo) W620 delivered abstract data/map coverage and breadth-first P05 waves; hero reuse was split out because it
touches P07 allocation. The retention contract (lib/adaptive_contract.mjs) caps exactAssetReuseMax at 2 with callbackMinSpacingSec 60;
P05 verdicts carry bestScenes (scene indexes and time ranges) for long videos; storyboard.mjs counts uses per media file.
Do:
1. P07 allocation identity: a use is (asset, scene time range), not just the asset. Distinct non-overlapping bestScenes of one accepted
   long video count as distinct shots; the same range is reused at most exactAssetReuseMax times with callbackMinSpacingSec spacing.
2. A still serves several beats only through distinct recorded crops/motion (allocation records the crop/motion); otherwise the
   current exact-reuse cap applies.
3. The P10/P12 repetition checks read the same (asset, range/crop) identity so a legitimate distinct-scene reuse is not flagged and an
   exact repeat still is.
4. Fixture tests; rule_registry row hero-scene-reuse.
Ownership: p07_allocate.mjs and its allocation lib, storyboard.mjs use counting, the P10/P12 repetition predicate only, their tests,
rule_registry (one row). No live channel, no ship.
Acceptance: node --check; changed tests alone; test_p07*; test_rule_registry; test_architecture_regressions;
`npm run test:affected -- --base HEAD` summary in report.md.
