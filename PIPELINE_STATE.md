# PIPELINE STATE — Grocery Verdict

## Current position

- **Authoritative 2026-08-15 position:** EP002 is the live Phase 3.5 canary. Its persistent job
  has valid S09-S11 evidence; all recorded supervisor, lease, preflight and candidate worker PIDs
  are dead. EP900 state below is historical and must not be used as the live cursor.
- Root cause: the schema-v3 media preflight could stamp PASS when all 17 relevant live probes
  failed because mutual provider redundancy made every provider individually non-essential.
  S12 then consumed no viable route and the terminal job could not claim the later refresh.
- A bounded protected repair now fails closed on collective coverage, binds schema-v4 stamps to
  the episode/current plan/current prior batch/live route set, refreshes the canonical preflight
  immediately before S12, and permits this exact historical S12 failure one recovery only after
  a newer user-approved engine commit. The supervisor also refreshes the derived cursor before
  and after every executable boundary without repeating a completed producer. Protected regression
  suites pass.
- User reapproved the first repair at `e974002` on 2026-08-15T08:07:34Z. The live canary then
  correctly refused a false PASS when its sandboxed provider probes had no collective coverage.
  An unsandboxed Wikimedia probe returned HTTP 200, proving that total outage was the restricted
  task network rather than the user's machine.
- That run exposed a second protected defect: S08 and the S12 refresh shared the journal identity
  `media-provider-preflight`, so S12 failures were charged to S08 and rewound the cursor. The
  watcher was stopped before further work. The repair now gives S08/S12 immutable distinct routes,
  excludes the legacy ambiguous alias, and binds retry counters to the protected workflow identity.
- **Current stop:** commit this second repair, then the user must reapprove the changed HARDCODED
  baseline. No agent may run that reapproval. After reapproval, resume with real network authority only through
  `npm.cmd run autopilot -- --watch`; never hand-edit the job, cursor, journal or preflight stamp.
- `build/episode_cursor.json` now identifies EP002/S08; the EP002 job plus its episode-bound S09-S11
  attestations remain the live evidence until the new S08 route passes and recovery advances to S12.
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
- [2026-08-11 16:43] STEP DONE [codex-supervisor]: transcribe TH_Converted.mp3 (assemblyai-v2) — 15 segments (auto: tool-verified)
- [2026-08-11 17:22] STEP DONE [codex-supervisor]: transcribe TH_Converted.mp3 (assemblyai-v2) — 15 segments (auto: tool-verified)
- [2026-08-11 17:53] STEP DONE [codex-supervisor]: transcribe TH_Converted.mp3 (assemblyai-v2) — 15 segments (auto: tool-verified)
- [2026-08-14 19:48] STEP DONE [codex-supervisor]: transcribe TH_Converted.mp3 (assemblyai-v2) — 18 segments (auto: tool-verified)
