## Implemented

Added the cross-channel SOT contract, per-strategy limits, quote matching, captions, safety decisions, voice isolation, and archival restoration metadata. Grocery’s existing YouTube limits and muted default remain unchanged. The contract is in [SOT_CONTRACT.md](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/docs/SOT_CONTRACT.md>); the policy is in [sot_policy.json](</C:/Users/munya/Desktop/TQP hyper/Wassup Doc/build/config/sot_policy.json>).

Also added the yt-dlp updater and wired section extraction to the project’s `ffmpeg-static` binary. No Phase B files or `host_rate_limiter.mjs` were edited.

## Smoke and tests

- **Internet Archive:** The timed transcript matched “There is no time to lose” at 66.00–68.72s, giving a padded 3.22s window. Extraction returned `SOT_DOWNLOAD_FAILED` after one bounded attempt. No clip was retained, so there are no live LUFS or music measurements. The source is the [Pershing newsreel](https://archive.org/details/1940-06-10_Pershing_Urges_For_Arms_For_The_Allies).
- **YouTube captions:** The [Apollo 11 archive clip](https://www.youtube.com/watch?v=3dugnGpSel4) matched the quote at 164.45–169.63s (5.18s window, score 1.0). Captions were fetched without downloading media. I did not attempt its section download or measure live music reduction.
- **yt-dlp update:** Dry run verified release 2026.08.19 against SHA-256 `66674953fe251b89f4d08c5f0e35e0728679bd67ab3d7d05c0562af101dd3e7a`; metadata smoke passed. The installed binary was unchanged.
- Synthetic isolation measured −17.1 LUFS against −18 target, music-band delta −55.98 dB, and speech-band retention −0.92 dB.
- SOT, updater, isolation, restoration, architecture, and blueprint tests passed. `plan/tools/regress.sh` had 71/72 tests pass; the remaining test could not create a Git worktree because `.git` is read-only.

## Phase B wiring

- **S06:** `validateScriptPackage()` in `validate_script_package.mjs` should validate SOT beats; the authoring path should call `planSotBeat()` before freezing `beats.json`.
- **Storyboard:** `validateBeats()` in `storyboard.mjs` and `lock()` in `storyboard_cycle.mjs` should bind source, window, captions, and manifest hash.
- **Audio:** `mix_final_audio.mjs` should call `isolateSotVoice()` and pass its directive into `buildAudioMixPlan()` and `buildAudioStemPlan()` in `audio_timeline.mjs`.
- **S27:** `llm_review_frames.mjs` should review SOT scene, caption, and credit intent; `audit_semantic_frames.mjs --verify` should validate the result.
- **Maintenance:** Add `await updateYtDlp(root)` to `maintenance_daily.mjs` `runDaily()` when the director wires maintenance.

A YouTube section download needs the `youtube` cooldown class in `host_rate_limiter.mjs`, which is outside the supplied allowed-write list; that scope question is pending. The archive transport failure also requires a new director retry decision before another attempt.