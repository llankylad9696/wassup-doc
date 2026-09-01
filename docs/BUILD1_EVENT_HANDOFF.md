# Build-1 terminal-job event handoff

## Purpose

Long-running hosted qualification/stage jobs must not wait for the hourly recovery watchdog after terminal success or failure. The primary continuation path is event-driven; the hourly watchdog is only a dead-man fallback.

## Contract

The hosted qualification workflow emits one append-only JSON event under `build/recovery_events/` when it reaches a terminal state. The event records the exact source SHA, workflow/run/attempt identity, episode and canonical episode, stage, terminal status, repair/evidence pointers, UTC emission time, deterministic next action, consumer, and anti-loop metadata.

The event identity is deterministic per workflow run attempt. Replays are idempotent because an existing event path is not rewritten.

## Race and integrity rules

1. The relay fetches `origin/Build-1` before preparing a signal and emits only when the remote head still equals the exact source SHA that was qualified.
2. The write-capable relay is a separate job from qualification. The qualification job retains `contents: read`; only the minimal relay job receives `contents: write`, so code checked out from Build-1 cannot access the write token used to publish the event.
3. The relay initializes its own minimal repository and creates a detached commit containing only the append-only event, so dirty qualification diagnostics cannot leak into the signal commit.
4. Immediately before push, the relay fetches `origin/Build-1` again and aborts if the branch advanced. No force push is permitted.
5. Signal-only commits are excluded from the expensive qualification workflow with `paths-ignore: build/recovery_events/**`, preventing fail/signal/rerun loops while still advancing the PR head for Fast Continuation.
6. Both qualification and relay are restricted to a same-repository `Build-1` PR head. Fork/untrusted PR heads cannot enter the write path.
7. Workflow-level permission is read-only; write permission is job-scoped to the relay and limited to repository contents.

## Consumer behavior

`Build-1 Fast Continuation` treats a new terminal event as high priority. A failure enters `reproduce -> root cause -> regression -> repair -> exact-SHA rerun -> dependent/broader rerun -> durable evidence -> resume`. A success is classified against campaign completion requirements and advances to the next required work. Consumers deduplicate by durable `eventId`.

## Generic extension

The JSON contract is intentionally not ENGINE_GATE-specific. Other hosted provider, render, TTS, media, semantic-review, stage, or qualification jobs can emit the same terminal-job event fields and use the same continuation consumer.

## Observable-progress and recovery

The event relay is the fast path. The existing 15-20 minute observable-progress rule applies after continuation starts. The hourly recovery watchdog verifies relay health and repairs any missing/unconsumed terminal event as a relay defect rather than accepting an hour-long idle gap.

## Validation targets

The implementation must demonstrate: one event per terminal attempt; deterministic replay/idempotency; exact source-SHA provenance; stale/concurrent-head abort without clobber; signal-only anti-loop behavior; same-repository write restriction; least-privilege token isolation; repair/evidence pointers; and a Build-1 head change compatible with Fast Continuation when the source head remains current.
