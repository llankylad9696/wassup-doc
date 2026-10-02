# Work order W203-MEDIA-LIBRARY-CAS-RACE: concurrent media-library registrations can lose an update on Windows

Worker: gpt-6-luna. Work ONLY in `.worktrees/W203` (fresh at current HEAD). ORDER = W203. No provider calls. Never write the live channel.

## Failure (engine release, 2026-10-01)
`engine/tests/metadata_library_rights.test.mjs:213` reported `AssertionError: exclusive lock plus compare-and-swap keeps one revision per writer` with `3 !== 4`. It is intermittent and passes when run alone.

## Root cause (director analysis)
In `build/tools/media_library.mjs`, `publishIndex` runs `if (pointerRawSha256() !== expectedRawSha256) throw ...; atomicWritePointer(pointer);`. That check-then-write is not atomic. `updateEntries`' comment already notes that Windows delete-pending lock files can briefly let two writers overlap inside `withIndexLock`. When that happens, both writers pass the check and the second write silently overwrites the first, so one registration is lost.

## Task
Make the pointer publish itself linearizable, so overlapping writers cannot lose an update even if the lock is breached. For example, each revision is created with an exclusive create (`wx`) of a revision-numbered record, so only one writer can claim revision N; the loser gets a CAS conflict and the existing bounded retry re-applies its change. Keep reads, the atomic pointer and the rebuild-from-records behaviour compatible, and do not break existing index files. Add a stress test that runs about 8 concurrent child writers several times and asserts no lost entries. Keep it under 60 s.

## Rules
- Focused tests only: this test file, the media library tests, and `node --check`.
- Do the work yourself; no commits.
- End with exactly `W203-READY-TO-SHIP: yes` or `W203-READY-TO-SHIP: no`.
