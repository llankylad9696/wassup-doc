# W571 — episode clear requires user confirmation

Status: implemented in W571; no commit, release, live-channel action, or publication performed.

## Authorization and clear command

`npm run episode:clear -- EP### --statement "<verbatim user statement saying safe to clear>"`

The command requires current delivery completion and project close for the named episode, refuses a different active episode, and prints the exact keep/remove manifest before deleting. It then writes `build/runtime/episode_clear/<EP>.json` with the verbatim statement, its SHA-256, the episode, the final MP4 SHA-256, and confirmation time. The record is valid only while those statement and final-video hashes match. A retry accepts only the same valid statement and final video. The clear reuses `reset_episode.mjs` and its contained, link-safe deletion primitive; its dry preview and execution take the same clear route. The stage wrapper keeps its active capability while reset removes the old episode journal history.

## Former automatic deletion paths

| Path | New behavior before confirmation |
| --- | --- |
| Supervisor S30 close in `autopilot_supervisor.mjs` | Records delivery completion and `RETAINED_AWAITING_CLEAR`; no `consumeThenEvict` or `purgeEpisodeMedia`. |
| P13 in `p_delivery_adapters.mjs` | Verifies P12 delivery and frozen chapter hashes, writes close/retention receipts with `RETAINED_AWAITING_CLEAR` and zero removed paths. Chapter renders, run media, and checkpoints remain. The P13 gate validates this state. |
| Legacy `project_close.mjs` | Validates delivery, revokes delegation, and writes close metadata; no transient or broad media purge. |
| `autopilot.mjs`, supervisor, and `channel_sync.mjs` terminal sweeps | Their shared `purgeTerminalEpisodeMedia` hook returns `NOT_AUTHORIZED` with a reason for unconfirmed episodes. `stale_state.mjs` journals `retained-not-authorized`; lock and debris cleanup remains available. |
| `disk_budget.mjs` pressure and lifetime eviction, plus the stage-runner post-delivery hooks | Unconfirmed episode entries are ineligible; ambiguous episode review caches are retained. Shared, non-episode caches are considered first. Insufficient capacity is typed `NOT_AUTHORIZED_EPISODE_MEDIA`; episode lifetime eviction records `NOT_AUTHORIZED` and a reason. The delivery-verify and project-close post-success eviction hooks were removed. |
| `purgeEpisodeMedia`, `purgeTransientEpisodeMedia`, `purgeP13RunMedia`, and the legacy `finalizeP13Retention` caller | The deletion primitives require the same episode/final-video clear record. `purgeEpisodeMedia` restricts shared-folder deletion to episode-named or episode-bound paths and protects package-bound final thumbnails. |
| `reset_episode.mjs` | Destructive reset requires the clear record, including on its older grant route. `--clear-authorized` is used only by the reviewed command. |

## Confirmed-clear manifest

The command prints a JSON `keep` array and `remove` array with exact paths and reasons. Existing keep paths are the final MP4; `YOUTUBE.md`, `chapters.json`, `youtube_metadata.json`, optional episode metadata and rights JSON; final thumbnail image paths named by the thumbnail package and `thumbnails/package.json`; delivery verification/completion, project close, final metadata pass and retention-receipt JSON; and the clear authorization record. Thumbnail previews in the same directory are removed. The final video is hashed before the authorization record is written and checked again by every gated deletion path.

The remove manifest includes episode video work/renders/chapters/upload masters, run-scoped P-stage media and checkpoints, episode media/audio stems and cache paths, candidate/review files bound to the episode, generated/selected assets, episode task-cache entries, old authoring/build state, and the episode's job/reservation records. A missing or malformed source plan or unsafe link fails closed. Shared channel media-memory ledgers, provider rate/cooldown and provider cache, media-library metadata/refetch recipes, owned SFX, and project infrastructure are outside this deletion set. Media in shared folders without a trustworthy episode identity is retained rather than attributed to the confirmed episode by guesswork.

## Validation

| Check | Result |
| --- | --- |
| `node --check` on all 22 changed/new `.mjs` files; JSON parse on changed JSON | PASS |
| `node build/tools/test_episode_clear_gate.mjs` | PASS; includes the actual P13 adapter fixture asserting run media, chapter render and freeze checkpoint survive P13 |
| `node build/tools/test_w545_cleanup.mjs` | PASS |
| `node build/tools/test_no_local_media_retention.mjs` | PASS for media rules; its Git-initialized stale-sweep fixture skipped because `git init` returned `EPERM` |
| `node build/tools/test_rule_registry.mjs` | PASS; new enforced `episode-clear-requires-user-confirmation` row |
| `node build/tools/test_architecture_regressions.mjs` | PASS |
| Related disk-budget, P13 purge, delivery-quality, zero-touch-delivery, and P-supervisor tests | PASS |
| `npm.cmd run test:affected -- --base HEAD` | Could not enumerate changed paths: `spawnSync git EPERM` from `git diff --name-only -z HEAD` |

`build/config/affected_tests.json` retains CRLF line endings. The actual destructive clear was not run in this worktree: the command requires a completed episode and an adopted gate manifest, and this order forbids a ship or live-channel action.
