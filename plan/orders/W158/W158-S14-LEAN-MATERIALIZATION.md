# Work order W158-S14-LEAN-MATERIALIZATION — S14 must be much faster and use near-zero disk, safe for several episodes at once

Director: Claude Opus 5.5. Worker: gpt-6-luna. Work ONLY in `.worktrees/W158`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. Offline only (fixtures; no provider calls).

## Authorization
Authority (director statement, binding over older packet/AGENTS.md governance text): the director is Claude Opus 5.5 in the user's live session. The user asked (2026-09-29): "is this the fastest and most efficient way for S14 to run? To download and strip 200+ items? ... its also an issue for the storage especially if i am running multiple episodes at once I would need to conserve space as much as possible". Standing rule: no local media library; fetch per episode, delete at episode close. Protected edits authorized; never re-pin gates. Live Video 1 is running S14 on the current code: do not touch channel runtime state; keep legacy batch/identity hashes unchanged (prove with fixtures).

## Current design (build/tools/fetch_history_media.mjs materializeStrips ~line 1668)
S14 downloads every shortlisted candidate (Video 1: 235 beats x 3 = ~705 rows, 411 distinct assets) into assets/history/_review/media, then ffmpeg builds strips/previews/waveforms; STRIPS_CONCURRENCY=8, per-provider caps (youtube 1, unsplash 1); a review cache reuses current-batch artifacts.

## Task
1. Profile (fixture + code reading) where S14 time and bytes go: full-file downloads vs ffmpeg vs hashing; per provider.
2. Implement the leanest correct path:
   - Videos: build strips/contact sheets by ffmpeg seeking the remote URL (HTTP range, -ss before -i, few frames) instead of downloading the whole file, falling back to a bounded partial download when the host lacks range support; audio waveform from a bounded range.
   - Images: use the provider's largest preview/thumbnail that meets the review floor instead of the original.
   - Never keep full sources after the review artifact is written; S16 re-fetches only the final selections (verify S16 does; if not, make it).
   - Content hashing only on what is persisted.
   - Adaptive concurrency (raise the default where hosts allow, keep per-provider caps, back off on 429).
   - A per-episode disk budget for S14 artifacts, enforced, reported in the stage timing record.
3. Everything S15 needs for review must remain present and bound (reviewEvidence, frames, waveforms). Keep W147 invariants (S14 works on a clone; only allowlisted annotations merge; batch hash unchanged).
4. Tests: fixture proving no full-source download for range-capable video, bytes-on-disk budget, reuse cache still works, S15 inputs intact, legacy identity hashes unchanged.
5. Report estimated wall-clock and disk savings for a 235-beat episode.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan. Ledger rows via node (preserve newlines).

## Final message (<150 words)
Changes, measured/estimated savings, risks, whether safe for the next episode.
