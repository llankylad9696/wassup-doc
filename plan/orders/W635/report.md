Implemented W635’s title-safe changes: shared adaptive margins now drive the render CSS, each visual node must contain a safe-zone wrapper, and qualifying pinned-check layout issues produce `TEXT_OUTSIDE_TITLE_SAFE` findings. Added the rule registry entry, affected-test mappings, gate tier, and containment test.

**Verification:** All existing tests importing the changed chapter audit, render adapter, or P11 modules passed, along with `test_rule_registry`, syntax checks, and `git diff --check`.

**Blocked acceptance check:** The new test reaches the real pinned-check call but cannot run it because this checkout lacks HyperFrames `0.8.67` in `node_modules`. The pinned-package guard is at [hyperframes_render_wrapper.mjs](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W635/build/tools/lib/hyperframes_render_wrapper.mjs:13). No check JSON was produced, so the outside-text layout-code assumption remains unverified.

Key changes: [adaptive_contract.mjs](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W635/build/tools/lib/adaptive_contract.mjs:82), [p_render_adapters.mjs](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W635/build/tools/lib/p_render_adapters.mjs:16), [p_chapter_audit.mjs](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W635/build/tools/lib/p_chapter_audit.mjs:21), and [test_title_safe_containment.mjs](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/.worktrees/W635/build/tools/test_title_safe_containment.mjs:1).

No commit was made.