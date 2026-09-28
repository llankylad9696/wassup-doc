Built W103’s metadata-only media library with immutable records, a channel-bound atomic index, rebuild support, safe re-fetch recipes, and current-rights validation. S16 episode registrations no longer persist candidate bytes. The W101 pool-first selector remains disabled.

The fixture asserts pre-change S10 and S16 identity hashes; all remained unchanged.

**Verification:** `node --check`, W103 and retention tests, W07 regression, architecture, rule registry, execution blueprint, and `npm.cmd run test:affected -- --base HEAD` all passed; affected suite: 13 tests.

The affected runner reported `.codex/control-packet.json` as a pre-existing unmapped change; I left it untouched. No commits.