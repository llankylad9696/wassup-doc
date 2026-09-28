Completed W141 in `.worktrees/W141`; no commit made.

- Registered emitted classifications, including `stale-reconciliation-provider-budget` as `input-config`. The audit now checks classification fields, supervisor `stop(...)` literals, and `failure(...)` helper outputs.
- Unknown blocks record the engine tree hash. A newer adopted release admits one stage re-evaluation; a repeated unknown result parks on that release. Legacy hashless blocks get one migration re-evaluation.
- A read-only copy of Video 1’s job was tested in OS temp: same release stayed parked; a newer release admitted re-evaluation. After W141 is adopted, Video 1 can rerun S12.

`node --check`, all requested focused tests, and `npm.cmd run test:affected -- --base HEAD` passed. The affected-test report also listed `.codex/control-packet.json` as unmapped; I left it untouched.