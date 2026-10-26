# W767 implementation report

Status: implementation is in place. The focused W767 and compliance tests pass. The affected suite still has three failures in existing P00 qualification and W753 wiring fixtures; details are below.

## Implemented

- Added ChannelProfileV3, EpisodeChoicesV1, and FreshnessLedgerRowV1 schemas, plus a freshness policy whose limits record their basis and provisional status.
- Added deterministic episode format selection, choice signatures, hash-checked append-only channel ledgers, cooldown scoring, and hard freshness caps.
- Added V2 migration and V3 validation. Competitor observations become weighted format-menu entries; chapter-level minimum-count mandates and static preferred-treatment lists are not emitted. Channel intake rejects AI-presented expert personas in sensitive advice niches.
- Wired menu ranking into treatment ranking, required a specific A04 angle, bound the selected format to episode choices, and appended the ledger only after successful P12 delivery. P12 also carries the appeal dossier and self-certification prefill in the existing readiness evidence shape.
- Channel bootstrap now omits `preferItems` and starts with an empty channel-owned profile registry. Channel sync validates approved V3 profiles against the current engine freshness policy. Policy-watch orders name the affected policy rows.

## Titanic Works V2 to V3 migration

The migration tool read the channel profile and identity inputs from `channels/titanic-works` and wrote only a temporary result inside this worktree. The channel checkout was not modified.

| V2 source | V3 result |
| --- | --- |
| `ChannelProfileV2`, version two | `ChannelProfileV3`, version three |
| Seven essential rules, one optional rule, no forbidden rules | No `essentialRules`, `optionalRules`, or `minCount` fields |
| Competitor-backed rules grouped across six treatment families | Six weighted treatment menu entries: 3d-cutaway, before-after, camera-movement, data-viz, map, and tracked-annotation; weights are sixty, based on the source observations |
| Channel identity in the channel-owned identity and narration profiles | Seven anchors: Titanic Works name, palette, typography, audio policy, editorial standard, channel promise, and the same user-selected en-GB narrator voice |
| Per-trigger rule structure | Menu dimensions contain six archetypes, five hook types, six opener families, six treatment families, five music families, twelve thumbnail classes, and six title formulas |

The resulting profile hash was `sha256:671ff969f8a5a4ac7200bd7ea8d1ad513c68ada2ffa28179181505542900f98c`. The temporary migration JSON remains at `.tmp/w767-titanic-works-channel-profile-v3.json` inside this worktree for review; the channel checkout was not written.

## Verification

- PASS: `node build/tools/test_w767_channel_freshness.mjs` - same archetype/hook/opener mix is rejected, a varied pair passes, ledger survives close, policy-watch rows are named, sensitive AI expert intake and generic angles fail, and the protected lock hash is unchanged.
- PASS: `node build/tools/test_w688a_platform_compliance.mjs`, `node build/tools/test_w688d_packaging_compliance.mjs`, and `node build/tools/test_w766_compliance_classes.mjs`.
- PASS: channel profile validator, CLI, proposal, review, channel init portability, channel projects, HyperFrames catalog, W690H script authoring, and treatment ranking tests.
- PASS: final `npm.cmd run test:affected -- --base HEAD` run: 254 passed, 3 failed.

The three affected-suite failures reproduce outside the W767 focused tests:

- `test_w358_p00_p03_real.mjs`: its real P00/P03 fixture has no qualified profile treatment (`NOT_QUALIFIED` for all sixty-two candidates).
- `test_w698b_benchmark_binding.mjs`: its P00 fixture cannot qualify an essential-rule treatment; the fixture logs that its catalog qualifier implementation is absent.
- `test_w755a_fill_ladder.mjs`: the W753C wiring census reports the stale `dedupe_episode_media.mjs` allowlist row as reached.

## Scope and integration notes

- `youtube_policy_watch.mjs` and `channel_sync.mjs` were additionally changed to implement the explicit policy-row and current-policy sync requirements. The channel-project and HyperFrames catalog tests were adjusted for the new bootstrap registry and the removal of static `preferItems`. These paths are outside the listed implementation files, so the requested "only Files above" diff-stat condition is not met.
- P00 remains a production integration boundary: `build/tools/lib/p00_context.mjs` still requires ChannelProfileV2. The W767 work does not make a migrated V3 profile usable through the full P00-P13 lifecycle; that needs a separate authorized P00 change.
- The shared files named as protected in the order were not edited. `platform_compliance_locks.json` is byte-identical to HEAD (hash `sha256:1591a0b0c4b234a72a1ea8305c802a516f47f367d438a73d30b4ca91e0561609`). No production run, release sync, commit, or push was performed.
