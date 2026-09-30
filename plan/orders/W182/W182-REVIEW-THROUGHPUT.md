# Work order W182-REVIEW-THROUGHPUT — media review must take minutes, not hours: correct key rotation, concurrency, Live overflow

Worker: gpt-6-luna. Work ONLY in `.worktrees/W182`. Read and follow `plan/orders/_common_auth_20260930.md`. ORDER = W182. Network allowed only for bounded Gemini calls to qualify Live models and measure throughput (at most about 60 small calls total, via the existing client and configured keys; never print keys).

## Facts
19 Gemini keys, each its own quota bucket. Per key: Gemma 4 31B/26B 30 RPM, 16K TPM, 14.4K RPD; Flash Lite 3.5/3.1 15 RPM, 250K TPM, 500 RPD; 3.x Flash 5 RPM, 20 RPD (never bulk); Live (gemini-3.8-live, gemini-3.8-live-extended-thinking, gemini-3.1-flash-live-preview, 2.5 native audio) unlimited RPM/RPD, 65K TPM. Aggregate Flash Lite ceiling about 285 RPM, Gemma about 570 RPM. Yet the live S15 logs (channel build/runtime/autopilot_watch.stderr.log and stdout.log, rate tracker state under build/runtime) show 231 rate-limit hits and 10-40 minute deferrals. W167 made Live config-driven but only 3.1-flash-live-preview is qualified; 3.8 waits for daily maintenance.

## Tasks
1. Measure from live logs and tracker state: actual review calls/min, per-key distribution, 429 causes (RPM vs TPM vs RPD vs predicted), concurrency used. Report before/after.
2. Fix rotation and concurrency: parallel review workers across all keys at about 80% of each key's RPM/TPM, token-aware (image strips are TPM-heavy), least-loaded-key selection, per-key cooldown on 429 without freezing the whole frontier, never a global deferral while any key/model has headroom. Routing: frame-strip review Gemma when within TPM else Flash Lite; video understanding Flash Lite; overflow to qualified Live; 3.x Flash never bulk.
3. Qualify Live now: run the qualifier for gemini-3.8-live and the extended-thinking variant with the bounded network allowance; record per-model qualification in your worktree's build/runtime/maintenance/gemini_live_capabilities.json and state the exact command to run it in the channel. Add a hook so any channel qualifies missing Live models automatically at S08 preflight, not only daily.
4. A simulated-clock test with the real quotas: a 300-item review frontier completes in under 10 minutes; resumable; verdict reuse intact.

## Authorization and rules (shared by W181-W184)
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim excerpt): "I need you to optimise everything, how the keys work and rotatate properly so a review takes minutes not hours, Making sure wall clock time is as low as possible per episode, making sure this system is good for episode to episode channel to channel project to project It needs to be a reliable system that adapts".

Protected edits authorized; never re-pin gates by hand; never weaken truthfulness/rights/secret checks; never print or persist key values. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` (read it, or copy non-media state into your worktree .tmp/shadow/).

Parallel lanes: W181 owns S15-S18 apply/census files; W182 owns LLM client, rate tracker, key pool, review concurrency; W183 owns S19-S30; W184 owns S12 sourcing providers. Stay in your area; if you must touch another area keep the change minimal and say so.

## Acceptance (all)
Focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint` (no hardcoded EP ids in new files; synthetic-fixture tests go on the existing allow-list with a reason), defect ledger row(s). A protected gate pin left untouched is NOT a reason to answer "no". Report concisely. End with exactly one line `<ORDER>-READY-TO-SHIP: yes` or `<ORDER>-READY-TO-SHIP: no`.
