# W06 L4 historical proof

`run_w06_historical_l4_bound.mjs` and `historical_l4_conformance.mjs` preserve the
W06 proof bound to commit `a01d1801e12a9681d388d124cdacc1d9901a5525`. The runner
overlays the W06 report evidence into a disposable historical worktree. This is
provenance for that old order only; it is intentionally outside `engine-tests/`,
`engine/tests/`, and the protected release test discovery paths.
