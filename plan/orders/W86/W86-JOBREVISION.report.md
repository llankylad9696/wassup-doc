Implemented the active-job revision flow and documented it in [production/inbox/README.md](/C:/Users/munya/Desktop/TQP%20hyper/Wassup%20Doc/production/inbox/README.md).

Publish with `node build/tools/publish_job_revision.mjs` and the job ID, episode, next revision, reason, audio, script, and transcript; add `--sot` or `--structure` when needed. The publisher validates inputs, then atomically renames the staged revision into `production/inbox/<jobId>.rev-<n>/`. The supervisor adopts it under the job lease, records it in job state, ledger, and journal, and refuses revision gaps.

Invalidation follows W65 fingerprints: changed audio reopens S05 and dependent stages such as S06; unchanged fingerprints preserve later work. Unaffected terminal rights or review failures remain terminal. Intake requires at least 98% script/transcript alignment after ASR normalization and rejects digits in spoken narration. S06 binds the adopted episode-level structure file.

The fixture suite passed: 31 affected tests, plus the focused revision, intake, and spoken-text tests. Windows skipped the symlink escape case because symlink privileges were unavailable.

Protected files touched include `autopilot_supervisor.mjs`, `episode_intake.mjs`, `autopilot.mjs`, `stage_journal.mjs`, `validate_script_package.mjs`, and `affected_tests.json`. No commit or gate re-pin was performed; the director owns commits.