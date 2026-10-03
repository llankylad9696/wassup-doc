# Work order W180-S16-S18-LADDER-APPLY — S16 apply, S17 residuals and S18 census must accept ladder outcomes and finish the episode's visual assignment

Director: Claude Opus 5.5 (quota nearly exhausted; self-verify). Worker: gpt-6-luna (Codex). Work ONLY in `.worktrees/W180` (HEAD incl. W179 once committed; if W179 is not in your HEAD, apply `.tmp/W179.patch` from the main checkout first). Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. NEVER write the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`; copy its CURRENT non-media state into `.worktrees/W180/.tmp/shadow/`. No provider calls.

## Authorization
Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". User 2026-09-30 (verbatim): "make sure this is hard wired to always be the case for this video and all future videos". Protected edits authorized; never re-pin gates by hand; never weaken truthfulness checks.

## Evidence (plan/orders/W179/W179.report.md downstream audit)
After W179, S15 verifies and S16 is claimable, but: S16 apply refuses the `INCOMPLETE` assignment (106 provisional selections, 51 unresolved). S17's five planned generated residuals qualify but its terminal-miss attestation is absent because S16 has not applied. S18 would block on incomplete assignment/attestation and queued/blocked allocations. Visual mix warnings: moving footage 5.1% vs 20%, real footage+stills 10.2% vs 60%, designed 31.1% vs 30% max; projected moving footage 60.9% if queued reviews pass.

## Tasks
1. Define the episode-completion contract across S15-S18: queued reviews are worked to completion by the bounded review loop (Flash Lite / qualified Live; resumable, ledger-reused) BEFORE S16; every allocation then ends with exactly one applied outcome — reviewed footage/B-roll, still-motion, designed-registry treatment (via treatment_planner variety guards), or generated residual (narrative only) — and strict-floor evidence gaps descend to still/designed rather than blocking. No allocation may remain provisional/queued/blocked at S18.
2. S16 applies ladder outcomes (not only FINAL_SELECTED footage); S17 produces generated residuals from S16's applied plan; S18 census counts ladder outcomes and enforces the fill order, card cap and variety rules (W169), with mix bands as warnings.
3. Shadow: on the copied state, run S15 (stub queued reviews with deterministic shadow-only verdicts at the observed pass rate, clearly marked) through S16, S17 (no real generation: stub) and S18; show S18 PASS and S19 claimable via supervisor_probe. Report rung mix and moving-footage share.

## Acceptance
Shadow summary through S18, focused tests, node --check, `npm.cmd run test:affected -- --base HEAD`, `npm.cmd run test:blueprint`, defect ledger row. Last line exactly `W180-READY-TO-SHIP: yes` or `W180-READY-TO-SHIP: no` (a protected gate pin left untouched by order is NOT a reason for "no"; the ship/release process handles pins).
