Implemented W104-C in `.worktrees/W104C`: added entity-first pool harvesting with deterministic provider/pass jobs, allocation lineage, typed defers, resumable checkpoints, and complete-batch publication gating. Pool inventory remains metadata-only, and the frozen selector is still disabled.

The focused suite passes (6 tests). It pins legacy batch identities and artifact bytes, and checks journal evidence and recovery fingerprint. All changed JavaScript files pass `node --check`; rule registry and execution blueprint tests pass.

`test:affected` is blocked by an architecture-regression failure on unchanged `build/fixtures/orders/W37/W37-ADAPT.report.md:20`, which contains `EP002`. The pre-existing control-packet modification was left untouched.