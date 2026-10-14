# W571 Nothing episode-scoped is deleted until the user confirms "safe to clear"; the confirmed clear keeps metadata, thumbnail(s), final video

Kind: complex

START FROM: current HEAD (e9cf04d or later).
HISTORY: (read, do not redo) DECISIONS row W569 (user verbatim, two statements: "every stage and step should save and cache from
beginning to end until an episode is marked complete then it can reset everything and prepare for the next episode leaving only
the metadata infromation, thumbnail and final video" and "well it shouldn't clear the run until i confirm because we may need to
change 1 thing and instead of redoing the full episode it can go in and change that one thing and re render so only after I say
yes safe to clear should it clear"). The W569 audit plan/orders/W569/report.md section 2 lists every automatic deletion path with
citations - use it as the work list: autopilot_supervisor.mjs S30 close (consumeThenEvict + purgeEpisodeMedia ~7463-7484),
p_delivery_adapters.mjs P13 cleanup (~337-363), project_close.mjs, purgeTerminalEpisodeMedia callers (autopilot.mjs ~433,
autopilot_supervisor.mjs ~6713, channel_sync.mjs ~200, stale_state.mjs ~606-629), disk_budget.mjs eviction (~410-494),
reset_episode.mjs (two-confirmation grant, keeps only the final MP4). Rule no-local-media-library still applies after the clear.
Authority quotes rule (build/tools/CLAUDE.md): a delegated authority record carries the exact user statement and its hash.

Do:
1. One gate: a durable per-episode clear authorization record (e.g. build/runtime/episode_clear/<EP>.json) holding the exact user
   chat statement, its sha256, the episode, the final-video sha256 it covers and a timestamp. Every path in report section 2 that
   deletes episode-scoped media/runtime must refuse to delete without a matching record (typed NOT_AUTHORIZED / skip with a logged
   reason - never a silent skip that reports success). P13 and S30 still verify and record delivery/close, but delete nothing.
   Stale-state sweeps keep their lock/debris cleanup; only their episode-media purge is gated. Disk-budget eviction must not
   evict episode-scoped items of an unconfirmed episode (non-episode caches first; else a typed deferral).
2. The confirmed clear: one command (npm script wrapped like the others, e.g. `npm run episode:clear -- EP### --statement "<verbatim>"`)
   that previews the exact keep/remove manifest, then (with the record) removes all episode runtime, caches and working media and
   keeps exactly: the final video, the final metadata (title/description/chapters/tags + delivery/close metadata JSON), the final
   thumbnail image(s) with their metadata, and the shared cross-episode items the report lists (channel media memory, provider
   rate/cooldown state, media-library metadata/recipes, owned SFX, provider cache, project infrastructure). Reuse reset_episode's
   safe-deletion code (no link following, inside-repo checks) rather than a second copy; extend its keep set.
3. A targeted change after delivery must stay possible while unconfirmed: nothing a P11 subset rerender or a P08/P07 asset swap
   needs is removed by P12/P13. Add a test that runs the P13 adapter on a fixture and asserts the run media, chapter renders and
   checkpoints still exist afterwards.
4. Rule registry row "episode-clear-requires-user-confirmation" with its enforcing test (new test_episode_clear_gate.mjs: every
   gated path refuses without the record; the clear keeps exactly the keep set; P13 deletes nothing).
Ownership: the files in the HISTORY list, a new lib/episode_clear_gate.mjs, package.json (one script), rule_registry.json row,
gate_integrity.mjs registration, affected_tests.json mapping if needed (keep its CRLF line endings), tests (new
test_episode_clear_gate.mjs; update test_w545_cleanup.mjs, test_no_local_media_retention.mjs and any test that asserted the old
automatic purge). No network, do NOT run a ship, do NOT touch the live channel.
Acceptance (run all, report each): node --check every changed file; test_episode_clear_gate.mjs; test_w545_cleanup.mjs;
test_no_local_media_retention.mjs; test_rule_registry.mjs; test_architecture_regressions.mjs; `npm run test:affected -- --base HEAD`
summary (say if git EPERM blocks it).
Report: every former automatic deletion path and its gated behaviour; the keep/remove manifest; the clear command usage.
