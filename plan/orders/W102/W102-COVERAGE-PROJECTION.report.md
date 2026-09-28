Implemented W102’s deterministic coverage projection, pool-first binding and validation guards, plus the S09 projection contract. The pool-first selector remains unselectable under W103.

Changed [entity_manifest.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W102/build/tools/lib/entity_manifest.mjs>), [bind_media_plan_intent.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W102/build/tools/bind_media_plan_intent.mjs>), [validate_media_plan.mjs](<C:/Users/munya/Desktop/TQP hyper/Wassup Doc/.worktrees/W102/build/tools/validate_media_plan.mjs>), the S09 contract, coverage tests, and the affected-test and rule registries.

The fixture test proves legacy identities and artifact bytes remain equal, including the stage fingerprint and journal binding.

**Verification:** card acceptance, `node --check`, `npm.cmd run test:affected -- --base HEAD` (13 tests), architecture regressions, rule registry, execution blueprint, and `git diff --check` all passed. The control packet’s pre-existing change was left untouched.