# W569 Audit: every stage/step checkpoints as it goes; nothing is cleared until the user confirms; then keep only metadata, thumbnail(s), final video

Kind: facts

START FROM: current HEAD (7dcee62 or later).
HISTORY: (read, do not redo) DECISIONS row W569 (user verbatim: "every stage and step should save and cache from beginning to
end until an episode is marked complete then it can reset everything and prepare for the next episode leaving only the
metadata infromation, thumbnail and final video" and "well it shouldn't clear the run until i confirm because we may need to
change 1 thing and instead of redoing the full episode it can go in and change that one thing and re render so only after I
say yes safe to clear should it clear"); rule no-local-media-library; build/tools/project_close.mjs (S30 purge after delivery
validation), lib/episode_media_retention.mjs (purgeEpisodeMedia, purgeTransientEpisodeMedia), reset_episode.mjs,
test_w545_cleanup.mjs, test_no_local_media_retention.mjs; stage producers build/tools/p00*..p13*.mjs, lib/checkpoint_store.mjs,
lib/stage_retry_store.mjs, checks_cache (P05), provider_pages (P04), reuse ledger.

Do (read-only; cite file:line for every claim):
1. For each stage P00-P13: what unit of work it checkpoints and when (per unit as completed, or only at stage end); what is
   lost if the process dies mid-stage; whether a rerun reuses completed units. Table with one row per stage, plus a list of
   any step that only saves at the end (the defects).
2. Clearing: every code path that deletes episode media/runtime automatically (project_close S30 purge, transient purges at
   P12/P13, autopilot/maintenance sweeps, stale-state sweeper, disk hygiene). The rule now is: nothing episode-scoped is
   cleared automatically after delivery; clearing runs only after explicit user confirmation. List each automatic path and
   what it removes, with a recommendation.
3. A targeted change after delivery: what is needed to change one beat/asset/line and re-render reusing every other
   checkpoint (which stages re-run, which reuse) - is it possible today, and what blocks it.
4. Confirmed clear: exactly what should be kept (metadata, thumbnail(s), final video) versus removed; what is shared across
   episodes/channels and must NOT be reset (channel media memory metadata, provider rate state, SFX library) with a
   recommendation per item; what reset_episode does today.
Ownership: report only (plan/orders/W569/report.md). No code changes, no network, do NOT touch the live channel.
Acceptance: report.md with the stage table, the automatic-clearing inventory, the targeted-rerender analysis, the
keep/remove list, citations for every row.
