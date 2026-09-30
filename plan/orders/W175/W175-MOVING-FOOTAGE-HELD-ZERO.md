# Work order W175-MOVING-FOOTAGE-HELD-ZERO — S15 now verifies, but the mix is 2% moving footage and 75 beats held

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W175` (HEAD incl. W174). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; copy non-media state into `.worktrees/W175/.tmp/shadow/` and use `build/tools/shadow_s15.mjs` (W174) as the proof harness. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim): "make sure this is hard wired to always be the case for this video and all future videos". Protected edits authorized; never re-pin gates; never weaken verifier truthfulness.

## Evidence (plan/orders/W174/W174.report.md shadow on copied live state)
Rung mix over 235 allocations: bounded widening 52, still-motion 44, narrative b-roll 2, designed registry 62, held 75, generated 0. Moving-footage share 2.13% (band is 20%). 67 systemic gaps left for further sourcing. W170 projected 127/168 narrative beats with eligible topic-pool clips (337 clip/allocation pairs) — yet only 2 narrative-broll picks landed.

## Tasks
1. Trace why the W170 legacy topic pool did not produce narrative-broll picks live: were the 337 pairs never sent for review (queue cap, deferral, frontier filter, sealed batch scope), reviewed and rejected (which reasons), or reviewed but dropped by assignment (reuse limits MAX_ASSET_REUSE 3 / MIN_REUSE_GAP 4)? Use the copied review ledgers. Fix the actual cause.
2. Held must reach zero at episode end: every held beat continues down the ladder automatically within the bounded loop (still-motion from reviewed stills, content-matched designed registry treatment through treatment_planner variety guards, generated last for narrative beats) — no terminal "held". Enforce with a test.
3. Moving-footage band: when below band and unreviewed topic-pool clips exist for narrative beats, S15 must queue their review (Flash Lite / qualified Live overflow; bounded, resumable, reusing ledger verdicts) before accepting still/designed fills for those beats.
4. Shadow proof on copied state: history:review PASS, held = 0 (clips needing new reviews may be reported as "queued-for-review" in the offline run; count them), and projected moving-footage share if queued reviews pass at the observed pass rate.

## Acceptance
Shadow summary, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, execution blueprint test, defect ledger rows. Last line exactly `W175-READY-TO-SHIP: yes` or `W175-READY-TO-SHIP: no`.
