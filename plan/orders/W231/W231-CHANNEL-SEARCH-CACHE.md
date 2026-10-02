# Work order W231-CHANNEL-SEARCH-CACHE

Worker: gpt-6-luna. Work ONLY in `.worktrees/W231` (fresh at HEAD). ORDER = W231.

## Authority
This file is the work order. The director (Opus) dispatches it through `plan/tools/lane.sh`, as for W181-W227, under the standing statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". No control-packet entry is required. The packet runtime sidecar only tracks HEAD identity; a packet head that differs from the worktree HEAD is expected and does not block this order. The report format is plain markdown.

## Problem (backlog item 3)
Episodes on the same channel repeat identical provider searches.

## Tasks
- Add a channel-level, metadata-only search-result cache keyed by the full query identity: provider, adapter fingerprint, normalized query, filters and media type, plus a TTL per provider class (archives long, stock shorter).
- Rights and licence data must be re-validated on use, or the cache is bypassed for rights-volatile providers.
- Bind it to the reuse-identity rules (W226 may add a shared helper; if it is not present yet, keep the binding in one place).
- Store only metadata, no media, under the channel runtime directory, with size accounting and eviction.
- Tests cover hit, miss, adapter-change invalidation and TTL expiry.

## Rules
- Never write the live channel `../channels/titanic-works` (read or copy only). No network unless stated. No commits. Never print or persist secret values.
- Acceptance: focused tests, `node --check`, `node build/tools/test_architecture_regressions.mjs`, `node build/tools/test_execution_blueprint.mjs`, and `node build/tools/affected_tests.mjs --base HEAD`.
- No hardcoded episode ids.

End with exactly `W231-READY-TO-SHIP: yes` or `W231-READY-TO-SHIP: no`.
