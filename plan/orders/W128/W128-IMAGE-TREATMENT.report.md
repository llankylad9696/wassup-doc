Implemented S18 still-image treatment before S21 storyboard authoring. Eligibility requires a separable subject, at least 960×540 resolution, derivative-permitting rights, and no evidence/document or explicit unaltered requirement. Cutouts and depth maps receive alpha, edge, and 16-bit quality checks; evidence binds their hashes.

Per-beat availability now informs storyboard ranking and the author prompt. The binder verifies real layers before allowing parallax-2.5d, cutout, or depth-driven camera-rig/parallax treatments. Artifacts use W124’s `render-intermediate` class and are purged at S30.

**Verification:** treatment fixtures passed; `test:affected` passed all 48 tests; all 37 protected critical tests passed individually with mutation checks. The critical-suite wrapper itself requires a clean checkout, so it could not launch on this dirty worktree. `git diff --check` passed.

[W128 report](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W128/plan/orders/W128/W128-IMAGE-TREATMENT.report.md>)