Kind: design
Worker: gpt-6-astra

## Bounded architecture decision

Decide how channel sync receives the exact approved qualification projection required by `production_mode.mjs --adopt-release` at `build/audit/provider_qualification_release.json`, while never copying raw W287 receipts.

## Evidence

W386 design states:
- `build/config/engine_tree_policy.json` excludes this exact artifact from engine-tree identity and admits it to release overlay.
- `build/tools/engine_release.mjs` packages verified projection bytes in qualification-bound release evidence.
- `plan/tools/ship_release.sh` syncs exact bytes, then invokes adoption.

W383 director acceptance now gets through qualification-bound release and channel sync. In the isolated `test_engine_release_train.mjs`, the later `production_mode.mjs --adopt-release` fails at line 514 because the synced channel lacks `build/audit/provider_qualification_release.json` (ENOENT). The fixture `.gitignore` excludes this file. `channel_sync.mjs` overlays paths classified as release artifacts only when present in the tagged commit tree; engine release currently commits only `build/releases/<tree>.<projection>.json`. Release evidence carries the projection in its verified base64 field; `production_mode.mjs` checks installed exact bytes and digest before adoption.

## Decision needed

Choose a fail-closed owner and transport for the projection artifact. Prefer the smallest design that preserves the existing exact artifact-path release policy and tag-bound evidence; state whether the ship release commit and isolated release-train fixture should force-add this exact projection beside the release evidence so existing overlay installs it, or specify a safer exact alternative. Raw receipts must never be committed, overlaid, or embedded. No broad audit allowance, default projection, synthesized bytes, or gate relaxation.

Return compact JSON with:
1. Decision and trust boundary.
2. Exact Luna `Files:` and changes.
3. Named acceptance tests proving release tag binds exact projection bytes, channel receives only the verified projection, adoption succeeds, channel-owned/runtime state remains preserved, and no raw receipt path is published.
4. Any stop condition.

No code edits, provider calls, network use, release/adoption, episode mutation, or raw receipt inspection.
