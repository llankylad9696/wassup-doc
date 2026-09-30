# Work order W179-TERMINAL-VERIFY-7 - last 7 S15 verifier refusals; prove the FULL S15 loop on current live state

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W179` (HEAD = shipped engine incl. W178). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; copy its CURRENT non-media state into `.worktrees/W179/.tmp/shadow/`. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates; never weaken verifier truthfulness.

## Live evidence (2026-09-30 ~14:05Z, engine incl. W178)
S15 worked its review queue (one mixed-provider rate-limit deferral until 14:00Z), then the job went {"status":"failed-nonretryable","stage":"S15","reason":"terminal-review-quality-verification-failed"}. Latest MEDIA REVIEW REFUSED block in channel build/runtime/autopilot_watch.stderr.log:
- 5 x "shortlist must contain exactly the top 5 current candidate IDs" (e.g. b_ba25a9df99d0_shot004_open-media, b_3b046e83d036_shot001..003_open-media)
- 2 x "strict role-floor source evidence is still missing" (b_0b5d143614a3_shot004_stock, b_ba25a9df99d0_shot002_stock)
Likely: W175 topic-pool entries extend a shortlist beyond the verifier's "exactly top 5" rule; and evidence-role beats resolved without the strict-floor source evidence record (should fall to the next rung instead).

## Tasks
1. Reproduce on the current copy with build/tools/shadow_s15.mjs INCLUDING the terminal verification step that produced terminal-review-quality-verification-failed (extend the harness if it stops earlier; stub queued reviews with ledger verdicts, or with deterministic stub verdicts clearly marked as shadow-only).
2. Fix both classes in producer/verifier consistently: the shortlist contract must account for topic-pool additions (e.g. top-5 per allocation plus declared, hash-bound pool entries), and an evidence beat lacking strict-floor source evidence must go down the ladder rather than be recorded as resolved.
3. Also audit (read-only) every remaining S15-S18 verifier/gate rule against the W166-W178 ladder outputs and list any other rule the new states could violate downstream (S16 apply, S17 generated residuals, S18 census). Fix the ones that would block Video 1; report the rest.
4. Shadow must PASS the terminal verification and show S16 claimable (supervisor_probe on the copy). Report rung mix and moving-footage share.

## Acceptance
Shadow reproduce-then-pass summary, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, execution blueprint test, defect ledger row. Last line exactly `W179-READY-TO-SHIP: yes` or `W179-READY-TO-SHIP: no`.
