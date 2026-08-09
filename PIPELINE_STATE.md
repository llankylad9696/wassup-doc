# PIPELINE STATE — Grocery Verdict

## Current position

- Phase 3.4 is accepted at **HEAD `e2d9241`** with the approved 244-file protected baseline and persistent zero-touch autopilot runtime.
- EP900 remains a synthetic fixture: last valid S18, first required S19. It must not be advanced and is intentionally not the Phase 3.5 production canary.
- Normal runtime front door is `npm.cmd run autopilot -- --watch`, not a manual mode declaration. The next engineering/operational milestone is the Phase 3.5 fresh-job zero-touch canary; it has not run.

- Episode in flight: **EP900 (synthetic fixture)** — media selection accepted, `media:census`
  READY 26/26, blocked before `media:geometry` on the `build/data.mjs` autonomy bridge. This line
  read "idle" until 2026-08-09; it was stale.
- Cross-agent handoff (volatile position, accepted work, current blocker, next exact action, and
  the Codex/Sol invocation policy): **`CROSS_AGENT_HANDOFF.md`**. It is the copy-paste block for
  resuming in a different agent session; it references the doctrine files rather than restating
  them.
- Resume front door for either agent: `CONTINUE_HERE.md`. It points to every mandatory
  doctrine/state file and the generated cursor's stage-specific `contextFiles.requiredNow`.
- Exact cross-agent execution contract:
  `PRODUCTION_EXECUTION_BLUEPRINT.md` with machine-readable stage graph at
  `production/EXECUTION_MAP.json`. Claude and Codex must use these before attempting the
  next stage; no stage may be inferred from chat context.
- Historical manual next-command entry superseded by the persistent autopilot front door above.

## Live log (machine-appended)

- [2026-08-06T19:20:00.000Z] RESET [user-shell]: EP001 build artifacts cleared manually.
  EP001 was never accepted, so the acceptance-gated destructive reset path in
  `reset_episode.mjs` was unavailable by design (it requires a stage-bound grant issued by
  `final_acceptance.mjs` after two separate user confirmations). The deletion scope was
  therefore taken verbatim from that same tool's `--dry --json-plan` output — 32 items,
  16.4 MB — rather than hand-listed, so the manual clear and the real reset agree on what
  counts as episode state.
  - Preserved OUTSIDE the repo at `../WassupDoc-EP001-preserved`: the narration master
    (`TH_Converted.mp3`), the eight per-chapter narration slices, `YOUTUBE_METADATA.md`,
    and a copy of `scripts/EP001`. Regenerating the audio costs TTS quota, and the metadata
    was hand-authored; neither is derivable from what remains.
  - Retained IN place: `scripts/EP001/` (script, beats, sources, entities, pronunciations),
    `build/intelligence/channel_profile.json`, and the owned SFX cues named by `gen.mjs`.
  - No local archive inside the repo, per the accepted-episode reset doctrine.
