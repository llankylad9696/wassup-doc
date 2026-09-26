# Work order W86-JOBREVISION — revise an in-flight job's inputs (narration, script, SOT, structure) safely

Director: Claude Opus 5.5. Worker: Codex gpt-6-luna xhigh (Agent.Space). Repo: C:\Users\munya\Desktop\TQP hyper\Wassup Doc, branch codex/astra.

## Authorization
Continuity satisfied — proceed; HEAD may advance while you work (bound to the work_orders entry, not a commit). Authorized (work_orders id "W86-JOBREVISION" in .codex/control-packet.json; packet next_action authorizes every dispatched order; active EP001 engine delegation build-b420689f (protected-engineering-repair); architecture amendment OPUS_AUTHORITY_AMENDMENT_20260925_ARCHITECTURE_99ba175.json). Local-only: no network, no paid calls, no git commits (director commits), do not edit the control packet, do not touch the real channel job — fixtures only in os.tmpdir(). Lane route is plan/tools/lane.sh (Agent.Space); the codex-router routing contract does not apply to lanes (packet next_action.worker_route).

## Why
Titanic Works Video 1 (job titanic-works-v1, EP001, channel ..\channels\titanic-works) completed S04 (intake) and S05 (transcription) on narration v5 + script v7, then stopped at S06. The director has since produced v10 (script equal to the voiced narration + director edits + tempo to the pace band: .tmp/voice/v10_job/{narration.mp3, narration.transcript.json, script.md} + research/channels/engineering-megaprojects/video1/script/v10/structure.json). There is no supported way to give an active supervisor-owned job new inputs: prepare_episode supports --replace only outside supervisor binding; changing job files breaks supervisor source-hash checks; hand-editing job state is forbidden.

## Task
1. **Revision publication:** a documented, atomic way to publish a revision of an active job (e.g. production/inbox/<jobId>.rev-<n>/ with job.json {jobId, revision:n, reason, inputs:{audio, script, sot?, structure?}} renamed into place like normal jobs). Validate: same jobId + episode, monotonically increasing revision, inputs pass the same intake validation (spoken-text, script-vs-audio alignment ≥ 98% after ASR normalization — add this check to intake now), structure declaration binds (W81 binder).
2. **Supervisor handling:** under the job lease, the supervisor adopts the revision: re-runs intake with replace under the supervisor binding (update sourceAudio/sourceScript/sourceSot/sourceStructure hashes, reservation stays), records {revision, from, to, reason, at} in job state and the journal, and invalidates exactly the stages whose input fingerprints (W65) changed — S05 re-transcribes changed audio, S06 re-authors, later stages only if their fingerprints change; terminal failures in invalidated stages are cleared by the revision (never by hand). Bounded: a revision cannot re-open review-quality/rights terminal failures in unaffected stages.
3. Job-level structure file: intake copies a revision's structure.json to the episode (e.g. scripts/EP###/structure.json) and S06's director-structure binding uses it (W81 code in validate_script_package.mjs).
4. Tests (fixture-only): publish revision → adopted, stale stages invalidated, unaffected preserved; invalid revision refused (wrong jobId/episode, lower revision, misaligned script/audio, digits in spoken text); lease respected; journal/ledger records. Register files; run the affected set; list protected files changed. Document in production/inbox/README.md.

## Final message (<220 words)
Revision flow (commands/files), what gets invalidated, alignment check, tests, protected files changed.
