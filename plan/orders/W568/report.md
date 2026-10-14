**W568 is implemented in this worktree; no commit was made.**

The former Claude CLI call sites now behave as follows:

- `callClaudeLocal` uses the logged-in desktop session bridge only. CLI spawning, cooldown handling, and the `bridge:false` opt-out are removed.
- `llm_client`, the editorial dispatcher, and placement advisory calls use that bridge. The editorial dispatcher treats desktop unavailability as capacity deferral and uses the configured Sol fallback when available.
- Channel doctor, capability refresh, and maintenance catalog checks use bridge registration status in place of CLI probes.

The bridge verifies local image paths and SHA-256 hashes before filing. Image hashes are part of request identity; pending requests record estimated input tokens, and `pending-groups` batches them by model. The estimate is `ceil(text characters / 3.5) + sum(min(1600, ceil(width × height / 750)))`. Requests above **90,000** estimated input tokens are refused before filing, keeping Haiku requests below the 100,000-token band.

`claude-desktop-unavailable` is retryable with a five-minute retry interval and a bridge request ID. It has the same **transient/backoff** failure-policy class as `claude-usage-limit`; editorial work pauses if its configured options are exhausted.

**Checks:** `node --check` passed for every changed JavaScript file, and changed JSON parsed. The bridge, W22C provider, new desktop-only, rule-registry, architecture, editorial options, editorial provenance, and P supervisor tests passed. `npm run test:affected -- --base HEAD` could not select tests because Git returned `spawnSync git EPERM`; the relevant tests were run directly.