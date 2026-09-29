# Work order W160-S15-REVIEW-CRASH — Video 1 S15 review crashes; fix and make it resume without re-reviewing

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W160`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works` to diagnose. No provider calls.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. URGENT: live Video 1 is parked overnight.

## Evidence (live channel, 2026-09-29 02:19)
- S14 re-materialized and completed after W159 (059f169) adoption. S15 `media:review:llm` (build/tools/llm_review_media.mjs) then exited 1 with: `llm_review_media: Cannot read properties of undefined (reading 'candidates')`.
- Output tail in plan/orders/W160/s15_stdout_tail.txt (many "every reviewed candidate for this beat failed the semantic floors" lines).
- Context: S12 batch was re-run with full reuse to reseal (candidates.json batchHash ad3665787de0...); W159 changed S14's merge to preserve duplicate candidate occurrences — a likely suspect if llm_review_media keys candidates or items differently (e.g. by id, or expects an item the batch no longer has).

## Task
1. Reproduce read-only (copy the needed live files into a temp fixture) and find the exact undefined access; fix at the root (not a null-guard that hides missing data). Regression test.
2. Judge whether the "failed the semantic floors" volume is expected for this shortlist or indicates a review-input defect (e.g. wrong/missing review artifacts after the S14 merge change); report counts and fix if it is a defect.
3. Resume behaviour: any Gemini reviews already completed and ledgered must be reused on retry (no re-spend); after adoption the parked S15 failure reopens automatically. State the exact behaviour.

## Acceptance
Focused tests; node --check; `npm.cmd run test:affected -- --base HEAD`; architecture, rule registry, execution blueprint, undefined-identifier scan. Ledger rows via node (preserve newlines).

## Final message (<150 words)
Root cause, fix, semantic-floor assessment, what Video 1 does after adoption.
