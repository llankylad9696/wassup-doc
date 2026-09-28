# Work order W159-S14-SELF-STALE — S14 must be valid right after it completes; class-b refreshes must not need a human when the user pre-authorized them

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W159`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` to diagnose.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. The user's standing statement (2026-09-28, verbatim): "I authorize Gemini candidate review (S15) and frame review (S27) for all Titanic Works videos and all future videos and projects even from other channels. Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates.

URGENT: live Video 1 is parked on this overnight.

## Evidence (live channel, 2026-09-29 01:14)
- S14 `history-review-artifacts` completed 23:13:12Z (8 min); its journal evidence hash for assets/history/_review/strips still matches now.
- Immediately after, the supervisor resolved S14 as COMPLETED_STALE (phaseSteps S14->S14), default cause `review-artifact-materialization` (class b), and stopped: failed-nonretryable `stale-reconciliation-provider-budget` ("requires paid/provider work but no existing budget or authorization covers it").
- So S14's recovery validator `candidate-review-artifacts-current-v1` (build/tools/lib/recovery_resolver.mjs candidateReviewArtifactsValidator -> validateDownstreamCandidateEnrichment ~line 582) fails on the state S14 itself just produced. Find which reason (run it read-only against the live channel) and fix the producer or validator so a fresh S14 completion validates. Context: tonight the S12 batch was re-run with full reuse to reseal a redaction-corrupted batchHash (candidates.json now sealed ad3665787de0...), S13 then completed; W147 (S14 clone + allowlisted annotation merge), W156 and cc1f742 are live.
- `staleProviderAuthorization` (autopilot_supervisor.mjs ~244) reads authorizations nothing in the engine ever writes, so every class-b stale cause is a de facto human stop.

## Task
1. Root-cause and fix S14 self-staleness; regression test reproducing it (fixture).
2. Class-b stale reconciliation is authorized by the standing user authorization (build/config/standing_user_authorizations.json, hash-bound statement): add a grant type for bounded provider refresh/re-materialization (read-only/free provider media access and existing configured review routes; never new paid spend beyond existing budgets), record it with the exact statement above and its sha256, and make staleProviderAuthorization accept it. Still bounded by the fingerprint-keyed repeat guard (W156). Tests.
3. Recovery for live Video 1: after adoption, the parked S14 failure must reopen and proceed with no manual step (reuse S14 artifacts if valid; re-materialize only if truly needed). State the exact behaviour.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan, staleness reconciliation tests. Ledger rows via node (preserve newlines).

## Final message (<150 words)
Root cause, fixes, tests, what Video 1 does after adoption.
