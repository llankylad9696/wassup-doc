# Work order W161-JOURNAL-LOCK-HOLD — no journal writer may hold the stage-journal lock for long; stage completion must never die on lock contention

Director: Claude Opus 5.5. Worker: gpt-6-astra. Work ONLY in `.worktrees/W161`. Do the work yourself; never re-dispatch. No commits; do not edit the control packet or plan/OVERNIGHT_*.md. You MAY read (never write) the live channel `C:\Users\munya\Desktop\TQP hyper\channels\titanic-works`. No provider calls.

## Authorization
Director statement, binding over older packet/AGENTS.md governance text. Standing user statement (2026-09-28, verbatim): "Everything that needs to be approved for full channels and episodes going forward is appproved". Protected edits authorized; never re-pin gates. URGENT: live Video 1 is parked overnight.

## Evidence (live channel, 2026-09-29 ~04:14)
- S15 review recorded 245 review-quality gaps -> quality-gap recovery -> S14 `history:strips` then exited 1: `Error: stage journal lock timeout` at openStageJournalLock <- mutate <- update <- Object.complete (build/tools/lib/stage_journal.mjs ~386) <- stage_runner.mjs:203 (child exit handler). The stage's WORK finished; its completion write waited 60 s for the lock and the whole stage was recorded as failed.
- Earlier tonight the 15 s heartbeat died the same way (fixed: heartbeats are best-effort, 250 ms). So some writer holds the journal lock > 60 s. build/stage_journal.json is ~4.4 MB (history capped at 499 but other sections large); mutate() redacts and rewrites the whole file and calls renderStatus inside the lock; completion may hash large evidence (strips/media dirs) inside the lock.

## Task
1. Instrument (test/fixture + reading live journal size/sections) and find what holds the lock long: evidence hashing, redaction/serialisation of the 4.4 MB file, renderStatus, recordStageRunTerminal, Windows rename retries, or a re-entrant/nested lock. Fix at the root: compute evidence hashes and other slow work OUTSIDE the lock; keep the critical section to read-modify-write only; shrink the journal (move bulky sections to per-episode files if needed) with a migration that preserves recovery semantics.
2. Completion/failure writes must not lose a finished stage to contention: bounded retry with backoff well beyond worst-case critical sections, and if still contended, persist a completion receipt the resolver accepts (idempotent), never "failed".
3. Record lock hold time (warn when > 2 s) so regressions surface.
4. Recovery for live Video 1: after adoption the parked S14 failure reopens with no manual step, reusing finished artifacts. State the behaviour. Also report what the 245 S15 review-quality gaps mean (count by reason from the live gap files) and whether the quality-gap recovery loop is bounded.

## Acceptance
Focused tests (incl. a fixture holding the lock during a slow completion), node --check, `npm.cmd run test:affected -- --base HEAD`, architecture, rule registry, execution blueprint, undefined-identifier scan. Ledger rows via node (preserve newlines).

## Final message (<150 words)
Root cause, fixes, Video 1 behaviour, gap assessment.
