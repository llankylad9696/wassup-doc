# W592 Checkpointed stage pause: `autopilot --pause` stops a live P04/P05 between work units, saves progress, resumes on restart

Kind: complex

START FROM: current HEAD (6a2fbc4 or later).
HISTORY: (read, do not redo) Handoff plan/HANDOFF_CODEX_20261004.md UPDATE 326: the user asked (verbatim) "pause the p05 where it
saves it current progress ... Add all the relevant fixes that will help with speed, efficiency, cost etc completely and then we can
resume it on the new account". `autopilot.mjs --stop` REFUSED to stop the live P05 owner: stopAutopilot (lib/autopilot_drain.mjs)
only drains at a package boundary, so the drain waited forever; the director had to taskkill the P05 tree (pid 28924) by hand.
Progress survived only because P05 pair units and Haiku judgements are checkpointed per unit. Existing pieces to build on, not
duplicate: P05 runWave in build/tools/p05_checks.mjs already stops dispatching new groups/pairs when budget.expired() (lines
~137-168) and saves budget.save() after every wave; P04 already has a stopDispatch hook (build/tools/p04_discovery.mjs ~74,
provider_frontier.mjs runDiscoveryFrontier W560) that stops new provider requests while cached pages replay; stage_runner.mjs
already maps result status DEFERRED/BACKOFF or exit 75 to "deferred" (~286). director tool plan/tools/director_watch.mjs alerts on
terminal stage attempts.

Do:
1. A durable pause request: `npm run autopilot -- --pause [--wait-ms N] --reason "<text>"` writes one request file under
   build/runtime/ (requestId, requestedAt, reason, requester pid) and then runs the existing stopAutopilot drain. Export one cheap
   reader (e.g. stagePauseRequested(root), stat-memoized) from lib/autopilot_drain.mjs; never a second copy of the path.
2. P05: a pause request behaves like budget expiry for DISPATCH (no new group/pair starts, in-flight pairs finish and checkpoint,
   budget.save()), but it must NOT hand unmet requirements to P06: P05 ends with a typed resumable outcome (cause STAGE_PAUSED;
   reuse the stage_runner "deferred" path - result DEFERRED / exit 75 - unless reading the code shows a better existing typed
   path) and writes no P05 receipt. The P05 wall budget must not count paused time (the process exits, so verify only that the
   heartbeat save is final before exit).
3. P04: add the pause request to stopDispatch; a paused P04 ends the same typed resumable way (no receipt, no partial completion).
4. Supervisor/watch: a STAGE_PAUSED outcome is not a failure - it does not consume a retry attempt, is not FAILED_RETRYABLE /
   RETRY_CLASSIFICATION_HELD, and the drain completes once the stage owner has exited, so `--pause` returns "stopped" without any
   taskkill of a stage owner. The pause request is cleared when the drain reports stopped; the next watcher start resumes the
   stage from its checkpoints. director_watch.mjs reports PAUSED as a state line, never an alert.
5. Tests (extend existing files; do NOT add new test files or rule_registry rows - lane W591 owns those files right now):
   test_autopilot_drain.mjs (pause request write/read/clear; --pause returns stopped once the owner exits; no stage owner killed),
   test_p05_demand.mjs or the closest existing P05 test (pause stops dispatch, in-flight units checkpoint, no P06 handoff, typed
   STAGE_PAUSED outcome), plan/tools/test_director_watch.mjs (PAUSED is not an alert).
Ownership: build/tools/autopilot.mjs, build/tools/lib/autopilot_drain.mjs, build/tools/p05_checks.mjs, build/tools/p04_discovery.mjs,
build/tools/stage_runner.mjs and build/tools/lib/autopilot_supervisor.mjs (only the outcome classification lines needed),
plan/tools/director_watch.mjs, the three test files above. Do NOT touch build/tools/lib/p05_claude_judge.mjs,
lib/p05_moment_index.mjs, lib/candidate_checks.mjs or lib/p_media_adapters.mjs: their hashes are part of P05 pair-checkpoint
identity (p05_checks.mjs implementationHash) and the live EP001 has 1909 checkpointed pairs. Keep the implementationHash file
list unchanged. No network, do NOT run a ship, do NOT touch the live channel (../channels/*).
Acceptance (run all, report each with its PASS/FAIL line): node --check every changed file; node build/tools/test_autopilot_drain.mjs;
node build/tools/test_p05_demand.mjs; node build/tools/test_p05_claude_judge.mjs; node build/tools/test_perf_invariants.mjs;
node plan/tools/test_director_watch.mjs; node build/tools/test_rule_registry.mjs; node build/tools/test_architecture_regressions.mjs;
`npm run test:affected -- --base HEAD` summary (say if git EPERM blocks it).
Report: the pause flow end to end (request -> stage boundary -> typed outcome -> drain stopped -> resume), which outcome path you
reused and why, and confirm P05 pair-checkpoint identity is unchanged.
