Implemented the W253A archival fixture and test updates, registered the side-lane config in the HARDCODED tier and failure-policy inventory, and provisioned the W103, S12 shadow, and worker test fixtures with the engine files their identity checks require. The preship bootstrap now installs from the lockfile and checks for HyperFrames `0.8.67`.

**Passed:** archival-source tests, worker orchestration, S12 shadow telemetry (six tests), and `git diff --check`.

**Still blocked:** policy and rule-registry tests reach Git subprocesses that fail with `EPERM`; channel-neutral and W103 tests hit the same child-process restriction; SOT cannot launch ffprobe/ffmpeg; pipeline E2E stops at `git rev-parse` before checking HyperFrames. The affected suite on a second clean worktree was not run under the current-checkout-only constraint. HyperFrames is absent in W260, so its resolution remains unverified.

I could not stage or commit: Git was denied permission to create `.git/worktrees/W260/index.lock` because `.git` is read-only in this sandbox. Changes remain uncommitted; no gate re-pin or push was attempted.

SHA256 evidence: failure policy `3573A74F…3650033FB`; rule registry `D482605F…5F88DE06`; archival fixture `0E172B0F…A12F4F23`; W103 fixture test `D9AE7479…26BBB4B1`; S12 shadow test `CE3E22F4…8DB3D31F9`.

W260FIX-READY-TO-SHIP: no